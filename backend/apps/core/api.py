"""DRF API endpoints enforcing UI.md §5 permission matrix and domain workflows."""

from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Any

from django.conf import settings
from django.db import transaction
from django.db.models import Q, Sum
from django.http import Http404
from django.middleware.csrf import get_token
from django.shortcuts import get_object_or_404
from django.views.decorators.csrf import csrf_protect
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import NotFound
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import exception_handler as drf_exception_handler


def custom_exception_handler(exc: Exception, context: dict[str, Any]) -> Response | None:
    """Translate default English 404 responses into clear Arabic messages."""
    response = drf_exception_handler(exc, context)
    if response is not None and (isinstance(exc, (Http404, NotFound)) or response.status_code == 404):
        response.data = {"detail": "السجل المطلوب غير موجود."}
    return response

from apps.assets.models import Asset, AssetValuation, DepreciationEntry
from apps.assets.services import (
    approve_asset,
    compute_asset_display_schedule,
    compute_asset_state_for_year,
    create_asset,
    resolve_asset_market_valuation,
    set_asset_market_valuation,
    update_asset,
)
from apps.budgets.models import Budget
from apps.budgets.services import (
    approve_budget,
    compute_budget_totals,
    create_budget,
    preview_budget_totals,
    return_budget_to_draft,
    submit_budget,
    update_manual_budget_line,
)
from apps.capital.services import (
    add_capital,
    allocate_capital,
    reallocate,
    return_subsidiary_capital_to_parent,
    withdraw_capital,
)
from apps.companies.models import Company, Participation, Person
from apps.companies.services import (
    create_company,
    create_participation,
    create_person,
    rebalance_effort_assignments,
    set_company_split,
)
from apps.core.exceptions import CoreDomainError
from apps.core.session import SESSION_CLAIM, SESSION_EXPIRED_DETAIL
from apps.core.models import AppUser, AuditLog, FiscalYear, RuleSet
from apps.core.permissions import (
    IsAdminRole,
    is_admin_user,
    user_can_manage_subsidiary,
)
from apps.core.services import audit, create_app_user, set_rule
from apps.core.reset_service import (
    RESET_MODE_OPERATIONAL,
    execute_system_reset,
    export_system_backup_payload,
    get_reset_preview,
)
from apps.distributions.models import Distribution, Entitlement, Payment
from apps.distributions.services import (
    approve_distribution,
    prepare_distribution,
    preview_distribution,
    record_entitlement_choice,
    record_payment,
    reverse_payment,
    review_distribution,
)
from apps.loans.models import IntercompanyLoan
from apps.loans.services import (
    approve_loan,
    create_intercompany_loan,
    get_loan_remaining_balance,
    record_loan_repayment,
)
from apps.zakat.models import ZakatCalculation, ZakatComponent
from apps.zakat.services import (
    approve_fiscal_year_zakat,
    compute_fiscal_year_zakat,
    get_fiscal_year_zakat_readiness,
    record_zakat_advance,
)


def _domain_error_response(exc: Exception) -> Response:
    return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)


def _parse_positive_int(raw: Any, label: str = "مدة اهتلاك الأصل بالسنوات") -> int:
    text = str(raw if raw is not None else "").strip()
    if not text.isdigit():
        raise ValueError(f"{label} يجب أن تكون عدداً صحيحاً موجباً.")
    value = int(text)
    if value < 1:
        raise ValueError(f"{label} يجب أن تكون عدداً صحيحاً موجباً.")
    return value


def _parse_decimal(raw: Any, label: str = "المبلغ", *, positive: bool = False) -> Decimal:
    text = str(raw if raw is not None else "").strip()
    if not text:
        raise ValueError(f"{label} مطلوب ولا يمكن أن يكون فارغاً.")
    try:
        val = Decimal(text)
    except InvalidOperation as exc:
        raise ValueError(f"{label} غير صالح؛ يجب إدخال رقم صحيح.") from exc
    if not val.is_finite():
        raise ValueError(f"{label} غير صالح.")
    if positive and val <= Decimal("0"):
        raise ValueError(f"{label} يجب أن يكون أكبر من الصفر.")
    return val


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def settings_view(request: Request) -> Response:
    """List settings (all authenticated) or create a new rule_set version (admin only)."""
    if request.method == "GET":
        rows = RuleSet.objects.all().order_by("key", "-version")
        return Response(
            [
                {
                    "id": r.pk,
                    "key": r.key,
                    "value": r.value,
                    "version": r.version,
                    "effective_from": r.effective_from.isoformat(),
                }
                for r in rows
            ]
        )

    if not is_admin_user(request.user):
        return Response(
            {"detail": "تعديل الإعدادات محصور بمستخدم admin فقط."},
            status=status.HTTP_403_FORBIDDEN,
        )

    try:
        key = str(request.data["key"]).strip()
        value = request.data["value"]
        if key == "nisab" or key.startswith("nisab_"):
            parsed = _parse_decimal(value, "نصاب الزكاة", positive=True)
            value = str(parsed)
        elif key == "zakat_rate":
            parsed = _parse_decimal(value, "نسبة الزكاة", positive=True)
            if parsed > Decimal("1"):
                raise ValueError("نسبة الزكاة يجب أن تكون كسراً بين 0 و 1.")
            value = str(parsed)
        elif key == "reconciliation_threshold":
            parsed = _parse_decimal(value, "حد تنبيه المطابقة")
            if parsed < Decimal("0") or parsed > Decimal("1"):
                raise ValueError("حد تنبيه المطابقة يجب أن يكون بين 0 و 1.")
            value = str(parsed)
        rule = set_rule(
            key=key,
            value=value,
            effective_from=date.fromisoformat(str(request.data["effective_from"])),
            created_by=request.user,
            reason=str(request.data.get("reason", "")),
            decision_ref=str(request.data.get("decision_ref", "")),
        )
        return Response(
            {"id": rule.pk, "key": rule.key, "version": rule.version},
            status=status.HTTP_201_CREATED,
        )
    except (CoreDomainError, KeyError, ValueError, InvalidOperation) as exc:
        return _domain_error_response(exc)


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def companies_view(request: Request) -> Response:
    """List companies (all authenticated) or create a company (admin only)."""
    if request.method == "GET":
        from apps.capital.models import AllocationMovement
        from apps.capital.services import get_pool_balance
        from apps.companies.models import CompanySplit, EffortAssignment
        from calc.rounding import round_money

        companies = list(Company.objects.all().order_by("type", "id"))
        splits_by_sub: dict[int, list[CompanySplit]] = {}
        latest_budget_by_sub: dict[int, Budget] = {}
        effort_sum_by_sub: dict[int, Decimal] = {}
        alloc_by_sub: dict[int, Decimal] = {}
        pool_bal = Decimal("0.00")

        if companies:
            for sp in CompanySplit.objects.order_by("subsidiary_id", "-effective_from", "-id"):
                splits_by_sub.setdefault(sp.subsidiary_id, []).append(sp)
            for b in Budget.objects.select_related("company_result", "fiscal_year").order_by(
                "subsidiary_id", "-fiscal_year__start_date", "-version"
            ):
                latest_budget_by_sub.setdefault(b.subsidiary_id, b)
            effort_sum_by_sub = {
                row["subsidiary_id"]: (row["s"] or Decimal("0.00"))
                for row in EffortAssignment.objects.filter(effective_to__isnull=True)
                .values("subsidiary_id")
                .annotate(s=Sum("effort_ratio"))
            }
            alloc_by_sub = {
                row["subsidiary_id"]: round_money(row["s"] or Decimal("0.00"))
                for row in AllocationMovement.objects.values("subsidiary_id").annotate(
                    s=Sum("amount")
                )
            }
            if any(c.type != Company.CompanyType.SUBSIDIARY for c in companies):
                pool_bal = get_pool_balance()

        result_rows = []
        for c in companies:
            is_sub = c.type == Company.CompanyType.SUBSIDIARY
            sub_splits = splits_by_sub.get(c.pk, []) if is_sub else []
            latest_split = sub_splits[0] if sub_splits else None
            latest_budget = latest_budget_by_sub.get(c.pk) if is_sub else None
            effort_sum = effort_sum_by_sub.get(c.pk, Decimal("0.00")) if is_sub else Decimal("0.00")
            alloc = alloc_by_sub.get(c.pk, Decimal("0.00")) if is_sub else pool_bal
            net_res = "0.00"
            if latest_budget is not None and hasattr(latest_budget, "company_result"):
                net_res = str(latest_budget.company_result.net_result)

            split_history = (
                [
                    {
                        "id": sp.pk,
                        "effective_from": sp.effective_from.isoformat(),
                        "effective_to": None,
                        "effort_share": str(sp.effort_share),
                        "money_share": str(sp.money_share),
                        "decision_ref": sp.decision_ref,
                    }
                    for sp in sub_splits
                ]
                if is_sub
                else []
            )

            result_rows.append(
                {
                    "id": c.pk,
                    "name": c.name,
                    "type": c.type,
                    "sector": c.sector,
                    "founded_on": c.founded_on.isoformat(),
                    "is_active": c.is_active,
                    "allocated_capital": str(alloc),
                    "effort_share": str(latest_split.effort_share) if latest_split else "0.00",
                    "money_share": str(latest_split.money_share) if latest_split else "1.00",
                    "split_history": split_history,
                    "effort_ratio_sum": str(effort_sum),
                    "latest_budget_status": latest_budget.status if latest_budget else "draft",
                    "latest_net_result": net_res,
                }
            )
        return Response(result_rows)

    if not is_admin_user(request.user):
        return Response(
            {"detail": "إدارة الشركات محصورة بمستخدم admin فقط."},
            status=status.HTTP_403_FORBIDDEN,
        )

    try:
        name = str(request.data.get("name", "")).strip()
        if not name:
            return Response(
                {"detail": "اسم الشركة مطلوب ولا يمكن أن يكون فارغاً."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if Company.objects.filter(name__iexact=name).exists():
            return Response(
                {"detail": f"توجد شركة مسجلة مسبقاً بالاسم '{name}'."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        comp = create_company(
            name=name,
            founded_on=date.fromisoformat(str(request.data["founded_on"])),
            company_type=str(request.data["type"]),
            sector=str(request.data.get("sector", "")).strip(),
            actor=request.user,
            decision_ref=str(request.data.get("decision_ref", "")),
        )
        return Response(
            {"id": comp.pk, "name": comp.name, "type": comp.type},
            status=status.HTTP_201_CREATED,
        )
    except (CoreDomainError, KeyError, ValueError) as exc:
        return _domain_error_response(exc)


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsAdminRole])
def company_split_view(request: Request, company_id: int) -> Response:
    """Set effort/money split for a subsidiary (admin only)."""
    sub = get_object_or_404(Company, pk=company_id)
    try:
        split = set_company_split(
            subsidiary=sub,
            effort_share=Decimal(str(request.data["effort_share"])),
            money_share=Decimal(str(request.data["money_share"])),
            effective_from=date.fromisoformat(str(request.data["effective_from"])),
            decision_ref=str(request.data["decision_ref"]),
            actor=request.user,
        )
        return Response({"id": split.pk}, status=status.HTTP_201_CREATED)
    except (CoreDomainError, KeyError, ValueError) as exc:
        return _domain_error_response(exc)


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def participants_view(request: Request) -> Response:
    """List participations or create person + participation (admin only)."""
    if request.method == "GET":
        from apps.capital.models import AllocationMovement, CapitalMovement
        from apps.companies.models import EffortAssignment
        from calc.rounding import round_money

        parts = list(Participation.objects.select_related("person").order_by("id"))
        cap_by_part = {
            row["participation_id"]: round_money(row["s"] or Decimal("0.00"))
            for row in CapitalMovement.objects.values("participation_id").annotate(s=Sum("amount"))
        }
        alloc_by_part: dict[int | None, Decimal] = {}
        for row in AllocationMovement.objects.values("participation_id").annotate(s=Sum("amount")):
            alloc_by_part[row["participation_id"]] = round_money(row["s"] or Decimal("0.00"))

        pool_bal = round_money(sum(cap_by_part.values(), Decimal("0.00")))
        alloc_total_bal = round_money(sum(alloc_by_part.values(), Decimal("0.00")))

        eff_by_part: dict[int, list[EffortAssignment]] = {}
        for ea in EffortAssignment.objects.select_related("subsidiary").filter(
            effective_to__isnull=True
        ):
            eff_by_part.setdefault(ea.participation_id, []).append(ea)

        rows = []
        for p in parts:
            is_money = p.kind in {
                Participation.Kind.MONEY_ONLY,
                Participation.Kind.EFFORT_AND_MONEY,
            }
            cap_bal = cap_by_part.get(p.pk, Decimal("0.00")) if is_money else Decimal("0.00")
            alloc_bal = alloc_by_part.get(p.pk, Decimal("0.00")) if is_money else Decimal("0.00")
            unalloc_bal = round_money(cap_bal - alloc_bal) if is_money else Decimal("0.00")
            pool_pct = (
                round_money((alloc_bal * Decimal("100")) / alloc_total_bal)
                if alloc_total_bal > Decimal("0.00") and alloc_bal > Decimal("0.00")
                else (
                    round_money((cap_bal * Decimal("100")) / pool_bal)
                    if alloc_total_bal == Decimal("0.00")
                    and pool_bal > Decimal("0.00")
                    and cap_bal > Decimal("0.00")
                    else Decimal("0.00")
                )
            )
            eff_assigns = eff_by_part.get(p.pk, [])
            rows.append(
                {
                    "id": p.pk,
                    "person_id": p.person_id,
                    "full_name": p.person.full_name,
                    "kind": p.kind,
                    "started_on": p.started_on.isoformat(),
                    "ended_on": p.ended_on.isoformat() if p.ended_on else None,
                    "current_capital": str(cap_bal),
                    "allocated_capital": str(alloc_bal),
                    "unallocated_capital": str(unalloc_bal),
                    "pool_percent": str(pool_pct),
                    "effort_assignments": [
                        {
                            "subsidiary_id": ea.subsidiary_id,
                            "subsidiary_name": ea.subsidiary.name,
                            "effort_ratio": str(ea.effort_ratio),
                            "effective_from": ea.effective_from.isoformat(),
                        }
                        for ea in eff_assigns
                    ],
                }
            )
        return Response(rows)

    if not is_admin_user(request.user):
        return Response(
            {"detail": "إدارة المشاركين محصورة بمستخدم admin فقط."},
            status=status.HTTP_403_FORBIDDEN,
        )

    try:
        person_id = request.data.get("person_id")
        with transaction.atomic():
            if person_id:
                person = get_object_or_404(Person, pk=int(person_id))
            else:
                full_name = str(request.data.get("full_name", "")).strip()
                if not full_name:
                    return Response(
                        {"detail": "الاسم الكامل للمشارك مطلوب ولا يمكن أن يكون فارغاً."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                person = create_person(
                    full_name=full_name,
                    phone=str(request.data.get("phone", "")).strip(),
                    actor=request.user,
                )
            part = create_participation(
                person=person,
                kind=str(request.data["kind"]),
                started_on=date.fromisoformat(str(request.data["started_on"])),
                actor=request.user,
                decision_ref=str(request.data.get("decision_ref", "")),
            )
        return Response(
            {"id": part.pk, "person_id": person.pk, "kind": part.kind},
            status=status.HTTP_201_CREATED,
        )
    except (CoreDomainError, KeyError, ValueError) as exc:
        return _domain_error_response(exc)


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsAdminRole])
def effort_rebalance_view(request: Request, company_id: int) -> Response:
    """Rebalance effort assignments for a subsidiary (admin only)."""
    sub = get_object_or_404(Company, pk=company_id)
    try:
        raw_items = list(request.data["assignments"])
        assignments = [
            (
                get_object_or_404(Participation, pk=int(item["participation_id"])),
                Decimal(str(item["effort_ratio"])),
            )
            for item in raw_items
        ]
        rows = rebalance_effort_assignments(
            subsidiary=sub,
            effective_from=date.fromisoformat(str(request.data["effective_from"])),
            assignments=assignments,
            decision_ref=str(request.data["decision_ref"]),
            actor=request.user,
        )
        return Response(
            {"assignment_ids": [r.pk for r in rows]},
            status=status.HTTP_201_CREATED,
        )
    except (CoreDomainError, KeyError, ValueError) as exc:
        return _domain_error_response(exc)


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsAdminRole])
def capital_add_view(request: Request) -> Response:
    """Record a capital deposit in the parent company pool with optional subsidiary allocations (admin only)."""
    from apps.capital.services import get_participant_unallocated_balance

    try:
        part = get_object_or_404(Participation, pk=int(request.data["participation_id"]))
        amount = _parse_decimal(request.data.get("amount"), "مبلغ الإضافة الرأسمالية", positive=True)
        raw_allocs = request.data.get("allocations") or []
        allocs = [
            (
                get_object_or_404(Company, pk=int(a["subsidiary_id"])),
                _parse_decimal(a.get("amount"), "مبلغ التخصيص", positive=True),
            )
            for a in raw_allocs
            if str(a.get("amount", "")).strip() not in {"", "0", "0.00"}
        ]
        op = add_capital(
            participation=part,
            amount=amount,
            effective_on=date.fromisoformat(str(request.data["effective_on"])),
            allocations=allocs,
            decision_ref=str(request.data["decision_ref"]),
            performed_by=request.user,
            note=str(request.data.get("note", "")),
        )
        cm = op.capital_movements.first()
        return Response(
            {
                "operation_id": op.pk,
                "capital_movement_id": cm.pk if cm else None,
                "participation_id": part.pk,
                "participant_name": part.person.full_name,
                "deposited_amount": str(amount),
                "unallocated_balance": str(get_participant_unallocated_balance(part)),
                "effective_on": op.effective_on.isoformat(),
            },
            status=status.HTTP_201_CREATED,
        )
    except (CoreDomainError, KeyError, ValueError, InvalidOperation) as exc:
        return _domain_error_response(exc)


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsAdminRole])
def capital_allocate_view(request: Request) -> Response:
    """Allocate unallocated parent pool balance of a participant to one or more subsidiaries (admin only)."""
    from apps.capital.models import CapitalMovement
    from apps.capital.services import get_participant_unallocated_balance

    try:
        part = get_object_or_404(Participation, pk=int(request.data["participation_id"]))
        raw_allocs = list(request.data.get("allocations") or [])
        if not raw_allocs:
            raise ValueError("يجب تحديد شركة فرعية واحدة على الأقل مع مبلغ التخصيص.")
        allocs = [
            (
                get_object_or_404(Company, pk=int(a["subsidiary_id"])),
                _parse_decimal(a.get("amount"), "مبلغ التخصيص", positive=True),
            )
            for a in raw_allocs
        ]
        src_cm_id = request.data.get("source_capital_movement_id")
        src_cm = (
            get_object_or_404(CapitalMovement, pk=int(src_cm_id))
            if src_cm_id not in {None, "", 0, "0"}
            else None
        )
        op = allocate_capital(
            participation=part,
            allocations=allocs,
            effective_on=date.fromisoformat(str(request.data["effective_on"])),
            decision_ref=str(request.data["decision_ref"]),
            source_capital_movement=src_cm,
            performed_by=request.user,
            note=str(request.data.get("note", "")),
        )
        return Response(
            {
                "operation_id": op.pk,
                "unallocated_balance": str(get_participant_unallocated_balance(part)),
            },
            status=status.HTTP_201_CREATED,
        )
    except (CoreDomainError, KeyError, ValueError, InvalidOperation) as exc:
        return _domain_error_response(exc)


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsAdminRole])
def capital_withdraw_view(request: Request) -> Response:
    """Record a capital withdrawal from either the unallocated parent pool or a chosen subsidiary (admin only)."""
    try:
        part = get_object_or_404(Participation, pk=int(request.data["participation_id"]))
        raw_sub_id = request.data.get("from_subsidiary_id")
        sub = (
            None
            if raw_sub_id in {None, "", "unallocated", "parent", 0, "0"}
            else get_object_or_404(Company, pk=int(raw_sub_id))
        )
        amount = _parse_decimal(request.data.get("amount"), "مبلغ السحب الرأسمالي", positive=True)
        op = withdraw_capital(
            participation=part,
            amount=amount,
            from_subsidiary=sub,
            effective_on=date.fromisoformat(str(request.data["effective_on"])),
            decision_ref=str(request.data["decision_ref"]),
            performed_by=request.user,
            note=str(request.data.get("note", "")),
        )
        return Response({"operation_id": op.pk}, status=status.HTTP_201_CREATED)
    except (CoreDomainError, KeyError, ValueError, InvalidOperation) as exc:
        return _domain_error_response(exc)


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsAdminRole])
def capital_return_to_parent_view(request: Request) -> Response:
    """Return all allocated capital of a subsidiary back to the parent unallocated pool (admin only)."""
    try:
        sub = get_object_or_404(Company, pk=int(request.data["subsidiary_id"]))
        op = return_subsidiary_capital_to_parent(
            subsidiary=sub,
            effective_on=date.fromisoformat(str(request.data["effective_on"])),
            decision_ref=str(request.data["decision_ref"]),
            performed_by=request.user,
            note=str(request.data.get("note", "")),
        )
        return Response({"operation_id": op.pk}, status=status.HTTP_201_CREATED)
    except (CoreDomainError, KeyError, ValueError, InvalidOperation) as exc:
        return _domain_error_response(exc)


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsAdminRole])
def capital_reallocate_view(request: Request) -> Response:
    """Reallocate capital between two subsidiaries (admin only)."""
    try:
        from_sub = get_object_or_404(Company, pk=int(request.data["from_subsidiary_id"]))
        to_sub = get_object_or_404(Company, pk=int(request.data["to_subsidiary_id"]))
        amount = _parse_decimal(request.data.get("amount"), "مبلغ إعادة التخصيص", positive=True)
        op = reallocate(
            from_subsidiary=from_sub,
            to_subsidiary=to_sub,
            amount=amount,
            effective_on=date.fromisoformat(str(request.data["effective_on"])),
            decision_ref=str(request.data["decision_ref"]),
            performed_by=request.user,
            note=str(request.data.get("note", "")),
        )
        return Response({"operation_id": op.pk}, status=status.HTTP_201_CREATED)
    except (CoreDomainError, KeyError, ValueError, InvalidOperation) as exc:
        return _domain_error_response(exc)


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsAdminRole])
def capital_return_to_parent_view(request: Request) -> Response:
    """Return all allocated capital of a subsidiary back to the parent unallocated pool (admin only)."""
    try:
        sub = get_object_or_404(Company, pk=int(request.data["subsidiary_id"]))
        op = return_subsidiary_capital_to_parent(
            subsidiary=sub,
            effective_on=date.fromisoformat(str(request.data["effective_on"])),
            decision_ref=str(request.data["decision_ref"]),
            performed_by=request.user,
            note=str(request.data.get("note", "")),
        )
        return Response({"operation_id": op.pk}, status=status.HTTP_201_CREATED)
    except (CoreDomainError, KeyError, ValueError, InvalidOperation) as exc:
        return _domain_error_response(exc)


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def budgets_view(request: Request) -> Response:
    """List budgets or create a budget (admin or effort partner of that subsidiary)."""
    if request.method == "GET":
        budgets = Budget.objects.select_related("subsidiary", "fiscal_year").order_by("-id")
        fy_param = str(request.query_params.get("fiscal_year", "")).strip()
        comp_param = str(request.query_params.get("company_id", "")).strip()
        if fy_param:
            budgets = budgets.filter(fiscal_year__label=fy_param)
        if comp_param.isdigit():
            budgets = budgets.filter(subsidiary_id=int(comp_param))
        rows = []
        for b in budgets:
            totals = compute_budget_totals(budget=b)
            rows.append(
                {
                    "id": b.pk,
                    "subsidiary_id": b.subsidiary_id,
                    "subsidiary_name": b.subsidiary.name,
                    "subsidiary_is_active": b.subsidiary.is_active,
                    "fiscal_year": b.fiscal_year.label,
                    "version": b.version,
                    "kind": b.kind,
                    "status": b.status,
                    "needs_review": b.needs_review,
                    "total_assets": str(totals.total_assets),
                    "net_result": str(totals.net_result),
                }
            )
        return Response(rows)

    sub_id = int(request.data["subsidiary_id"])
    if not user_can_manage_subsidiary(request.user, sub_id):
        return Response(
            {"detail": "لا تملك صلاحية إدخال ميزانية لشركة فرعية لست شريك جهد فيها."},
            status=status.HTTP_403_FORBIDDEN,
        )

    try:
        sub = get_object_or_404(Company, pk=sub_id)
        fy = get_object_or_404(FiscalYear, pk=int(request.data["fiscal_year_id"]))
        kind = str(request.data.get("kind", Budget.Kind.ORIGINAL))
        if kind == Budget.Kind.CORRECTION and not is_admin_user(request.user):
            return Response(
                {"detail": "إصدار النسخ التصحيحية للميزانيات محصور بمستخدم admin فقط."},
                status=status.HTTP_403_FORBIDDEN,
            )
        supersedes_id = request.data.get("supersedes_id")
        supersedes = get_object_or_404(Budget, pk=int(supersedes_id)) if supersedes_id else None
        budget = create_budget(
            subsidiary=sub,
            fiscal_year=fy,
            kind=kind,
            supersedes=supersedes,
            correction_reason=str(request.data.get("correction_reason", "")),
            actor=request.user,
        )
        return Response(
            {"id": budget.pk, "status": budget.status, "version": budget.version},
            status=status.HTTP_201_CREATED,
        )
    except (CoreDomainError, KeyError, ValueError) as exc:
        return _domain_error_response(exc)


@api_view(["GET", "PATCH"])
@permission_classes([IsAuthenticated])
def budget_detail_view(request: Request, budget_id: int) -> Response:
    """Get budget details & lines, or update manual line (admin or assigned effort partner)."""
    budget = get_object_or_404(
        Budget.objects.select_related("subsidiary", "fiscal_year"), pk=budget_id
    )
    if request.method == "GET":
        totals = compute_budget_totals(budget=budget)
        lines = budget.lines.select_related("item").order_by("item__sort_order")
        return Response(
            {
                "id": budget.pk,
                "subsidiary_id": budget.subsidiary_id,
                "subsidiary_name": budget.subsidiary.name,
                "subsidiary_is_active": budget.subsidiary.is_active,
                "fiscal_year": budget.fiscal_year.label,
                "version": budget.version,
                "kind": budget.kind,
                "status": budget.status,
                "prev_result": str(budget.prev_result) if budget.prev_result is not None else None,
                "diff_ratio": str(budget.diff_ratio) if budget.diff_ratio is not None else None,
                "needs_review": budget.needs_review,
                "totals": {
                    "total_assets": str(totals.total_assets),
                    "total_capital": str(totals.total_capital),
                    "total_debts": str(totals.total_debts),
                    "result_before_grants": str(totals.result_before_grants),
                    "grants_total": str(totals.grants_total),
                    "net_result": str(totals.net_result),
                },
                "lines": [
                    {
                        "code": line.item_id,
                        "name_ar": line.item.name_ar,
                        "section": line.item.section,
                        "group_code": line.item.group_code,
                        "is_derived": line.item.is_derived,
                        "amount": str(line.amount),
                    }
                    for line in lines
                ],
            }
        )

    if not user_can_manage_subsidiary(request.user, budget.subsidiary_id):
        return Response(
            {"detail": "لا تملك صلاحية تعديل ميزانية شركة فرعية لست شريك جهد فيها."},
            status=status.HTTP_403_FORBIDDEN,
        )

    try:
        if "lines" in request.data and isinstance(request.data["lines"], list):
            updated_items = []
            with transaction.atomic():
                for entry in request.data["lines"]:
                    code = str(entry["item_code"])
                    amt = _parse_decimal(entry.get("amount"), f"قيمة البند ({code})")
                    line = update_manual_budget_line(
                        budget=budget,
                        item_code=code,
                        new_amount=amt,
                        actor=request.user,
                    )
                    updated_items.append({"item_code": line.item_id, "amount": str(line.amount)})
            totals = compute_budget_totals(budget=budget)
            return Response(
                {
                    "updated": updated_items,
                    "totals": {
                        "total_assets": str(totals.total_assets),
                        "total_capital": str(totals.total_capital),
                        "total_debts": str(totals.total_debts),
                        "result_before_grants": str(totals.result_before_grants),
                        "grants_total": str(totals.grants_total),
                        "net_result": str(totals.net_result),
                    },
                }
            )

        amt = _parse_decimal(request.data.get("amount"), "قيمة بند الميزانية")
        line = update_manual_budget_line(
            budget=budget,
            item_code=str(request.data["item_code"]),
            new_amount=amt,
            actor=request.user,
        )
        return Response({"item_code": line.item_id, "amount": str(line.amount)})
    except (CoreDomainError, KeyError, ValueError, InvalidOperation) as exc:
        return _domain_error_response(exc)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def budget_preview_view(request: Request, budget_id: int) -> Response:
    """Read-only live preview of budget totals and derived lines using server math."""
    budget = get_object_or_404(
        Budget.objects.select_related("subsidiary", "fiscal_year"), pk=budget_id
    )
    if not user_can_manage_subsidiary(request.user, budget.subsidiary_id):
        return Response(
            {"detail": "لا تملك صلاحية معاينة ميزانية شركة فرعية لست شريك جهد فيها."},
            status=status.HTTP_403_FORBIDDEN,
        )
    try:
        overrides: dict[str, Decimal] = {}
        raw_lines = request.data.get("lines", [])
        if isinstance(raw_lines, list):
            for entry in raw_lines:
                code = str(entry["item_code"])
                overrides[code] = _parse_decimal(entry.get("amount"), f"قيمة البند ({code})")
        totals, derived_lines = preview_budget_totals(
            budget=budget,
            manual_overrides=overrides,
        )
        return Response(
            {
                "totals": {
                    "total_assets": str(totals.total_assets),
                    "total_capital": str(totals.total_capital),
                    "total_debts": str(totals.total_debts),
                    "result_before_grants": str(totals.result_before_grants),
                    "grants_total": str(totals.grants_total),
                    "net_result": str(totals.net_result),
                    "result_type": totals.result_type,
                },
                "derived_lines": {k: str(v) for k, v in derived_lines.items()},
            }
        )
    except (CoreDomainError, KeyError, ValueError, InvalidOperation) as exc:
        return _domain_error_response(exc)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def budget_submit_view(request: Request, budget_id: int) -> Response:
    """Submit a draft budget for approval (admin or effort partner of that subsidiary)."""
    budget = get_object_or_404(Budget, pk=budget_id)
    if not user_can_manage_subsidiary(request.user, budget.subsidiary_id):
        return Response(
            {"detail": "لا تملك صلاحية تقديم ميزانية شركة فرعية لست شريك جهد فيها."},
            status=status.HTTP_403_FORBIDDEN,
        )
    try:
        submit_budget(budget=budget, actor=request.user)
        return Response({"id": budget.pk, "status": budget.status})
    except CoreDomainError as exc:
        return _domain_error_response(exc)


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsAdminRole])
def budget_return_to_draft_view(request: Request, budget_id: int) -> Response:
    """Return a submitted budget to draft for revision (admin only)."""
    budget = get_object_or_404(Budget, pk=budget_id)
    try:
        return_budget_to_draft(
            budget=budget,
            actor=request.user,
            reason=str(request.data.get("reason", "")),
        )
        return Response({"id": budget.pk, "status": budget.status})
    except CoreDomainError as exc:
        return _domain_error_response(exc)


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsAdminRole])
def budget_approve_view(request: Request, budget_id: int) -> Response:
    """Approve a submitted budget (admin only)."""
    budget = get_object_or_404(Budget, pk=budget_id)
    try:
        approve_budget(
            budget=budget,
            actor=request.user,
            decision_ref=str(request.data.get("decision_ref", "")),
        )
        return Response({"id": budget.pk, "status": budget.status})
    except CoreDomainError as exc:
        return _domain_error_response(exc)


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def assets_view(request: Request) -> Response:
    """List assets or create an asset (admin or effort partner of that subsidiary)."""
    if request.method == "GET":
        from django.db.models import Prefetch

        from calc.depreciation import compute_asset_depreciation_for_year

        fy_id_param = request.query_params.get("fiscal_year_id")
        fy_label_param = request.query_params.get("fiscal_year")
        target_fy: FiscalYear | None = None
        if fy_id_param and str(fy_id_param).strip().isdigit():
            target_fy = FiscalYear.objects.filter(pk=int(str(fy_id_param).strip())).first()
        elif fy_label_param:
            target_fy = FiscalYear.objects.filter(label=str(fy_label_param).strip()).first()
        if target_fy is None:
            target_fy = FiscalYear.objects.order_by("-start_date").first()

        ref_year = (
            int(target_fy.label)
            if target_fy and target_fy.label.isdigit()
            else (target_fy.start_date.year if target_fy else 2026)
        )

        assets = (
            Asset.objects.select_related("subsidiary")
            .prefetch_related(
                Prefetch(
                    "depreciation_entries",
                    queryset=DepreciationEntry.objects.select_related("fiscal_year").order_by(
                        "fiscal_year__start_date"
                    ),
                ),
                Prefetch(
                    "valuations",
                    queryset=AssetValuation.objects.select_related("fiscal_year").order_by(
                        "-fiscal_year__start_date"
                    ),
                ),
            )
            .order_by("-id")
        )
        comp_param = str(request.query_params.get("company_id", "")).strip()
        if comp_param.isdigit():
            assets = assets.filter(subsidiary_id=int(comp_param))
        rows = []
        for a in assets:
            locked_entries = list(a.depreciation_entries.all())
            locked_fy_ids = {e.fiscal_year_id for e in locked_entries}
            valuations_list = list(a.valuations.all())

            if target_fy is not None:
                cur_dep = compute_asset_state_for_year(
                    asset=a,
                    fiscal_year=target_fy,
                    locked_entries_cache=locked_entries,
                    valuations_cache=valuations_list,
                )
                is_year_locked = target_fy.pk in locked_fy_ids
                if a.valuation_method == Asset.ValuationMethod.MARKET_VALUE:
                    _, raw_needs_valuation, current_note = resolve_asset_market_valuation(
                        asset=a,
                        fiscal_year=target_fy,
                        valuations_cache=valuations_list,
                    )
                    needs_valuation = False if is_year_locked else raw_needs_valuation
                else:
                    needs_valuation = False
                    current_note = ""
            else:
                is_year_locked = False
                if a.valuation_method == Asset.ValuationMethod.MARKET_VALUE or not a.useful_life_years:
                    cur_dep = None
                    needs_valuation = True
                    current_note = ""
                else:
                    cur_dep = compute_asset_depreciation_for_year(
                        original_value=a.original_value,
                        acquired_on=a.acquired_on,
                        useful_life_years=a.useful_life_years,
                        year_label=ref_year,
                        year_start=date(ref_year, 1, 1),
                        year_end=date(ref_year, 12, 31),
                    )
                    needs_valuation = False
                    current_note = ""

            schedule = compute_asset_display_schedule(
                asset=a,
                locked_entries_cache=locked_entries,
            )
            valuations_payload = [
                {
                    "id": v.pk,
                    "fiscal_year_id": v.fiscal_year_id,
                    "fiscal_year_label": v.fiscal_year.label,
                    "market_value": str(v.market_value),
                    "note": v.note,
                    "is_locked": v.fiscal_year_id in locked_fy_ids,
                }
                for v in valuations_list
            ]
            rows.append(
                {
                    "id": a.pk,
                    "subsidiary_id": a.subsidiary_id,
                    "subsidiary_name": a.subsidiary.name,
                    "subsidiary_is_active": a.subsidiary.is_active,
                    "category": a.category,
                    "name": a.name,
                    "original_value": str(a.original_value),
                    "acquired_on": a.acquired_on.isoformat(),
                    "valuation_method": a.valuation_method,
                    "useful_life_years": a.useful_life_years,
                    "is_approved": a.approved_by_id is not None,
                    "fiscal_year_id": target_fy.pk if target_fy else None,
                    "fiscal_year_label": target_fy.label if target_fy else str(ref_year),
                    "is_year_locked": is_year_locked,
                    "has_locked_years": len(locked_entries) > 0,
                    "needs_valuation": needs_valuation,
                    "current_valuation_note": current_note,
                    "year_depreciation": str(cur_dep.amount) if cur_dep else "0.00",
                    "accumulated_depreciation": str(cur_dep.accumulated_after) if cur_dep else "0.00",
                    "net_value": str(cur_dep.net_after) if cur_dep else str(a.original_value),
                    "schedule": schedule,
                    "valuations": valuations_payload,
                }
            )
        return Response(rows)

    try:
        sub_id = int(request.data["subsidiary_id"])
        if not user_can_manage_subsidiary(request.user, sub_id):
            return Response(
                {"detail": "لا تملك صلاحية إدخال أصول لشركة فرعية لست شريك جهد فيها."},
                status=status.HTTP_403_FORBIDDEN,
            )
        sub = get_object_or_404(Company, pk=sub_id)
        original_value = _parse_decimal(
            request.data.get("original_value"), "القيمة الأصلية للأصل", positive=True
        )
        valuation_method = str(
            request.data.get("valuation_method") or Asset.ValuationMethod.DEPRECIATION
        ).strip()
        useful_life_years: int | None
        if valuation_method == Asset.ValuationMethod.MARKET_VALUE:
            useful_life_years = None
        else:
            useful_life_years = _parse_positive_int(request.data.get("useful_life_years"))

        with transaction.atomic():
            asset = create_asset(
                subsidiary=sub,
                category=str(request.data["category"]).strip(),
                name=str(request.data["name"]).strip(),
                original_value=original_value,
                acquired_on=date.fromisoformat(str(request.data["acquired_on"])),
                valuation_method=valuation_method,
                useful_life_years=useful_life_years,
                entered_by=request.user,
            )
            if is_admin_user(request.user):
                approve_asset(asset=asset, approved_by=request.user)

            initial_mv_raw = request.data.get("initial_market_value")
            if (
                valuation_method == Asset.ValuationMethod.MARKET_VALUE
                and initial_mv_raw is not None
                and str(initial_mv_raw).strip() != ""
            ):
                fy_id = request.data.get("fiscal_year_id")
                fy = (
                    get_object_or_404(FiscalYear, pk=int(fy_id))
                    if fy_id
                    else FiscalYear.objects.order_by("-start_date").first()
                )
                if fy is not None:
                    set_asset_market_valuation(
                        asset=asset,
                        fiscal_year=fy,
                        market_value=_parse_decimal(initial_mv_raw, "القيمة السوقية للأصل"),
                        note=str(request.data.get("valuation_note", "")).strip(),
                        actor=request.user,
                    )
        return Response({"id": asset.pk}, status=status.HTTP_201_CREATED)
    except (CoreDomainError, KeyError, ValueError, InvalidOperation) as exc:
        return _domain_error_response(exc)


@api_view(["PATCH"])
@permission_classes([IsAuthenticated])
def asset_detail_view(request: Request, asset_id: int) -> Response:
    """Update an asset's valuation_method and/or useful_life_years."""
    asset = get_object_or_404(Asset.objects.select_related("subsidiary"), pk=asset_id)
    if asset.approved_by_id is not None:
        if not is_admin_user(request.user):
            return Response(
                {"detail": "تعديل خصائص أصل معتمد محصور بمستخدم admin فقط."},
                status=status.HTTP_403_FORBIDDEN,
            )
    else:
        if not user_can_manage_subsidiary(request.user, asset.subsidiary_id):
            return Response(
                {"detail": "لا تملك صلاحية تعديل أصل تابع لشركة فرعية لست شريك جهد فيها."},
                status=status.HTTP_403_FORBIDDEN,
            )

    try:
        valuation_method = (
            str(request.data["valuation_method"]).strip()
            if "valuation_method" in request.data and request.data["valuation_method"] is not None
            else None
        )
        effective_method = valuation_method or asset.valuation_method
        kwargs: dict[str, Any] = {
            "asset": asset,
            "actor": request.user,
            "valuation_method": valuation_method,
            "reason": str(request.data.get("reason", "")),
            "decision_ref": str(request.data.get("decision_ref", "")),
        }
        if effective_method == Asset.ValuationMethod.MARKET_VALUE:
            kwargs["useful_life_years"] = None
        elif "useful_life_years" in request.data:
            raw_life = request.data.get("useful_life_years")
            kwargs["useful_life_years"] = (
                None if raw_life is None or str(raw_life).strip() == "" else _parse_positive_int(raw_life)
            )

        updated = update_asset(**kwargs)
        return Response(
            {
                "id": updated.pk,
                "valuation_method": updated.valuation_method,
                "useful_life_years": updated.useful_life_years,
            }
        )
    except (CoreDomainError, KeyError, ValueError, InvalidOperation) as exc:
        return _domain_error_response(exc)


@api_view(["PUT"])
@permission_classes([IsAuthenticated])
def asset_valuation_view(request: Request, asset_id: int, fiscal_year_id: int) -> Response:
    """Set or update the yearly market valuation of a market-valued asset for an open fiscal year."""
    asset = get_object_or_404(Asset.objects.select_related("subsidiary"), pk=asset_id)
    if not user_can_manage_subsidiary(request.user, asset.subsidiary_id):
        return Response(
            {"detail": "لا تملك صلاحية تقييم أصل تابع لشركة فرعية لست شريك جهد فيها."},
            status=status.HTTP_403_FORBIDDEN,
        )
    fiscal_year = get_object_or_404(FiscalYear, pk=fiscal_year_id)
    try:
        market_value = _parse_decimal(
            request.data.get("market_value"), "القيمة السوقية للأصل", positive=False
        )
        valuation = set_asset_market_valuation(
            asset=asset,
            fiscal_year=fiscal_year,
            market_value=market_value,
            note=str(request.data.get("note", "")),
            actor=request.user,
            decision_ref=str(request.data.get("decision_ref", "")),
        )
        return Response(
            {
                "id": valuation.pk,
                "asset_id": asset.pk,
                "fiscal_year_id": fiscal_year.pk,
                "fiscal_year_label": fiscal_year.label,
                "market_value": str(valuation.market_value),
                "note": valuation.note,
            }
        )
    except (CoreDomainError, KeyError, ValueError, InvalidOperation) as exc:
        return _domain_error_response(exc)


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def loans_view(request: Request) -> Response:
    """List loans or create a loan (admin or effort partner of the LENDER subsidiary)."""
    if request.method == "GET":
        loans = IntercompanyLoan.objects.select_related("lender", "borrower").order_by("-id")
        comp_param = str(request.query_params.get("company_id", "")).strip()
        fy_param = str(request.query_params.get("fiscal_year", "")).strip()
        if comp_param.isdigit():
            cid = int(comp_param)
            loans = loans.filter(Q(lender_id=cid) | Q(borrower_id=cid))
        if fy_param:
            fy_obj = FiscalYear.objects.filter(label=fy_param).first()
            if fy_obj is not None:
                loans = loans.filter(
                    loan_date__gte=fy_obj.start_date,
                    loan_date__lte=fy_obj.end_date,
                )
        return Response(
            [
                {
                    "id": loan.pk,
                    "lender_id": loan.lender_id,
                    "lender_name": loan.lender.name,
                    "lender_is_active": loan.lender.is_active,
                    "borrower_id": loan.borrower_id,
                    "borrower_name": loan.borrower.name,
                    "borrower_is_active": loan.borrower.is_active,
                    "loan_date": loan.loan_date.isoformat(),
                    "amount": str(loan.amount),
                    "remaining": str(get_loan_remaining_balance(loan)),
                    "reason": loan.reason,
                    "status": loan.status,
                }
                for loan in loans
            ]
        )

    try:
        lender_id = int(request.data["lender_id"])
        if not user_can_manage_subsidiary(request.user, lender_id):
            return Response(
                {"detail": "السلفة بين فرعيتين يدخلها شريك الفرعية المموِّلة أو admin فقط."},
                status=status.HTTP_403_FORBIDDEN,
            )
        lender = get_object_or_404(Company, pk=lender_id)
        borrower = get_object_or_404(Company, pk=int(request.data["borrower_id"]))
        amount = _parse_decimal(request.data.get("amount"), "مبلغ السلفة", positive=True)
        reason = str(request.data.get("reason", "")).strip()
        if not reason:
            raise ValueError("سبب السلفة مطلوب ولا يمكن أن يكون فارغاً.")
        due_str = request.data.get("due_date")
        with transaction.atomic():
            loan = create_intercompany_loan(
                lender=lender,
                borrower=borrower,
                loan_date=date.fromisoformat(str(request.data["loan_date"])),
                amount=amount,
                reason=reason,
                due_date=date.fromisoformat(str(due_str)) if due_str else None,
                entered_by=request.user,
            )
            if is_admin_user(request.user):
                approve_loan(loan=loan, approved_by=request.user)
        return Response({"id": loan.pk, "status": loan.status}, status=status.HTTP_201_CREATED)
    except (CoreDomainError, KeyError, ValueError, InvalidOperation) as exc:
        return _domain_error_response(exc)


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsAdminRole])
def loan_repay_view(request: Request, loan_id: int) -> Response:
    """Record a loan repayment (admin only)."""
    loan = get_object_or_404(IntercompanyLoan, pk=loan_id)
    try:
        amount = _parse_decimal(request.data.get("amount"), "مبلغ التسديد", positive=True)
        rep = record_loan_repayment(
            loan=loan,
            amount=amount,
            repaid_on=date.fromisoformat(str(request.data["repaid_on"])),
            actor=request.user,
        )
        return Response({"id": rep.pk}, status=status.HTTP_201_CREATED)
    except (CoreDomainError, KeyError, ValueError, InvalidOperation) as exc:
        return _domain_error_response(exc)


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsAdminRole])
def distribution_preview_view(request: Request) -> Response:
    """Preview a distribution for an approved budget without writing any DB records (admin only)."""
    try:
        budget = get_object_or_404(Budget, pk=int(request.data["budget_id"]))
        if not hasattr(budget, "company_result"):
            return Response(
                {"detail": "لا توجد نتيجة شركة معتمدة لهذه الميزانية بعد."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return Response(preview_distribution(company_result=budget.company_result))
    except (CoreDomainError, KeyError, ValueError) as exc:
        return _domain_error_response(exc)


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsAdminRole])
def distribution_approve_view(request: Request) -> Response:
    """Prepare, review, and approve a distribution for an approved budget (admin only)."""
    try:
        budget = get_object_or_404(Budget, pk=int(request.data["budget_id"]))
        if not hasattr(budget, "company_result"):
            return Response(
                {"detail": "لا توجد نتيجة شركة معتمدة لهذه الميزانية بعد."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        idem_key = str(request.data.get("idempotency_key", f"DIST-BUDGET-{budget.pk}"))
        with transaction.atomic():
            dist = prepare_distribution(
                company_result=budget.company_result,
                idempotency_key=idem_key,
                actor=request.user,
            )
            if dist.status == Distribution.Status.DRAFT:
                review_distribution(distribution=dist, actor=request.user)
            if dist.status == Distribution.Status.REVIEWED:
                approve_distribution(distribution=dist, actor=request.user)

            ent_ids = list(
                Entitlement.objects.filter(distribution_line__distribution=dist)
                .order_by("id")
                .values_list("id", flat=True)
            )
        return Response(
            {
                "distribution_id": dist.pk,
                "status": dist.status,
                "entitlement_ids": ent_ids,
            }
        )
    except (CoreDomainError, KeyError, ValueError) as exc:
        return _domain_error_response(exc)


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsAdminRole])
def payments_view(request: Request) -> Response:
    """Record a payment against an entitlement (admin only)."""
    try:
        ent = get_object_or_404(Entitlement, pk=int(request.data["entitlement_id"]))
        amount = _parse_decimal(request.data.get("amount"), "مبلغ الدفعة", positive=True)
        pay = record_payment(
            entitlement=ent,
            amount=amount,
            paid_on=date.fromisoformat(str(request.data["paid_on"])),
            method=str(request.data.get("method", "")),
            note=str(request.data.get("note", "")),
            created_by=request.user,
        )
        return Response({"id": pay.pk}, status=status.HTTP_201_CREATED)
    except (CoreDomainError, KeyError, ValueError, InvalidOperation) as exc:
        return _domain_error_response(exc)


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsAdminRole])
def payment_reverse_view(request: Request, payment_id: int) -> Response:
    """Reverse a recorded payment with a mandatory reason (admin only)."""
    pay = get_object_or_404(Payment, pk=payment_id)
    try:
        paid_on_raw = request.data.get("paid_on")
        paid_on_val = (
            date.fromisoformat(str(paid_on_raw)) if paid_on_raw else date.today()
        )
        rev = reverse_payment(
            payment=pay,
            paid_on=paid_on_val,
            reason=str(request.data.get("reason", "")),
            created_by=request.user,
            decision_ref=str(request.data.get("decision_ref", "")),
        )
        return Response({"id": rev.pk}, status=status.HTTP_201_CREATED)
    except (CoreDomainError, KeyError, ValueError) as exc:
        return _domain_error_response(exc)


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsAdminRole])
def entitlement_choice_view(request: Request, entitlement_id: int) -> Response:
    """Record withdrawal/reinvest choice on an entitlement (admin only)."""
    ent = get_object_or_404(Entitlement, pk=entitlement_id)
    try:
        withdraw_amount = _parse_decimal(request.data.get("withdraw_amount"), "مبلغ السحب")
        reinvest_amount = _parse_decimal(request.data.get("reinvest_amount"), "مبلغ إعادة الضخ")
        choice = record_entitlement_choice(
            entitlement=ent,
            withdraw_amount=withdraw_amount,
            reinvest_amount=reinvest_amount,
            decided_by=request.user,
        )
        return Response({"id": choice.pk}, status=status.HTTP_201_CREATED)
    except (CoreDomainError, KeyError, ValueError, InvalidOperation) as exc:
        return _domain_error_response(exc)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def zakat_readiness_view(request: Request) -> Response:
    """Return per-fiscal-year zakat readiness checklist, active rules, and group summary."""
    raw_fy_id = request.query_params.get("fiscal_year_id")
    if not raw_fy_id:
        return Response(
            {"detail": "معرّف السنة التجارية (fiscal_year_id) مطلوب."},
            status=status.HTTP_400_BAD_REQUEST,
        )
    try:
        fy_id = int(raw_fy_id)
    except ValueError:
        return Response(
            {"detail": "معرّف السنة التجارية غير صالح."},
            status=status.HTTP_400_BAD_REQUEST,
        )
    fy = get_object_or_404(FiscalYear, pk=fy_id)
    try:
        return Response(get_fiscal_year_zakat_readiness(fiscal_year=fy))
    except CoreDomainError as exc:
        return _domain_error_response(exc)


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def zakat_view(request: Request) -> Response:
    """List zakat calculations or compute zakat for a fiscal year (admin only)."""
    if request.method == "GET":
        include_superseded = str(
            request.query_params.get("include_superseded", "")
        ).lower() in ("1", "true", "yes")
        qs = (
            ZakatCalculation.objects.select_related("person", "fiscal_year")
            .prefetch_related("components")
            .order_by("-fiscal_year__start_date", "person_id", "-version")
        )
        if not include_superseded:
            qs = qs.exclude(status=ZakatCalculation.Status.SUPERSEDED)

        rows: list[dict[str, Any]] = []
        seen_keys: set[tuple[int, int]] = set()
        for c in qs:
            key = (c.person_id, c.fiscal_year_id)
            if not include_superseded and key in seen_keys:
                continue
            seen_keys.add(key)
            comp_map = {comp.kind: comp.amount for comp in c.components.all()}
            cap_comp = comp_map.get(ZakatComponent.Kind.CAPITAL_END_OF_YEAR)
            res_comp = comp_map.get(ZakatComponent.Kind.RESULT_SHARE)
            rows.append(
                {
                    "id": c.pk,
                    "person_id": c.person_id,
                    "person_name": c.person.full_name,
                    "fiscal_year": c.fiscal_year.label,
                    "version": c.version,
                    "kind": c.kind,
                    "status": c.status,
                    "rate": str(c.rate),
                    "capital_end_of_year": str(cap_comp) if cap_comp is not None else None,
                    "result_share": str(res_comp) if res_comp is not None else None,
                    "own_funds": str(c.own_funds),
                    "non_zakat_share": str(c.non_zakat_share),
                    "base": str(c.base),
                    "nisab": str(c.nisab) if c.nisab is not None else None,
                    "due": str(c.due),
                    "advances_share": str(c.advances_share),
                    "carried_in": str(c.carried_in),
                    "remaining": str(c.remaining),
                    "carried_out": str(c.carried_out),
                }
            )
        return Response(rows)

    if not is_admin_user(request.user):
        return Response(
            {"detail": "حساب الزكاة واعتمادها محصور بمستخدم admin فقط."},
            status=status.HTTP_403_FORBIDDEN,
        )

    try:
        from apps.zakat.services import get_archived_companies_in_fiscal_year

        fy = get_object_or_404(FiscalYear, pk=int(request.data["fiscal_year_id"]))
        calcs = compute_fiscal_year_zakat(fiscal_year=fy, actor=request.user)
        archived_names = get_archived_companies_in_fiscal_year(fiscal_year=fy)
        payload: dict[str, Any] = {
            "calculation_ids": [c.pk for c in calcs],
            "status": calcs[0].status if calcs else "",
        }
        if archived_names:
            payload["warning"] = (
                f"تنبيه: أُرشفت خلال السنة التجارية {fy.label} الشركات التالية: "
                f"{'، '.join(archived_names)}؛ استثمارات وتسبيقات إيجار ميزانياتها غير مجمّعة في الوعاء."
            )
        return Response(payload)
    except (CoreDomainError, KeyError, ValueError) as exc:
        return _domain_error_response(exc)


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsAdminRole])
def zakat_approve_view(request: Request) -> Response:
    """Approve zakat calculations for a fiscal year (admin only)."""
    try:
        fy = get_object_or_404(FiscalYear, pk=int(request.data["fiscal_year_id"]))
        calcs = approve_fiscal_year_zakat(fiscal_year=fy, actor=request.user)
        return Response({"approved_ids": [c.pk for c in calcs]})
    except (CoreDomainError, KeyError, ValueError) as exc:
        return _domain_error_response(exc)


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def zakat_advance_view(request: Request) -> Response:
    """List zakat advances or record a mid-year zakat advance (POST admin only)."""
    if request.method == "GET":
        from apps.zakat.models import ZakatAdvance

        advances = ZakatAdvance.objects.select_related(
            "fiscal_year", "payer_subsidiary"
        ).order_by("-paid_on", "-id")
        return Response(
            [
                {
                    "id": a.pk,
                    "fiscal_year_id": a.fiscal_year_id,
                    "fiscal_year": a.fiscal_year.label,
                    "payer_subsidiary_id": a.payer_subsidiary_id,
                    "payer_subsidiary_name": a.payer_subsidiary.name,
                    "amount": str(a.amount),
                    "paid_on": a.paid_on.isoformat(),
                }
                for a in advances
            ]
        )

    if not is_admin_user(request.user):
        return Response(
            {"detail": "تسجيل تسبيق الزكاة محصور بمستخدم admin فقط."},
            status=status.HTTP_403_FORBIDDEN,
        )

    try:
        fy = get_object_or_404(FiscalYear, pk=int(request.data["fiscal_year_id"]))
        sub = get_object_or_404(Company, pk=int(request.data["payer_subsidiary_id"]))
        amount = _parse_decimal(request.data.get("amount"), "مبلغ تسبيق الزكاة", positive=True)
        adv = record_zakat_advance(
            fiscal_year=fy,
            payer_subsidiary=sub,
            amount=amount,
            paid_on=date.fromisoformat(str(request.data["paid_on"])),
            actor=request.user,
        )
        return Response({"id": adv.pk}, status=status.HTTP_201_CREATED)
    except (CoreDomainError, KeyError, ValueError, InvalidOperation) as exc:
        return _domain_error_response(exc)


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsAdminRole])
def imports_view(request: Request) -> Response:
    """Trigger 2025 migration import (admin only; wired to apps.imports in Phase 12)."""
    from apps.imports.services import import_migration_2025_payload

    try:
        batch = import_migration_2025_payload(
            payload=dict(request.data),
            file_name=str(request.data.get("file_name", "api_import.json")),
            imported_by=request.user,
        )
        return Response(
            {"batch_id": batch.pk, "status": batch.status, "row_count": batch.row_count},
            status=status.HTTP_201_CREATED,
        )
    except (CoreDomainError, KeyError, ValueError) as exc:
        return _domain_error_response(exc)


@api_view(["GET"])
@permission_classes([IsAuthenticated, IsAdminRole])
def imports_excel_template_view(request: Request) -> Response:
    """Download the official RTL Arabic Excel (.xlsx) template (admin only)."""
    from django.http import HttpResponse

    from apps.imports.excel_services import generate_excel_template

    xlsx_bytes = generate_excel_template()
    resp = HttpResponse(
        xlsx_bytes,
        content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )
    resp["Content-Disposition"] = 'attachment; filename="kds_import_template.xlsx"'
    return resp  # type: ignore[return-value]


MAX_EXCEL_UPLOAD_BYTES = 5 * 1024 * 1024


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsAdminRole])
def imports_excel_parse_view(request: Request) -> Response:
    """Read-only parse of an uploaded .xlsx file returning column & row match suggestions (admin only)."""
    from apps.imports.excel_services import parse_excel_workbook

    uploaded = request.FILES.get("file")
    if uploaded is None:
        return Response(
            {"detail": "يرجى إرفاق ملف Excel (.xlsx)."},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if (getattr(uploaded, "size", 0) or 0) > MAX_EXCEL_UPLOAD_BYTES:
        return Response(
            {"detail": "حجم ملف Excel يتجاوز الحد الأقصى المسموح به (5 ميغابايت)."},
            status=status.HTTP_400_BAD_REQUEST,
        )

    sheet_name = request.data.get("sheet_name") or None
    target_type = request.data.get("target_type") or None
    try:
        parsed = parse_excel_workbook(
            file_obj=uploaded,
            sheet_name=str(sheet_name) if sheet_name else None,
            target_type=str(target_type) if target_type else None,
        )
        parsed["file_name"] = getattr(uploaded, "name", "import.xlsx")
        return Response(parsed, status=status.HTTP_200_OK)
    except (CoreDomainError, KeyError, ValueError) as exc:
        return _domain_error_response(exc)


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsAdminRole])
def imports_excel_commit_view(request: Request) -> Response:
    """Atomically commit confirmed Excel column & row mappings (single-sheet or multi-sheet, admin only)."""
    from apps.imports.excel_services import commit_excel_import, commit_excel_multi_import

    try:
        if "sheets" in request.data and isinstance(request.data.get("sheets"), list):
            result = commit_excel_multi_import(
                sheets=list(request.data.get("sheets") or []),
                decision_ref=str(request.data.get("decision_ref", "")),
                file_name=str(request.data.get("file_name", "excel_import.xlsx")),
                imported_by=request.user,
            )
        else:
            result = commit_excel_import(
                target_type=str(request.data.get("target_type", "")),
                column_mapping=dict(request.data.get("column_mapping") or {}),
                row_mappings=list(request.data.get("row_mappings") or []),
                rows=list(request.data.get("rows") or []),
                decision_ref=str(request.data.get("decision_ref", "")),
                file_name=str(request.data.get("file_name", "excel_import.xlsx")),
                imported_by=request.user,
            )
        return Response(result, status=status.HTTP_201_CREATED)
    except (CoreDomainError, KeyError, ValueError, TypeError, InvalidOperation) as exc:
        return _domain_error_response(exc)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def audit_logs_view(request: Request) -> Response:
    """List audit logs (read-only), with optional server-side filters & pagination."""
    qs = AuditLog.objects.select_related("actor").order_by("-at", "-id")

    search = str(request.query_params.get("search", "")).strip()
    object_type = str(request.query_params.get("object_type", "")).strip()
    actor_param = str(request.query_params.get("actor", "")).strip()
    date_from = str(request.query_params.get("date_from", "")).strip()
    date_to = str(request.query_params.get("date_to", "")).strip()

    if object_type:
        qs = qs.filter(object_type=object_type)
    if actor_param:
        qs = qs.filter(actor__username__icontains=actor_param)
    if date_from:
        try:
            qs = qs.filter(at__date__gte=date.fromisoformat(date_from))
        except ValueError:
            pass
    if date_to:
        try:
            qs = qs.filter(at__date__lte=date.fromisoformat(date_to))
        except ValueError:
            pass
    if search:
        qs = qs.filter(
            Q(actor__username__icontains=search)
            | Q(action__icontains=search)
            | Q(object_type__icontains=search)
            | Q(reason__icontains=search)
            | Q(decision_ref__icontains=search)
        )

    def _serialize_log(log: AuditLog) -> dict[str, Any]:
        return {
            "id": log.pk,
            "at": log.at.isoformat(),
            "actor": log.actor.username if log.actor else "system",
            "action": log.action,
            "object_type": log.object_type,
            "object_id": log.object_id,
            "old_value": log.old_value,
            "new_value": log.new_value,
            "reason": log.reason,
            "decision_ref": log.decision_ref,
            "effective_on": log.effective_on.isoformat() if log.effective_on else None,
            "entered_at": log.entered_at.isoformat(),
        }

    paginated = str(request.query_params.get("paginated", "")).lower() in ("1", "true", "yes")
    if paginated:
        try:
            page = max(1, int(request.query_params.get("page", 1)))
        except (TypeError, ValueError):
            page = 1
        try:
            page_size = min(200, max(1, int(request.query_params.get("page_size", 25))))
        except (TypeError, ValueError):
            page_size = 25
        total = qs.count()
        offset = (page - 1) * page_size
        page_rows = list(qs[offset : offset + page_size])
        object_types = list(
            AuditLog.objects.order_by("object_type")
            .values_list("object_type", flat=True)
            .distinct()
        )
        return Response(
            {
                "count": total,
                "page": page,
                "page_size": page_size,
                "results": [_serialize_log(log) for log in page_rows],
                "object_types": object_types,
            }
        )

    logs = qs[:200]
    return Response([_serialize_log(log) for log in logs])


def _auth_user_payload(
    user: Any,
    *,
    must_change_password: bool | None = None,
) -> dict[str, Any]:
    """User role and subsidiary scope returned by the authentication endpoints."""
    from apps.core.permissions import get_effort_partner_subsidiary_ids

    app_user = getattr(user, "app_user", None)
    role = (
        app_user.role
        if app_user is not None
        else ("admin" if is_admin_user(user) else "effort_partner")
    )
    must_change = (
        bool(must_change_password)
        if must_change_password is not None
        else bool(user.check_password("admin123"))
    )
    return {
        "id": user.pk,
        "username": user.username,
        "role": role,
        "is_admin": is_admin_user(user),
        "must_change_password": must_change,
        "subsidiary_ids": sorted(get_effort_partner_subsidiary_ids(user)),
    }


def _set_csrf_cookie(response: Response, request: Request) -> None:
    """Expose the double-submit CSRF token the browser must echo in a header."""
    response.set_cookie(
        settings.CSRF_COOKIE_NAME,
        get_token(request._request),
        max_age=settings.SESSION_ABSOLUTE_TIMEOUT_SECONDS,
        httponly=False,
        secure=settings.CSRF_COOKIE_SECURE,
        samesite="Lax",
    )


MAX_LOGIN_ATTEMPTS = 5
MAX_LOGIN_ATTEMPTS_PER_USER = 10
LOGIN_LOCKOUT_SECONDS = 15 * 60


def _get_client_ip(request: Request) -> str:
    """Return a platform-trusted client IP without trusting spoofable X-Forwarded-For."""
    if getattr(settings, "IS_VERCEL", False):
        vercel_ip = (
            request.META.get("HTTP_X_VERCEL_FORWARDED_FOR", "").split(",")[0].strip()
            or request.META.get("HTTP_X_REAL_IP", "").strip()
        )
        if vercel_ip:
            return vercel_ip
    return request.META.get("REMOTE_ADDR", "unknown") or "unknown"


def _login_throttle_key(username: str, request: Request) -> str:
    ip = _get_client_ip(request)
    return f"kds_login_fail:{username.lower()}:{ip}"


def _login_user_throttle_key(username: str) -> str:
    return f"kds_login_fail_user:{username.lower()}"


@api_view(["POST"])
@permission_classes([])
def auth_login_view(request: Request) -> Response:
    """Authenticate username/password and open an httpOnly refresh-token session."""
    import logging

    from django.contrib.auth import authenticate
    from django.core.cache import cache
    from rest_framework_simplejwt.tokens import RefreshToken

    from apps.core.session import set_refresh_cookie, start_session

    sec_logger = logging.getLogger("kds.security")
    username = str(request.data.get("username", "")).strip()
    password = str(request.data.get("password", ""))
    throttle_key = _login_throttle_key(username, request)
    user_throttle_key = _login_user_throttle_key(username)
    attempts = int(cache.get(throttle_key, 0) or 0)
    user_attempts = int(cache.get(user_throttle_key, 0) or 0)
    if attempts >= MAX_LOGIN_ATTEMPTS or user_attempts >= MAX_LOGIN_ATTEMPTS_PER_USER:
        sec_logger.warning("login_locked username=%s", username)
        return Response(
            {"detail": "تم تجاوز الحد المسموح لمحاولات الدخول الفاشلة. يرجى المحاولة بعد 15 دقيقة."},
            status=status.HTTP_429_TOO_MANY_REQUESTS,
        )

    user = authenticate(request=request._request, username=username, password=password)
    if user is None:
        new_attempts = attempts + 1
        new_user_attempts = user_attempts + 1
        cache.set(throttle_key, new_attempts, timeout=LOGIN_LOCKOUT_SECONDS)
        cache.set(user_throttle_key, new_user_attempts, timeout=LOGIN_LOCKOUT_SECONDS)
        sec_logger.warning("login_failed username=%s attempts=%s", username, new_attempts)
        return Response(
            {"detail": "اسم المستخدم أو كلمة المرور غير صحيحة."},
            status=status.HTTP_401_UNAUTHORIZED,
        )

    cache.delete_many([throttle_key, user_throttle_key])

    must_change = password == "admin123"
    refresh = RefreshToken.for_user(user)
    start_session(
        request.session,
        refresh_token=refresh,
        must_change_password=must_change,
    )
    # The access token is bound to this session, so logout and the idle/absolute
    # timeouts revoke it before its own 15 minute lifetime is over.
    refresh[SESSION_CLAIM] = request.session.session_key
    response = Response(
        {
            "access": str(refresh.access_token),
            "user": _auth_user_payload(user, must_change_password=must_change),
        }
    )
    set_refresh_cookie(response, refresh)
    _set_csrf_cookie(response, request)
    return response


@api_view(["POST"])
def auth_change_password_view(request: Request) -> Response:
    """Allow an authenticated user to replace a weak/default password."""
    from django.contrib.auth.password_validation import validate_password
    from django.core.exceptions import ValidationError as DjangoValidationError

    current_password = str(request.data.get("current_password", ""))
    new_password = str(request.data.get("new_password", ""))
    if not request.user.check_password(current_password):
        return Response(
            {"detail": "كلمة المرور الحالية غير صحيحة."},
            status=status.HTTP_400_BAD_REQUEST,
        )
    try:
        validate_password(new_password, user=request.user)
    except DjangoValidationError as exc:
        return Response(
            {"detail": " ".join(exc.messages)},
            status=status.HTTP_400_BAD_REQUEST,
        )
    request.user.set_password(new_password)
    request.user.save(update_fields=["password"])

    from apps.core.session import MUST_CHANGE_PASSWORD_KEY, load_session

    must_change = new_password == "admin123"
    updated_keys: set[str] = set()
    session = getattr(request, "session", None)
    if session is not None and session.session_key:
        session[MUST_CHANGE_PASSWORD_KEY] = must_change
        session.save()
        updated_keys.add(session.session_key)
    token_sid = request.auth.get(SESSION_CLAIM) if hasattr(request.auth, "get") else None
    if isinstance(token_sid, str) and token_sid and token_sid not in updated_keys:
        bound_session = load_session(token_sid)
        if bound_session is not None and bound_session.session_key:
            bound_session[MUST_CHANGE_PASSWORD_KEY] = must_change
            bound_session.save()

    return Response({"detail": "تم تحديث كلمة المرور بنجاح."})


@api_view(["POST"])
@permission_classes([])
@csrf_protect
def auth_refresh_view(request: Request) -> Response:
    """Silently renew the access token from the httpOnly refresh cookie."""
    from django.contrib.auth import get_user_model
    from rest_framework_simplejwt.exceptions import TokenError
    from rest_framework_simplejwt.tokens import RefreshToken

    from apps.core.session import (
        MUST_CHANGE_PASSWORD_KEY,
        REFRESH_COOKIE_NAME,
        TOKEN_CURRENT,
        TOKEN_REPLAYED,
        refresh_token_state,
        rotate_session,
        set_refresh_cookie,
        touch_session,
    )

    raw_token = request.COOKIES.get(REFRESH_COOKIE_NAME)
    if not raw_token:
        return Response(
            {"detail": SESSION_EXPIRED_DETAIL}, status=status.HTTP_401_UNAUTHORIZED
        )
    try:
        refresh = RefreshToken(raw_token)
    except TokenError:
        return Response(
            {"detail": SESSION_EXPIRED_DETAIL}, status=status.HTTP_401_UNAUTHORIZED
        )
    state = refresh_token_state(request.session, refresh)
    if state == TOKEN_REPLAYED:
        return Response(
            {"detail": SESSION_EXPIRED_DETAIL}, status=status.HTTP_401_UNAUTHORIZED
        )
    user = (
        get_user_model().objects.filter(pk=refresh["user_id"], is_active=True).first()
    )
    if user is None:
        return Response(
            {"detail": SESSION_EXPIRED_DETAIL}, status=status.HTTP_401_UNAUTHORIZED
        )

    must_change = request.session.get(MUST_CHANGE_PASSWORD_KEY)
    backfilled_flag = not isinstance(must_change, bool)
    if backfilled_flag:
        must_change = bool(user.check_password("admin123"))
        request.session[MUST_CHANGE_PASSWORD_KEY] = must_change

    issued = RefreshToken.for_user(user)
    issued[SESSION_CLAIM] = request.session.session_key
    response = Response(
        {
            "access": str(issued.access_token),
            "user": _auth_user_payload(user, must_change_password=must_change),
        }
    )
    if state == TOKEN_CURRENT:
        rotate_session(request.session, refresh_token=issued)
        set_refresh_cookie(response, issued)
    else:
        # Another tab already rotated the shared cookie; keep that one and only
        # hand this tab a fresh access token.
        touch_session(request.session)
        if backfilled_flag:
            request.session.save()
    return response


@api_view(["POST"])
@permission_classes([])
@csrf_protect
def auth_logout_view(request: Request) -> Response:
    """Drop the server-side session state and clear the refresh cookie."""
    from apps.core.session import clear_refresh_cookie

    request.session.flush()
    response = Response({"detail": "تم تسجيل الخروج."})
    clear_refresh_cookie(response)
    return response


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def auth_me_view(request: Request) -> Response:
    """Return current authenticated user role and assigned subsidiary IDs."""
    from apps.core.permissions import get_effort_partner_subsidiary_ids

    user = request.user
    app_user = getattr(user, "app_user", None)
    role = (
        app_user.role
        if app_user is not None
        else ("admin" if is_admin_user(user) else "effort_partner")
    )
    return Response(
        {
            "id": user.pk,
            "username": user.username,
            "role": role,
            "is_admin": is_admin_user(user),
            "subsidiary_ids": sorted(get_effort_partner_subsidiary_ids(user)),
        }
    )


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def fiscal_years_view(request: Request) -> Response:
    """List fiscal years or create a fiscal year (admin only)."""
    from apps.core.services import create_fiscal_year

    if request.method == "GET":
        fys = FiscalYear.objects.all().order_by("-start_date")
        return Response(
            [
                {
                    "id": fy.pk,
                    "label": fy.label,
                    "start_date": fy.start_date.isoformat(),
                    "end_date": fy.end_date.isoformat(),
                    "days_count": fy.days_count,
                }
                for fy in fys
            ]
        )

    if not is_admin_user(request.user):
        return Response(
            {"detail": "إنشاء السنوات التجارية محصور بمستخدم admin فقط."},
            status=status.HTTP_403_FORBIDDEN,
        )

    try:
        year = int(request.data["year"])
        if FiscalYear.objects.filter(label=str(year)).exists():
            return Response(
                {"detail": f"السنة التجارية '{year}' موجودة مسبقاً."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        fy = create_fiscal_year(
            year=year,
            created_by=request.user,
        )
        return Response(
            {"id": fy.pk, "label": fy.label, "days_count": fy.days_count},
            status=status.HTTP_201_CREATED,
        )
    except (CoreDomainError, KeyError, ValueError) as exc:
        return _domain_error_response(exc)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def capital_overview_view(request: Request) -> Response:
    """Return pool balance, allocated/unallocated balances, investor unallocated list, and movements."""
    from django.db.models import Sum
    from apps.capital.models import AllocationMovement, CapitalMovement, CapitalOperation
    from calc.rounding import round_money
    from calc.time_weight import compute_movement_days_and_weight

    fy_label = (request.query_params.get("fiscal_year") or "").strip()
    target_fy = FiscalYear.objects.filter(label=fy_label).first() if fy_label else None
    if target_fy is None and not fy_label:
        target_fy = FiscalYear.objects.order_by("-start_date").first()

    if target_fy is not None:
        year_start: date | None = target_fy.start_date
        year_end: date | None = target_fy.end_date
    elif fy_label.isdigit() and len(fy_label) == 4:
        yr = int(fy_label)
        year_start = date(yr, 1, 1)
        year_end = date(yr, 12, 31)
    else:
        # D1: never silently fall back to 2026 when no fiscal year exists.
        year_start = None
        year_end = None

    subs = list(Company.objects.filter(type=Company.CompanyType.SUBSIDIARY).order_by("id"))
    movements = list(
        CapitalMovement.objects.select_related(
            "operation", "participation__person"
        ).order_by("-effective_on", "-id")[:100]
    )
    movement_op_ids = {m.operation_id for m in movements}
    ops_with_alloc: set[int] = (
        set(
            AllocationMovement.objects.filter(operation_id__in=movement_op_ids)
            .values_list("operation_id", flat=True)
            .distinct()
        )
        if movement_op_ids
        else set()
    )

    movement_rows = []
    for m in movements:
        has_alloc = m.operation_id in ops_with_alloc
        if m.operation.kind in {
            CapitalOperation.Kind.INITIAL,
            CapitalOperation.Kind.ADDITION,
        } and not has_alloc:
            # Deposit directly into parent pool without immediate allocation: 0 weight until allocated
            days_active = 0
            weight_pct = Decimal("0.00")
            kind_disp = f"{m.operation.get_kind_display()} (إيداع في صندوق الشركة الأم)"
        elif m.operation.kind == CapitalOperation.Kind.WITHDRAWAL and not has_alloc:
            days_active = 0
            weight_pct = Decimal("0.00")
            kind_disp = "سحب رأس مال (من الرصيد غير المخصص في الأم)"
        elif year_start is None or year_end is None:
            days_active = 0
            weight_pct = Decimal("0.00")
            kind_disp = m.operation.get_kind_display()
        else:
            days_active, weight_pct = compute_movement_days_and_weight(
                effective_on=m.effective_on,
                year_start=year_start,
                year_end=year_end,
            )
            kind_disp = m.operation.get_kind_display()

        movement_rows.append(
            {
                "id": m.pk,
                "operation_id": m.operation_id,
                "kind": m.operation.kind,
                "kind_display": kind_disp,
                "participant_id": m.participation_id,
                "participant_name": m.participation.person.full_name,
                "subsidiary_name": "صندوق الشركة الأم",
                "amount": str(m.amount),
                "effective_on": m.effective_on.isoformat(),
                "entered_at": m.operation.entered_at.isoformat(),
                "decision_ref": m.operation.decision_ref,
                "days_active": days_active,
                "weight_percent": str(weight_pct),
            }
        )

    alloc_movements = list(
        AllocationMovement.objects.select_related(
            "operation", "subsidiary", "participation__person"
        ).order_by("-effective_on", "-id")[:150]
    )
    loss_op_ids = {
        am.operation_id
        for am in alloc_movements
        if am.operation.kind == CapitalOperation.Kind.LOSS_REDUCTION
    }
    loss_sub_by_op: dict[int, int] = {}
    if loss_op_ids:
        for oa in (
            AllocationMovement.objects.filter(operation_id__in=loss_op_ids)
            .values("operation_id", "subsidiary_id")
            .annotate(s=Sum("amount"))
        ):
            if round_money(oa["s"] or Decimal("0.00")) < Decimal("0.00"):
                loss_sub_by_op[int(oa["operation_id"])] = int(oa["subsidiary_id"])

    allocation_rows = []
    for am in alloc_movements:
        if year_start is None or year_end is None:
            a_days, a_weight = 0, Decimal("0.00")
        else:
            a_days, a_weight = compute_movement_days_and_weight(
                effective_on=am.effective_on,
                year_start=year_start,
                year_end=year_end,
            )
        op_kind = am.operation.kind
        if op_kind == CapitalOperation.Kind.LOSS_REDUCTION:
            losing_sid = loss_sub_by_op.get(am.operation_id)
            if losing_sid is not None and am.subsidiary_id != losing_sid:
                a_kind_disp = (
                    f"مقاصة داخلية لتسوية خسارة الفرعية — "
                    f"{'تعويض في' if am.amount > Decimal('0.00') else 'خصم مقاصة من'} ({am.subsidiary.name})"
                )
            else:
                a_kind_disp = f"تخفيض رأس مال بسبب خسارة ({am.subsidiary.name})"
        elif op_kind == CapitalOperation.Kind.ALLOCATION:
            a_kind_disp = f"تخصيص رأس مال للفرعية ({am.subsidiary.name})"
        elif op_kind in {CapitalOperation.Kind.ADDITION, CapitalOperation.Kind.INITIAL}:
            a_kind_disp = f"تخصيص فوري عند الإيداع ({am.subsidiary.name})"
        elif op_kind == CapitalOperation.Kind.WITHDRAWAL:
            a_kind_disp = f"تخفيض تخصيص بسبب سحب ({am.subsidiary.name})"
        elif op_kind == CapitalOperation.Kind.REALLOCATION:
            a_kind_disp = (
                f"إعادة تخصيص ({'إلى' if am.amount > Decimal('0.00') else 'من'} {am.subsidiary.name})"
            )
        elif op_kind == CapitalOperation.Kind.PROFIT_REINVEST:
            a_kind_disp = f"تخصيص أرباح معاد ضخها ({am.subsidiary.name})"
        else:
            a_kind_disp = f"{am.operation.get_kind_display()} ({am.subsidiary.name})"

        allocation_rows.append(
            {
                "id": am.pk,
                "operation_id": am.operation_id,
                "kind": op_kind,
                "kind_display": a_kind_disp,
                "participant_id": am.participation_id,
                "participant_name": (
                    am.participation.person.full_name
                    if am.participation is not None
                    else "تخصيص مجمّع"
                ),
                "subsidiary_id": am.subsidiary_id,
                "subsidiary_name": am.subsidiary.name,
                "source_capital_movement_id": am.source_capital_movement_id,
                "amount": str(am.amount),
                "effective_on": am.effective_on.isoformat(),
                "entered_at": am.operation.entered_at.isoformat(),
                "decision_ref": am.operation.decision_ref,
                "days_active": a_days,
                "weight_percent": str(a_weight),
            }
        )

    zero = Decimal("0.00")
    cap_by_part: dict[int, Decimal] = {
        int(row["participation_id"]): round_money(row["s"] or zero)
        for row in CapitalMovement.objects.values("participation_id").annotate(s=Sum("amount"))
    }
    pool_balance = round_money(sum(cap_by_part.values(), zero))

    alloc_by_part_sub: dict[tuple[int, int], Decimal] = {}
    alloc_by_part: dict[int, Decimal] = {}
    alloc_by_sub: dict[int, Decimal] = {}
    allocated_balance = zero
    for row in (
        AllocationMovement.objects.values("participation_id", "subsidiary_id")
        .annotate(s=Sum("amount"))
    ):
        amt = round_money(row["s"] or zero)
        sid = int(row["subsidiary_id"])
        pid = row["participation_id"]
        allocated_balance = round_money(allocated_balance + amt)
        alloc_by_sub[sid] = round_money(alloc_by_sub.get(sid, zero) + amt)
        if pid is not None:
            pid_int = int(pid)
            alloc_by_part[pid_int] = round_money(alloc_by_part.get(pid_int, zero) + amt)
            alloc_by_part_sub[(pid_int, sid)] = amt

    unallocated_balance = round_money(pool_balance - allocated_balance)

    money_parts = list(
        Participation.objects.select_related("person")
        .exclude(kind=Participation.Kind.EFFORT_ONLY)
        .order_by("id")
    )
    earliest_dep_by_part: dict[int, date] = {}
    latest_dep_by_part: dict[int, tuple[date, int]] = {}
    if money_parts:
        money_part_ids = [p.pk for p in money_parts]
        for row in (
            CapitalMovement.objects.filter(
                participation_id__in=money_part_ids,
                amount__gt=zero,
            )
            .values("participation_id", "effective_on", "id")
            .order_by("participation_id", "-effective_on", "-id")
        ):
            pid_int = int(row["participation_id"])
            eff = row["effective_on"]
            if pid_int not in latest_dep_by_part:
                latest_dep_by_part[pid_int] = (eff, int(row["id"]))
            earliest_dep_by_part[pid_int] = eff

    investor_balances = []
    for p in money_parts:
        tot_c = cap_by_part.get(p.pk, zero)
        alloc_c = alloc_by_part.get(p.pk, zero)
        unalloc_c = round_money(tot_c - alloc_c)
        earliest_dep = earliest_dep_by_part.get(p.pk)
        latest_dep = latest_dep_by_part.get(p.pk)
        sub_breakdown = [
            {
                "subsidiary_id": sub.pk,
                "subsidiary_name": sub.name,
                "allocated": str(alloc_by_part_sub.get((p.pk, sub.pk), zero)),
            }
            for sub in subs
        ]
        investor_balances.append(
            {
                "participation_id": p.pk,
                "participant_name": p.person.full_name,
                "total_capital": str(tot_c),
                "allocated_capital": str(alloc_c),
                "unallocated_capital": str(unalloc_c),
                "min_deposit_date": earliest_dep.isoformat() if earliest_dep else None,
                "latest_deposit_date": latest_dep[0].isoformat() if latest_dep else None,
                "latest_capital_movement_id": latest_dep[1] if latest_dep else None,
                "subsidiary_balances": sub_breakdown,
            }
        )

    return Response(
        {
            "pool_balance": str(pool_balance),
            "allocated_balance": str(allocated_balance),
            "unallocated_balance": str(unallocated_balance),
            "subsidiary_allocations": [
                {
                    "subsidiary_id": sub.pk,
                    "subsidiary_name": sub.name,
                    "allocated": str(alloc_by_sub.get(sub.pk, zero)),
                }
                for sub in subs
            ],
            "investor_balances": investor_balances,
            "movements": movement_rows,
            "allocation_movements": allocation_rows,
        }
    )


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def distributions_list_view(request: Request) -> Response:
    """List distributions and their partner share lines."""
    dists = (
        Distribution.objects.select_related(
            "company_result__budget__subsidiary",
            "company_result__budget__fiscal_year",
        )
        .prefetch_related("lines__participation__person")
        .order_by("-id")
    )
    fy_param = str(request.query_params.get("fiscal_year", "")).strip()
    comp_param = str(request.query_params.get("company_id", "")).strip()
    if fy_param:
        dists = dists.filter(company_result__budget__fiscal_year__label=fy_param)
    if comp_param.isdigit():
        dists = dists.filter(company_result__budget__subsidiary_id=int(comp_param))
    return Response(
        [
            {
                "id": d.pk,
                "budget_id": d.company_result.budget_id,
                "subsidiary_name": d.company_result.budget.subsidiary.name,
                "fiscal_year": d.company_result.budget.fiscal_year.label,
                "result_before_grants": str(d.company_result.result_before_grants),
                "grants_total": str(d.company_result.grants_total),
                "net_result": str(d.company_result.net_result),
                "status": d.status,
                "lines": [
                    {
                        "id": line.pk,
                        "participation_id": line.participation_id,
                        "participant_name": line.participation.person.full_name,
                        "component": line.component,
                        "share_amount": str(line.share_amount),
                    }
                    for line in d.lines.all()
                ],
            }
            for d in dists
        ]
    )


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def entitlements_list_view(request: Request) -> Response:
    """List entitlements with paid, reinvested, remaining balances, and withdraw deadline."""
    from django.db.models import Prefetch

    from apps.distributions.models import EntitlementChoice
    from apps.distributions.services import (
        compute_entitlement_buckets,
        compute_withdraw_deadline_for_entitlement,
        get_entitlement_subsidiary_q,
        prefetch_withdraw_deadline_rules,
    )
    from calc.rounding import round_money

    zero = Decimal("0.00")
    ent_qs = (
        Entitlement.objects.select_related(
            "participation__person",
            "fiscal_year",
            "distribution_line__distribution__company_result__budget__subsidiary",
        )
        .prefetch_related(
            Prefetch(
                "payments",
                queryset=Payment.objects.order_by("-paid_on", "-id"),
            )
        )
        .order_by("-id")
    )
    fy_param = str(request.query_params.get("fiscal_year", "")).strip()
    comp_param = str(request.query_params.get("company_id", "")).strip()
    if fy_param:
        ent_qs = ent_qs.filter(fiscal_year__label=fy_param)
    if comp_param.isdigit():
        ent_qs = ent_qs.filter(get_entitlement_subsidiary_q(int(comp_param)))
    ents = list(ent_qs)

    reinv_by_ent: dict[int, Decimal] = {}
    paid_by_ent: dict[int, Decimal] = {}
    prefetched_rules = None
    payments_by_ent: dict[int, list[Payment]] = {}
    reversed_payment_ids: set[int] = set()
    buckets = {}
    row_rem: dict[int, Decimal] = {}
    row_debt: dict[int, Decimal] = {}
    sub_map: dict[int, tuple[int | None, str, bool]] = {}

    if ents:
        ent_ids = [e.pk for e in ents]
        reinv_by_ent = {
            int(row["entitlement_id"]): round_money(row["s"] or zero)
            for row in EntitlementChoice.objects.filter(entitlement_id__in=ent_ids)
            .values("entitlement_id")
            .annotate(s=Sum("reinvest_amount"))
        }
        prefetched_rules = prefetch_withdraw_deadline_rules()
        for e in ents:
            ent_payments = list(e.payments.all())
            payments_by_ent[e.pk] = ent_payments
            paid_by_ent[e.pk] = round_money(sum((p.amount for p in ent_payments), zero))
            for p in ent_payments:
                if p.reverses_id is not None:
                    reversed_payment_ids.add(p.reverses_id)
        buckets, row_rem, row_debt, sub_map = compute_entitlement_buckets(
            ents,
            paid_by_ent=paid_by_ent,
            reinv_by_ent=reinv_by_ent,
        )

    rows = []
    for e in ents:
        ent_payments = payments_by_ent.get(e.pk, [])
        paid = paid_by_ent.get(e.pk, zero)
        reinvested = reinv_by_ent.get(e.pk, zero)
        remaining = row_rem.get(e.pk, zero)
        partner_debt = row_debt.get(e.pk, zero)
        sub_id, sub_name, sub_is_active = sub_map.get(e.pk, (None, "", True))
        bkey = (e.participation_id, sub_id, e.fiscal_year_id)
        bucket = buckets.get(bkey)
        deadline = compute_withdraw_deadline_for_entitlement(
            e,
            prefetched_rules=prefetched_rules,
        )
        rows.append(
            {
                "id": e.pk,
                "participation_id": e.participation_id,
                "participant_name": e.participation.person.full_name,
                "fiscal_year": e.fiscal_year.label,
                "kind": e.kind,
                "kind_display": e.get_kind_display(),
                "distribution_id": (
                    e.distribution_line.distribution_id
                    if e.distribution_line_id is not None
                    else None
                ),
                "component": (
                    e.distribution_line.component
                    if e.distribution_line_id is not None
                    else ""
                ),
                "subsidiary_id": sub_id,
                "subsidiary_name": sub_name,
                "subsidiary_is_active": sub_is_active,
                "amount": str(e.amount),
                "paid": str(paid),
                "reinvested": str(reinvested),
                "remaining": str(remaining),
                "partner_debt": str(partner_debt),
                "bucket_net_entitled": str(bucket.net_entitled) if bucket is not None else str(e.amount),
                "bucket_payable_remaining": str(bucket.payable_remaining) if bucket is not None else str(remaining),
                "bucket_partner_debt": str(bucket.partner_debt) if bucket is not None else str(partner_debt),
                "deadline": deadline.isoformat(),
                "payments": [
                    {
                        "id": p.pk,
                        "amount": str(p.amount),
                        "paid_on": p.paid_on.isoformat(),
                        "method": p.method,
                        "note": p.note,
                        "reverses_id": p.reverses_id,
                        "is_reversed": p.reverses_id is not None
                        or p.pk in reversed_payment_ids,
                    }
                    for p in ent_payments
                ],
            }
        )
    return Response(rows)


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated, IsAdminRole])
def users_view(request: Request) -> Response:
    """List AppUsers or create an effort_partner account linked to a Person (admin only)."""
    if request.method == "GET":
        users = AppUser.objects.select_related("user", "person").order_by("id")
        return Response(
            [
                {
                    "id": au.pk,
                    "username": au.user.username,
                    "role": au.role,
                    "person_id": au.person_id,
                    "person_name": au.person.full_name if au.person else None,
                    "is_active": au.user.is_active,
                }
                for au in users
            ]
        )

    try:
        from django.contrib.auth import get_user_model
        from django.contrib.auth.password_validation import validate_password
        from django.core.exceptions import ValidationError as DjangoValidationError

        User = get_user_model()
        username = str(request.data.get("username", "")).strip()
        password = str(request.data.get("password", ""))
        if not username or not password:
            raise ValueError("اسم المستخدم وكلمة المرور مطلوبان.")
        if User.objects.filter(username=username).exists():
            raise ValueError(f"اسم المستخدم '{username}' مستخدم مسبقاً.")
        try:
            validate_password(password, user=User(username=username))
        except DjangoValidationError as exc:
            return Response(
                {"detail": " ".join(exc.messages)},
                status=status.HTTP_400_BAD_REQUEST,
            )
        person_id = request.data.get("person_id")
        person = get_object_or_404(Person, pk=int(person_id)) if person_id else None
        if person is None:
            raise ValueError("يجب ربط حساب شريك الجهد بشخص مسجل.")
        au = create_app_user(
            username=username,
            password=password,
            role=AppUser.Role.EFFORT_PARTNER,
            person=person,
            actor=request.user,
        )
        return Response(
            {
                "id": au.pk,
                "username": au.user.username,
                "role": au.role,
                "person_id": au.person_id,
            },
            status=status.HTTP_201_CREATED,
        )
    except (CoreDomainError, KeyError, ValueError) as exc:
        return _domain_error_response(exc)


@api_view(["PATCH"])
@permission_classes([IsAuthenticated, IsAdminRole])
def user_detail_view(request: Request, user_id: int) -> Response:
    """Activate/deactivate or reset password for an effort_partner account (admin only)."""
    from django.contrib.auth.password_validation import validate_password
    from django.core.exceptions import ValidationError as DjangoValidationError

    au = get_object_or_404(AppUser.objects.select_related("user", "person"), pk=user_id)
    if au.role == AppUser.Role.ADMIN or au.user_id == request.user.pk:
        return Response(
            {"detail": "لا يمكن تعطيل أو تعديل حساب مدير النظام من هذه الشاشة."},
            status=status.HTTP_400_BAD_REQUEST,
        )

    reason = str(request.data.get("reason", "")).strip()
    has_is_active = "is_active" in request.data
    new_password = request.data.get("new_password")

    if not has_is_active and not new_password:
        return Response(
            {"detail": "حدد الإجراء المطلوب (تفعيل/تعطيل أو تعيين كلمة مرور جديدة)."},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if not reason:
        return Response(
            {"detail": "سبب التعديل إلزامي للتوثيق في سجل التدقيق."},
            status=status.HTTP_400_BAD_REQUEST,
        )

    old_state: dict[str, Any] = {"is_active": au.user.is_active}
    new_state: dict[str, Any] = {"is_active": au.user.is_active}
    update_fields: list[str] = []

    if has_is_active:
        target_active = bool(request.data["is_active"])
        au.user.is_active = target_active
        new_state["is_active"] = target_active
        update_fields.append("is_active")

    if new_password is not None and str(new_password) != "":
        pwd_str = str(new_password)
        try:
            validate_password(pwd_str, user=au.user)
        except DjangoValidationError as exc:
            return Response(
                {"detail": " ".join(exc.messages)},
                status=status.HTTP_400_BAD_REQUEST,
            )
        au.user.set_password(pwd_str)
        new_state["password_reset"] = True
        update_fields.append("password")

    with transaction.atomic():
        if update_fields:
            au.user.save(update_fields=update_fields)
        audit(
            actor=request.user,
            action="update_app_user",
            obj=au,
            old=old_state,
            new=new_state,
            reason=reason,
        )

    return Response(
        {
            "id": au.pk,
            "username": au.user.username,
            "role": au.role,
            "person_id": au.person_id,
            "person_name": au.person.full_name if au.person else None,
            "is_active": au.user.is_active,
        }
    )


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def dashboard_view(request: Request) -> Response:
    """Return read-only dashboard summary (S02)."""
    from apps.reports.services import get_dashboard_summary

    fy_label = request.query_params.get("fiscal_year") or None
    comp_raw = request.query_params.get("company_id")
    comp_id = int(comp_raw) if comp_raw and comp_raw.isdigit() else None
    return Response(get_dashboard_summary(fiscal_year_label=fy_label, company_id=comp_id))


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def reports_view(request: Request, report_type: str) -> Response:
    """Return report data or export as Excel (.xlsx) / PDF (.pdf) (S14 & spec.md §15)."""
    from django.http import HttpResponse

    from apps.reports.services import (
        export_report_to_excel,
        export_report_to_pdf,
        generate_report_data,
    )

    def _opt_int(param: str) -> int | None:
        val = request.query_params.get(param)
        return int(val) if val and val.isdigit() else None

    data = generate_report_data(
        report_type=report_type,
        company_id=_opt_int("company_id"),
        participation_id=_opt_int("participation_id"),
        month=_opt_int("month"),
        fiscal_year_id=_opt_int("fiscal_year_id"),
        movement_kind=request.query_params.get("movement_kind") or None,
        approval_status=request.query_params.get("approval_status") or None,
    )

    export_fmt = request.query_params.get("export")
    if export_fmt == "excel":
        xlsx_bytes = export_report_to_excel(data)
        resp = HttpResponse(
            xlsx_bytes,
            content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
        resp["Content-Disposition"] = f'attachment; filename="{report_type}.xlsx"'
        return resp  # type: ignore[return-value]

    if export_fmt == "pdf":
        pdf_bytes = export_report_to_pdf(data)
        resp = HttpResponse(pdf_bytes, content_type="application/pdf")
        resp["Content-Disposition"] = f'attachment; filename="{report_type}.pdf"'
        return resp  # type: ignore[return-value]

    return Response(data)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def partner_statement_view(request: Request) -> Response:
    """Return simplified, exact Decimal partner account statement for a fiscal year."""
    from apps.reports.services import get_partner_statement_data

    raw_part_id = (request.query_params.get("participation_id") or "").strip()
    if not raw_part_id or not raw_part_id.isdigit():
        return Response(
            {"detail": "يرجى تحديد معرّف الشريك المطلوب استخراج كشف حسابه."},
            status=status.HTTP_400_BAD_REQUEST,
        )

    part_id = int(raw_part_id)
    get_object_or_404(Participation, pk=part_id)

    raw_fy_id = (request.query_params.get("fiscal_year_id") or "").strip()
    fy_id = int(raw_fy_id) if raw_fy_id.isdigit() else None
    fy_label = (request.query_params.get("fiscal_year") or "").strip() or None

    data = get_partner_statement_data(
        participation_id=part_id,
        fiscal_year_id=fy_id,
        fiscal_year_label=fy_label,
    )
    return Response(data)


@api_view(["GET"])
@permission_classes([IsAuthenticated, IsAdminRole])
def company_archive_check_view(request: Request, company_id: int) -> Response:
    """Return archive readiness blockers and assets summary for a company (admin only)."""
    from apps.companies.services import get_company_archive_readiness

    sub = get_object_or_404(Company, pk=company_id)
    return Response(get_company_archive_readiness(company=sub))


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsAdminRole])
def company_archive_view(request: Request, company_id: int) -> Response:
    """Archive/deactivate a company instead of deleting it (admin only)."""
    from apps.companies.exceptions import CompanyArchiveBlockedError
    from apps.companies.services import archive_company

    sub = get_object_or_404(Company, pk=company_id)
    try:
        comp = archive_company(
            company=sub,
            actor=request.user,
            reason=str(request.data.get("reason", "")),
            decision_ref=str(request.data.get("decision_ref", "")),
            acknowledge_assets=bool(request.data.get("acknowledge_assets", False)),
        )
        return Response({"id": comp.pk, "is_active": comp.is_active})
    except CompanyArchiveBlockedError as exc:
        return Response(
            {
                "detail": str(exc),
                "blockers": exc.blockers,
                "assets": exc.assets,
            },
            status=status.HTTP_400_BAD_REQUEST,
        )
    except (CoreDomainError, KeyError, ValueError) as exc:
        return _domain_error_response(exc)


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsAdminRole])
def company_unarchive_view(request: Request, company_id: int) -> Response:
    """Restore an archived company to active status (admin only, mandatory reason)."""
    from apps.companies.services import unarchive_company

    sub = get_object_or_404(Company, pk=company_id)
    try:
        comp = unarchive_company(
            company=sub,
            actor=request.user,
            reason=str(request.data.get("reason", "")),
            decision_ref=str(request.data.get("decision_ref", "")),
        )
        return Response({"id": comp.pk, "is_active": comp.is_active})
    except (CoreDomainError, KeyError, ValueError) as exc:
        return _domain_error_response(exc)


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsAdminRole])
def asset_approve_view(request: Request, asset_id: int) -> Response:
    """Approve an entered asset (admin only)."""
    asset = get_object_or_404(Asset, pk=asset_id)
    try:
        approve_asset(
            asset=asset,
            approved_by=request.user,
            decision_ref=str(request.data.get("decision_ref", "")),
        )
        return Response({"id": asset.pk, "is_approved": True})
    except (CoreDomainError, KeyError, ValueError) as exc:
        return _domain_error_response(exc)


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsAdminRole])
def loan_approve_view(request: Request, loan_id: int) -> Response:
    """Approve a draft intercompany loan (admin only)."""
    loan = get_object_or_404(IntercompanyLoan, pk=loan_id)
    try:
        approve_loan(
            loan=loan,
            approved_by=request.user,
            decision_ref=str(request.data.get("decision_ref", "")),
        )
        return Response({"id": loan.pk, "status": loan.status})
    except (CoreDomainError, KeyError, ValueError) as exc:
        return _domain_error_response(exc)


@api_view(["GET"])
@permission_classes([IsAuthenticated, IsAdminRole])
def system_reset_preview_view(request: Request) -> Response:
    """Preview counts of records affected by a system reset (admin only)."""
    mode = str(request.query_params.get("mode", RESET_MODE_OPERATIONAL)).strip()
    try:
        return Response(get_reset_preview(mode))
    except CoreDomainError as exc:
        return _domain_error_response(exc)


@api_view(["GET"])
@permission_classes([IsAuthenticated, IsAdminRole])
def system_backup_export_view(request: Request) -> Response:
    """Download a JSON snapshot of all system domain data before reset (admin only)."""
    try:
        payload = export_system_backup_payload(request.user)
        return Response(payload)
    except CoreDomainError as exc:
        return _domain_error_response(exc)


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsAdminRole])
def system_reset_execute_view(request: Request) -> Response:
    """Execute system data reset in operational or factory mode (admin only)."""
    mode = str(request.data.get("mode", "")).strip()
    password = str(request.data.get("password", ""))
    confirmation_text = str(request.data.get("confirmation_text", ""))
    reason = str(request.data.get("reason", ""))
    session_key = getattr(getattr(request, "session", None), "session_key", None)
    try:
        result = execute_system_reset(
            mode=mode,
            actor=request.user,
            password=password,
            confirmation_text=confirmation_text,
            reason=reason,
            current_session_key=session_key,
        )
        return Response(result, status=status.HTTP_200_OK)
    except CoreDomainError as exc:
        return _domain_error_response(exc)


_ = reverse_payment
