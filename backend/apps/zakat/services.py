"""Services for zakat calculation, advances, settlement entitlements, and carryover."""

from datetime import date, timedelta
from decimal import Decimal, InvalidOperation
from typing import Any

from django.db import transaction
from django.db.models import Max, Sum
from django.utils import timezone

from apps.budgets.models import Budget, BudgetLine
from apps.budgets.services import refresh_derived_budget_lines
from apps.capital.services import get_participant_allocated_balance
from apps.companies.models import Company, Participation
from apps.core.exceptions import RuleNotFoundError
from apps.core.models import FiscalYear, RuleSet
from apps.core.services import audit, create_fiscal_year, get_rule
from apps.distributions.models import Distribution, DistributionLine, Entitlement
from apps.distributions.services import get_entitlement_remaining_balance
from calc.rounding import distribute_rounded, round_money
from calc.zakat import PartnerZakatInput, compute_group_zakat

from .exceptions import ZakatApprovalError, ZakatValidationError
from .models import (
    ZakatAdvance,
    ZakatAdvanceAllocation,
    ZakatCalculation,
    ZakatCarryover,
    ZakatComponent,
)

ZERO = Decimal("0.00")
INVESTMENT_CODES = (
    "inv_shop_fitout",
    "inv_transport_equip",
    "inv_machinery_equip",
    "inv_social_equip",
)


@transaction.atomic
def record_zakat_advance(
    *,
    fiscal_year: FiscalYear,
    payer_subsidiary: Company,
    amount: Decimal,
    paid_on: date,
    actor: Any = None,
    decision_ref: str = "",
) -> ZakatAdvance:
    """Record a zakat advance paid mid-year by a subsidiary company."""
    if payer_subsidiary.type != Company.CompanyType.SUBSIDIARY:
        raise ZakatValidationError("تسبيق الزكاة يُدفع من شركة فرعية فقط.")
    fresh_sub = Company.objects.get(pk=payer_subsidiary.pk)
    if not fresh_sub.is_active:
        raise ZakatValidationError(
            f"الشركة '{fresh_sub.name}' مؤرشفة ولا يمكن تسجيل تسبيق زكاة لها؛ يرجى إلغاء الأرشفة أولاً."
        )

    amt_dec = round_money(Decimal(str(amount)))
    if amt_dec <= ZERO:
        raise ZakatValidationError("مبلغ تسبيق الزكاة يجب أن يكون أكبر من الصفر.")

    advance = ZakatAdvance.objects.create(
        fiscal_year=fiscal_year,
        payer_subsidiary=payer_subsidiary,
        amount=amt_dec,
        paid_on=paid_on,
        created_by=actor,
        updated_by=actor,
    )

    # Reflect in draft/submitted budget of payer_subsidiary for this fiscal_year under 'adv_zakat'
    active_budget = Budget.objects.filter(
        subsidiary=payer_subsidiary,
        fiscal_year=fiscal_year,
        status__in=[Budget.Status.DRAFT, Budget.Status.SUBMITTED],
    ).first()
    if active_budget is not None:
        total_adv = (
            ZakatAdvance.objects.filter(
                fiscal_year=fiscal_year,
                payer_subsidiary=payer_subsidiary,
            ).aggregate(s=Sum("amount"))["s"]
            or ZERO
        )
        BudgetLine.objects.filter(budget=active_budget, item_id="adv_zakat").update(
            amount=round_money(total_adv)
        )
        refresh_derived_budget_lines(active_budget)

    audit(
        actor=actor,
        action="record_zakat_advance",
        obj=advance,
        old=None,
        new={
            "fiscal_year": fiscal_year.label,
            "payer_subsidiary_id": payer_subsidiary.pk,
            "amount": str(amt_dec),
            "paid_on": paid_on.isoformat(),
        },
        reason="تسجيل تسبيق زكاة",
        decision_ref=decision_ref,
        effective_on=paid_on,
    )
    return advance


def _gather_group_zakat_inputs(
    fiscal_year: FiscalYear,
) -> tuple[
    list[PartnerZakatInput],
    Decimal,
    Decimal,
    bool,
    dict[int, dict[str, Any]],
]:
    """Gather partner capitals, result shares, investments, and rent advances for `fiscal_year`."""
    active_subs = list(
        Company.objects.filter(
            type=Company.CompanyType.SUBSIDIARY,
            is_active=True,
            founded_on__lte=fiscal_year.end_date,
        ).order_by("id")
    )

    all_budgets_approved = True
    group_investments = ZERO
    group_rent_advances = ZERO
    budget_refs: list[int] = []

    if not active_subs:
        all_budgets_approved = False

    for sub in active_subs:
        approved_budget = (
            Budget.objects.filter(
                subsidiary=sub,
                fiscal_year=fiscal_year,
                status=Budget.Status.APPROVED,
            )
            .order_by("-version")
            .first()
        )
        if approved_budget is None:
            all_budgets_approved = False
            continue

        budget_refs.append(approved_budget.pk)
        inv_sum = (
            BudgetLine.objects.filter(
                budget=approved_budget,
                item_id__in=INVESTMENT_CODES,
            ).aggregate(s=Sum("amount"))["s"]
            or ZERO
        )
        rent_sum = (
            BudgetLine.objects.filter(
                budget=approved_budget,
                item_id="adv_rent",
            ).aggregate(s=Sum("amount"))["s"]
            or ZERO
        )
        group_investments = round_money(group_investments + inv_sum)
        group_rent_advances = round_money(group_rent_advances + rent_sum)

    participations = list(
        Participation.objects.select_related("person")
        .filter(started_on__lte=fiscal_year.end_date)
        .order_by("person_id", "id")
    )

    person_ids = sorted({p.person_id for p in participations})
    partner_inputs: list[PartnerZakatInput] = []
    source_meta: dict[int, dict[str, Any]] = {}

    for pid in person_ids:
        person_parts = [p for p in participations if p.person_id == pid]
        part_ids = [p.pk for p in person_parts]

        cap_end = sum(
            (get_participant_allocated_balance(p, as_of=fiscal_year.end_date) for p in person_parts),
            ZERO,
        )

        # Result share from active approved distributions for this fiscal year
        dist_lines = DistributionLine.objects.filter(
            participation_id__in=part_ids,
            distribution__status=Distribution.Status.APPROVED,
            distribution__company_result__budget__fiscal_year=fiscal_year,
            distribution__company_result__budget__status=Budget.Status.APPROVED,
        )
        res_share = round_money(dist_lines.aggregate(s=Sum("share_amount"))["s"] or ZERO)

        carried_in = round_money(
            ZakatCarryover.objects.filter(
                person_id=pid,
                to_year=fiscal_year,
            ).aggregate(s=Sum("amount"))["s"]
            or ZERO
        )

        partner_inputs.append(
            PartnerZakatInput(
                person_id=pid,
                capital_end_of_year=round_money(cap_end),
                result_share=res_share,
                carried_in=carried_in,
            )
        )
        source_meta[pid] = {
            "participation_ids": part_ids,
            "budget_ids": budget_refs,
            "as_of": fiscal_year.end_date.isoformat(),
        }

    return (
        partner_inputs,
        group_investments,
        group_rent_advances,
        all_budgets_approved,
        source_meta,
    )


def get_archived_companies_in_fiscal_year(*, fiscal_year: FiscalYear) -> list[str]:
    """Return names of subsidiary companies archived during `fiscal_year`."""
    return list(
        Company.objects.filter(
            type=Company.CompanyType.SUBSIDIARY,
            is_active=False,
            archived_at__date__gte=fiscal_year.start_date,
            archived_at__date__lte=fiscal_year.end_date,
        )
        .order_by("id")
        .values_list("name", flat=True)
    )


def _format_rate_percent(rate: Decimal) -> str:
    """Format a decimal rate (e.g. 0.026) as a clean percent string (e.g. '2.6%')."""
    pct = (Decimal(str(rate)) * Decimal("100")).normalize()
    pct_str = format(pct, "f")
    if "." in pct_str:
        pct_str = pct_str.rstrip("0").rstrip(".")
    return f"{pct_str}%"


def _resolve_nisab_for_year(
    fiscal_year: FiscalYear,
) -> tuple[Decimal | None, date | None, int | None, date]:
    """Resolve active Nisab for `fiscal_year` and compute safe `suggested_effective_from`."""
    latest_in_year = (
        RuleSet.objects.filter(
            key="nisab",
            effective_from__gte=fiscal_year.start_date,
            effective_from__lte=fiscal_year.end_date,
        )
        .order_by("-effective_from", "-version", "-id")
        .first()
    )
    suggested_effective_from = (
        latest_in_year.effective_from if latest_in_year is not None else fiscal_year.start_date
    )

    nisab_val: Decimal | None = None
    nisab_effective: date | None = None
    nisab_version: int | None = None
    try:
        nisab_rule = get_rule("nisab", fiscal_year.end_date)
        if nisab_rule.effective_from >= fiscal_year.start_date:
            raw_nisab = str(nisab_rule.value if nisab_rule.value is not None else "").strip()
            if raw_nisab:
                parsed_nisab = round_money(Decimal(raw_nisab))
                if parsed_nisab > ZERO:
                    nisab_val = parsed_nisab
                    nisab_effective = nisab_rule.effective_from
                    nisab_version = nisab_rule.version
    except (RuleNotFoundError, InvalidOperation, ValueError):
        nisab_val = None

    return nisab_val, nisab_effective, nisab_version, suggested_effective_from


def _check_draft_staleness(
    *,
    fiscal_year: FiscalYear,
    latest_list: list[ZakatCalculation],
    nisab_val: Decimal | None,
    zakat_rate: Decimal,
    all_budgets_approved: bool,
) -> tuple[bool, str]:
    """Return (is_stale, arabic_reason) if an unapproved draft no longer matches current inputs."""
    if not latest_list:
        return False, ""
    if nisab_val is None or not all_budgets_approved:
        return True, "تغيّرت المعطيات (النصاب أو الميزانيات) بعد آخر حساب؛ أعد حساب الزكاة قبل الاعتماد."

    for c in latest_list:
        if c.nisab != nisab_val or c.rate != zakat_rate:
            return True, "تغيّرت المعطيات (النصاب أو نسبة الزكاة) بعد آخر حساب؛ أعد حساب الزكاة قبل الاعتماد."

    actual_advances = round_money(
        ZakatAdvance.objects.filter(fiscal_year=fiscal_year).aggregate(s=Sum("amount"))["s"]
        or ZERO
    )
    allocated_advances = round_money(sum((c.advances_share for c in latest_list), ZERO))
    has_eligible = any(c.due > ZERO for c in latest_list)
    if has_eligible and actual_advances != allocated_advances:
        return True, "سُجّلت تسبيقات زكاة جديدة بعد آخر حساب؛ أعد حساب الزكاة قبل الاعتماد."

    return False, ""


def get_fiscal_year_zakat_readiness(*, fiscal_year: FiscalYear) -> dict[str, Any]:
    """Return per-year zakat readiness checklist, active rules, and simplified group summary."""
    zakat_rate_rule = get_rule("zakat_rate", fiscal_year.end_date)
    zakat_rate = Decimal(str(zakat_rate_rule.value))

    nisab_val, nisab_effective, nisab_version, suggested_effective_from = _resolve_nisab_for_year(
        fiscal_year
    )

    active_subs = list(
        Company.objects.filter(
            type=Company.CompanyType.SUBSIDIARY,
            is_active=True,
            founded_on__lte=fiscal_year.end_date,
        ).order_by("id")
    )

    subsidiaries_status: list[dict[str, Any]] = []
    missing_requirements: list[str] = []

    if nisab_val is None:
        missing_requirements.append(f"نصاب الزكاة لسنة {fiscal_year.label} غير مُدخل بعد.")

    # Single query for all non-superseded budgets of active subsidiaries (no N+1)
    budgets_by_sub: dict[int, list[Budget]] = {}
    if active_subs:
        for b in (
            Budget.objects.filter(
                subsidiary_id__in=[s.pk for s in active_subs],
                fiscal_year=fiscal_year,
            )
            .exclude(status=Budget.Status.SUPERSEDED)
            .order_by("subsidiary_id", "-version")
        ):
            budgets_by_sub.setdefault(b.subsidiary_id, []).append(b)

    approved_budgets_count = 0
    for sub in active_subs:
        sub_budgets = budgets_by_sub.get(sub.pk, [])
        approved_budget = next(
            (b for b in sub_budgets if b.status == Budget.Status.APPROVED), None
        )
        if approved_budget is not None:
            approved_budgets_count += 1
            subsidiaries_status.append(
                {
                    "id": sub.pk,
                    "name": sub.name,
                    "budget_id": approved_budget.pk,
                    "budget_status": Budget.Status.APPROVED,
                }
            )
            continue

        latest_budget = sub_budgets[0] if sub_budgets else None
        b_status = latest_budget.status if latest_budget is not None else "missing"
        subsidiaries_status.append(
            {
                "id": sub.pk,
                "name": sub.name,
                "budget_id": latest_budget.pk if latest_budget is not None else None,
                "budget_status": b_status,
            }
        )
        missing_requirements.append(f"ميزانية الشركة «{sub.name}» غير معتمدة بعد.")

    required_budgets_count = len(active_subs)
    if required_budgets_count == 0:
        all_budgets_approved = False
        missing_requirements.append("لا توجد شركات فرعية نشطة لهذه السنة.")
    else:
        all_budgets_approved = approved_budgets_count == required_budgets_count

    # Latest non-superseded calculation per person for this fiscal year
    latest_by_person: dict[int, ZakatCalculation] = {}
    for calc in (
        ZakatCalculation.objects.filter(fiscal_year=fiscal_year)
        .exclude(status=ZakatCalculation.Status.SUPERSEDED)
        .prefetch_related("components")
        .order_by("person_id", "version")
    ):
        latest_by_person[calc.person_id] = calc

    latest_list = list(latest_by_person.values())
    if not latest_list:
        latest_status = "not_calculated"
    elif any(c.status == ZakatCalculation.Status.DRAFT_INCOMPLETE for c in latest_list):
        latest_status = ZakatCalculation.Status.DRAFT_INCOMPLETE
    elif all(c.status == ZakatCalculation.Status.APPROVED for c in latest_list):
        latest_status = ZakatCalculation.Status.APPROVED
    else:
        latest_status = ZakatCalculation.Status.DRAFT

    is_stale = False
    if latest_status == ZakatCalculation.Status.DRAFT:
        is_stale, stale_reason = _check_draft_staleness(
            fiscal_year=fiscal_year,
            latest_list=latest_list,
            nisab_val=nisab_val,
            zakat_rate=zakat_rate,
            all_budgets_approved=all_budgets_approved,
        )
        if is_stale and stale_reason and stale_reason not in missing_requirements:
            missing_requirements.append(stale_reason)

    can_approve = (
        bool(latest_list)
        and latest_status == ZakatCalculation.Status.DRAFT
        and nisab_val is not None
        and all_budgets_approved
        and not is_stale
        and any(c.status == ZakatCalculation.Status.DRAFT for c in latest_list)
    )

    total_own_funds = ZERO
    total_positive_own_funds = ZERO
    group_investments = ZERO
    group_rent_advances = ZERO
    group_non_zakat_total = ZERO
    group_zakat_base = ZERO
    zakatable_ratio_pct = ZERO
    total_due = ZERO
    total_advances = ZERO
    total_remaining = ZERO
    total_carried_out = ZERO
    eligible_partners_count = 0

    if latest_list:
        total_own_funds = round_money(sum((c.own_funds for c in latest_list), ZERO))
        total_positive_own_funds = round_money(
            sum((max(ZERO, c.own_funds) for c in latest_list), ZERO)
        )
        first_components = {comp.kind: comp.amount for comp in latest_list[0].components.all()}
        group_investments = round_money(
            first_components.get(ZakatComponent.Kind.GROUP_INVESTMENTS, ZERO)
        )
        group_rent_advances = round_money(
            first_components.get(ZakatComponent.Kind.GROUP_RENT_ADVANCES, ZERO)
        )
        group_non_zakat_total = round_money(group_investments + group_rent_advances)
        if group_non_zakat_total == ZERO:
            group_non_zakat_total = round_money(
                sum((c.non_zakat_share for c in latest_list), ZERO)
            )
        group_zakat_base = max(ZERO, round_money(total_positive_own_funds - group_non_zakat_total))
        if total_positive_own_funds > ZERO:
            zakatable_ratio_pct = round_money(
                (group_zakat_base * Decimal("100")) / total_positive_own_funds
            )
        total_due = round_money(sum((c.due for c in latest_list), ZERO))
        total_advances = round_money(sum((c.advances_share for c in latest_list), ZERO))
        total_remaining = round_money(sum((c.remaining for c in latest_list), ZERO))
        total_carried_out = round_money(sum((c.carried_out for c in latest_list), ZERO))
        eligible_partners_count = sum(1 for c in latest_list if c.due > ZERO)

    return {
        "fiscal_year": {
            "id": fiscal_year.pk,
            "label": fiscal_year.label,
            "start_date": fiscal_year.start_date.isoformat(),
            "end_date": fiscal_year.end_date.isoformat(),
        },
        "nisab": {
            "is_set": nisab_val is not None,
            "value": str(nisab_val) if nisab_val is not None else None,
            "effective_from": nisab_effective.isoformat() if nisab_effective is not None else None,
            "version": nisab_version,
            "suggested_effective_from": suggested_effective_from.isoformat(),
        },
        "zakat_rate": {
            "value": str(zakat_rate),
            "percent": _format_rate_percent(zakat_rate),
            "version": zakat_rate_rule.version,
        },
        "subsidiaries": subsidiaries_status,
        "approved_budgets_count": approved_budgets_count,
        "required_budgets_count": required_budgets_count,
        "all_budgets_approved": all_budgets_approved,
        "latest_status": latest_status,
        "can_approve": can_approve,
        "missing_requirements": missing_requirements,
        "group_summary": {
            "total_own_funds": str(total_own_funds),
            "group_investments": str(group_investments),
            "group_rent_advances": str(group_rent_advances),
            "group_non_zakat_total": str(group_non_zakat_total),
            "group_zakat_base": str(group_zakat_base),
            "zakatable_ratio_pct": str(zakatable_ratio_pct),
            "total_due": str(total_due),
            "total_advances": str(total_advances),
            "total_remaining": str(total_remaining),
            "total_carried_out": str(total_carried_out),
            "eligible_partners_count": eligible_partners_count,
            "total_partners_count": len(latest_list),
        },
    }


@transaction.atomic
def compute_fiscal_year_zakat(
    *,
    fiscal_year: FiscalYear,
    kind: str = ZakatCalculation.Kind.ORIGINAL,
    actor: Any = None,
    decision_ref: str = "",
) -> list[ZakatCalculation]:
    """Compute or recompute zakat calculations for all partners in `fiscal_year`."""
    has_approved = ZakatCalculation.objects.filter(
        fiscal_year=fiscal_year,
        status=ZakatCalculation.Status.APPROVED,
    ).exists()
    has_correction_draft = ZakatCalculation.objects.filter(
        fiscal_year=fiscal_year,
        kind=ZakatCalculation.Kind.CORRECTION,
        status__in=[
            ZakatCalculation.Status.DRAFT,
            ZakatCalculation.Status.DRAFT_INCOMPLETE,
        ],
    ).exists()

    effective_kind = kind
    if has_approved and kind == ZakatCalculation.Kind.ORIGINAL:
        if has_correction_draft:
            effective_kind = ZakatCalculation.Kind.CORRECTION
        else:
            raise ZakatValidationError(
                "زكاة هذه السنة معتمدة بالفعل؛ التعديل يكون عبر نسخة تصحيحية فقط."
            )

    zakat_rate_rule = get_rule("zakat_rate", fiscal_year.end_date)
    zakat_rate = Decimal(str(zakat_rate_rule.value))
    rule_version = zakat_rate_rule.version

    nisab_val, _, nisab_version, _ = _resolve_nisab_for_year(fiscal_year)
    if nisab_val is not None and nisab_version is not None:
        rule_version = max(rule_version, nisab_version)

    (
        partner_inputs,
        group_investments,
        group_rent_advances,
        all_budgets_approved,
        source_meta,
    ) = _gather_group_zakat_inputs(fiscal_year)

    advances = list(ZakatAdvance.objects.filter(fiscal_year=fiscal_year).order_by("id"))
    total_advances = round_money(sum((a.amount for a in advances), ZERO))

    is_complete = (nisab_val is not None) and all_budgets_approved
    target_status = (
        ZakatCalculation.Status.DRAFT if is_complete else ZakatCalculation.Status.DRAFT_INCOMPLETE
    )

    effective_nisab = nisab_val if nisab_val is not None else Decimal("999999999999.00")
    group_res = compute_group_zakat(
        partners=partner_inputs,
        group_investments_net=group_investments,
        group_rent_advances=group_rent_advances,
        nisab=effective_nisab,
        zakat_rate=zakat_rate,
        total_zakat_advances=total_advances if is_complete else ZERO,
    )

    results: list[ZakatCalculation] = []
    calc_by_person: dict[int, ZakatCalculation] = {}

    for p_in in partner_inputs:
        pid = p_in.person_id
        p_res = group_res.by_person[pid]

        existing_draft = (
            ZakatCalculation.objects.filter(
                person_id=pid,
                fiscal_year=fiscal_year,
                status__in=[
                    ZakatCalculation.Status.DRAFT,
                    ZakatCalculation.Status.DRAFT_INCOMPLETE,
                ],
            )
            .prefetch_related("components")
            .order_by("-version")
            .first()
        )

        target_due = p_res.due if is_complete else ZERO
        target_advances_share = p_res.advances_share if is_complete else ZERO
        target_remaining = p_res.remaining if is_complete else ZERO
        target_carried_out = p_res.carried_out if is_complete else ZERO

        can_reuse_existing = False
        if existing_draft is not None:
            existing_comps = {comp.kind: comp.amount for comp in existing_draft.components.all()}
            if not existing_comps:
                can_reuse_existing = existing_draft.kind == effective_kind
            else:
                can_reuse_existing = (
                    existing_draft.kind == effective_kind
                    and existing_draft.status == target_status
                    and existing_draft.own_funds == p_res.own_funds
                    and existing_draft.non_zakat_share == p_res.non_zakat_share
                    and existing_draft.base == p_res.base
                    and existing_draft.nisab == nisab_val
                    and existing_draft.rate == zakat_rate
                    and existing_draft.due == target_due
                    and existing_draft.advances_share == target_advances_share
                    and existing_draft.carried_in == p_res.carried_in
                    and existing_draft.remaining == target_remaining
                    and existing_draft.carried_out == target_carried_out
                    and existing_comps.get(ZakatComponent.Kind.CAPITAL_END_OF_YEAR)
                    == p_res.capital_end_of_year
                    and existing_comps.get(ZakatComponent.Kind.RESULT_SHARE) == p_res.result_share
                    and existing_comps.get(ZakatComponent.Kind.GROUP_INVESTMENTS)
                    == group_investments
                    and existing_comps.get(ZakatComponent.Kind.GROUP_RENT_ADVANCES)
                    == group_rent_advances
                )

        if can_reuse_existing and existing_draft is not None:
            calc_obj = existing_draft
        else:
            prev_approved = (
                ZakatCalculation.objects.filter(
                    person_id=pid,
                    fiscal_year=fiscal_year,
                    status=ZakatCalculation.Status.APPROVED,
                )
                .order_by("-version")
                .first()
            )
            max_ver = (
                ZakatCalculation.objects.filter(
                    person_id=pid,
                    fiscal_year=fiscal_year,
                ).aggregate(m=Max("version"))["m"]
                or 0
            )
            calc_obj = ZakatCalculation(
                person_id=pid,
                fiscal_year=fiscal_year,
                version=max_ver + 1,
                kind=effective_kind,
                supersedes=prev_approved
                if effective_kind == ZakatCalculation.Kind.CORRECTION
                else None,
                created_by=actor,
            )

        calc_obj.status = target_status
        calc_obj.own_funds = p_res.own_funds
        calc_obj.non_zakat_share = p_res.non_zakat_share
        calc_obj.base = p_res.base
        calc_obj.nisab = nisab_val
        calc_obj.rate = zakat_rate
        calc_obj.due = target_due
        calc_obj.advances_share = target_advances_share
        calc_obj.carried_in = p_res.carried_in
        calc_obj.remaining = target_remaining
        calc_obj.carried_out = target_carried_out
        calc_obj.rule_set_version = rule_version
        calc_obj.updated_by = actor
        calc_obj.save()

        ZakatCalculation.objects.filter(
            person_id=pid,
            fiscal_year=fiscal_year,
            status__in=[
                ZakatCalculation.Status.DRAFT,
                ZakatCalculation.Status.DRAFT_INCOMPLETE,
            ],
        ).exclude(pk=calc_obj.pk).update(
            status=ZakatCalculation.Status.SUPERSEDED,
            updated_by=actor,
            updated_at=timezone.now(),
        )

        if not calc_obj.components.exists():
            meta = source_meta[pid]
            ZakatComponent.objects.create(
                calculation=calc_obj,
                kind=ZakatComponent.Kind.CAPITAL_END_OF_YEAR,
                amount=p_res.capital_end_of_year,
                source_ref={"type": "capital_movements", **meta},
            )
            ZakatComponent.objects.create(
                calculation=calc_obj,
                kind=ZakatComponent.Kind.RESULT_SHARE,
                amount=p_res.result_share,
                source_ref={"type": "distributions", **meta},
            )
            ZakatComponent.objects.create(
                calculation=calc_obj,
                kind=ZakatComponent.Kind.GROUP_INVESTMENTS,
                amount=group_investments,
                source_ref={"type": "budgets_investments", "budget_ids": meta["budget_ids"]},
            )
            ZakatComponent.objects.create(
                calculation=calc_obj,
                kind=ZakatComponent.Kind.GROUP_RENT_ADVANCES,
                amount=group_rent_advances,
                source_ref={"type": "budgets_rent_advances", "budget_ids": meta["budget_ids"]},
            )
            ZakatComponent.objects.create(
                calculation=calc_obj,
                kind=ZakatComponent.Kind.NON_ZAKAT_SHARE,
                amount=p_res.non_zakat_share,
                source_ref={"type": "non_zakat_formula", **meta},
            )

        results.append(calc_obj)
        calc_by_person[pid] = calc_obj

    # Allocate each ZakatAdvance across eligible partners if complete
    if is_complete and advances:
        eligible_pids = [pid for pid, p_res in group_res.by_person.items() if p_res.is_zakatable]
        eligible_bases = [group_res.by_person[pid].base for pid in eligible_pids]
        total_eligible_base = sum(eligible_bases, ZERO)

        if eligible_pids and total_eligible_base > ZERO:
            for adv in advances:
                raw_shares = [(adv.amount * b) / total_eligible_base for b in eligible_bases]
                rounded_shares = distribute_rounded(
                    total=adv.amount,
                    raw_shares=raw_shares,
                    tiebreak_ids=eligible_pids,
                )
                for pid, share_amt in zip(eligible_pids, rounded_shares, strict=True):
                    if share_amt > ZERO:
                        ZakatAdvanceAllocation.objects.get_or_create(
                            advance=adv,
                            calculation=calc_by_person[pid],
                            defaults={"amount": share_amt},
                        )

    audit(
        actor=actor,
        action="compute_fiscal_year_zakat",
        obj=fiscal_year,
        old=None,
        new={
            "fiscal_year": fiscal_year.label,
            "status": target_status,
            "nisab": str(nisab_val) if nisab_val is not None else None,
            "calculations_count": len(results),
        },
        reason="حساب الزكاة للسنة التجارية",
        decision_ref=decision_ref,
        effective_on=fiscal_year.end_date,
    )
    return results


@transaction.atomic
def approve_fiscal_year_zakat(
    *,
    fiscal_year: FiscalYear,
    actor: Any,
    decision_ref: str = "",
) -> list[ZakatCalculation]:
    """Approve all draft zakat calculations for `fiscal_year` (WORKFLOWS.md W11)."""
    latest_calcs: dict[int, ZakatCalculation] = {}
    for c in (
        ZakatCalculation.objects.select_for_update()
        .filter(fiscal_year=fiscal_year)
        .order_by("person_id", "version")
    ):
        latest_calcs[c.person_id] = c

    if not latest_calcs:
        raise ZakatApprovalError("لا توجد حسابات زكاة لهذه السنة التجارية لاعتمادها.")

    for c in latest_calcs.values():
        if c.status == ZakatCalculation.Status.DRAFT_INCOMPLETE:
            raise ZakatApprovalError(
                "لا يمكن اعتماد حساب الزكاة وهو في حالة 'مسودة غير مكتملة' "
                "(تأكد من إدخال النصاب واعتماد ميزانيات كل الشركات الفرعية)."
            )

    draft_calcs = [
        c for c in latest_calcs.values() if c.status == ZakatCalculation.Status.DRAFT
    ]
    if draft_calcs:
        zakat_rate = Decimal(str(get_rule("zakat_rate", fiscal_year.end_date).value))
        nisab_val, _, _, _ = _resolve_nisab_for_year(fiscal_year)
        active_subs = list(
            Company.objects.filter(
                type=Company.CompanyType.SUBSIDIARY,
                is_active=True,
                founded_on__lte=fiscal_year.end_date,
            ).values_list("id", flat=True)
        )
        approved_sub_ids = set(
            Budget.objects.filter(
                subsidiary_id__in=active_subs,
                fiscal_year=fiscal_year,
                status=Budget.Status.APPROVED,
            ).values_list("subsidiary_id", flat=True)
        )
        all_budgets_approved = bool(active_subs) and len(approved_sub_ids) == len(active_subs)
        is_stale, stale_reason = _check_draft_staleness(
            fiscal_year=fiscal_year,
            latest_list=list(latest_calcs.values()),
            nisab_val=nisab_val,
            zakat_rate=zakat_rate,
            all_budgets_approved=all_budgets_approved,
        )
        if is_stale:
            raise ZakatApprovalError(stale_reason)

    next_year_num = fiscal_year.end_date.year + 1
    next_fy = FiscalYear.objects.filter(start_date=fiscal_year.end_date + timedelta(days=1)).first()
    if next_fy is None:
        next_fy = create_fiscal_year(year=next_year_num, created_by=actor)

    now = timezone.now()
    approved_list: list[ZakatCalculation] = []

    for pid, calc_obj in sorted(latest_calcs.items()):
        if calc_obj.status == ZakatCalculation.Status.APPROVED:
            approved_list.append(calc_obj)
            continue

        if calc_obj.supersedes is not None:
            old_calc = calc_obj.supersedes
            old_calc.status = ZakatCalculation.Status.SUPERSEDED
            old_calc.updated_by = actor
            old_calc.save(update_fields=["status", "updated_by", "updated_at"])

        part = Participation.objects.filter(person_id=pid).order_by("-started_on", "id").first()
        if part is not None:
            allocs = list(
                ZakatAdvanceAllocation.objects.select_related("advance__payer_subsidiary")
                .filter(calculation=calc_obj)
                .order_by("id")
            )
            for alloc in allocs:
                if alloc.amount <= ZERO:
                    continue

                payer_sub = alloc.advance.payer_subsidiary
                Entitlement.objects.get_or_create(
                    zakat_advance_allocation_id=alloc.pk,
                    defaults={
                        "distribution_line": None,
                        "participation": part,
                        "fiscal_year": fiscal_year,
                        "kind": Entitlement.Kind.ZAKAT_ADVANCE_SETTLEMENT,
                        "amount": round_money(-alloc.amount),
                    },
                )

                # Check if partner has sufficient positive remaining entitlement in payer_sub
                pos_ents = Entitlement.objects.filter(
                    participation=part,
                    kind=Entitlement.Kind.NORMAL,
                    amount__gt=ZERO,
                    distribution_line__distribution__company_result__budget__subsidiary=payer_sub,
                )
                available_ent = sum(
                    (get_entitlement_remaining_balance(e) for e in pos_ents),
                    ZERO,
                )

                next_budget = Budget.objects.filter(
                    subsidiary=payer_sub,
                    fiscal_year=next_fy,
                    status__in=[Budget.Status.DRAFT, Budget.Status.SUBMITTED],
                ).first()

                if available_ent < alloc.amount and next_budget is not None:
                    unsettled = round_money(alloc.amount - available_ent)
                    adv_p_line = BudgetLine.objects.filter(
                        budget=next_budget,
                        item_id="adv_partners",
                    ).first()
                    if adv_p_line is not None:
                        adv_p_line.amount = round_money(adv_p_line.amount + unsettled)
                        adv_p_line.save(update_fields=["amount"])

                if next_budget is not None:
                    adv_z_line = BudgetLine.objects.filter(
                        budget=next_budget,
                        item_id="adv_zakat",
                    ).first()
                    if adv_z_line is not None and adv_z_line.amount > ZERO:
                        adv_z_line.amount = max(ZERO, round_money(adv_z_line.amount - alloc.amount))
                        adv_z_line.save(update_fields=["amount"])
                    refresh_derived_budget_lines(next_budget)

        # Carryover surplus to next fiscal year
        if calc_obj.carried_out > ZERO:
            if not ZakatCarryover.objects.filter(source_calculation=calc_obj).exists():
                ZakatCarryover.objects.create(
                    person_id=pid,
                    from_year=fiscal_year,
                    to_year=next_fy,
                    amount=calc_obj.carried_out,
                    source_calculation=calc_obj,
                )

        calc_obj.status = ZakatCalculation.Status.APPROVED
        calc_obj.approved_by = actor
        calc_obj.approved_at = now
        calc_obj.updated_by = actor
        calc_obj.save(
            update_fields=[
                "status",
                "approved_by",
                "approved_at",
                "updated_by",
                "updated_at",
            ]
        )
        approved_list.append(calc_obj)

    audit(
        actor=actor,
        action="approve_fiscal_year_zakat",
        obj=fiscal_year,
        old=None,
        new={
            "fiscal_year": fiscal_year.label,
            "approved_count": len(approved_list),
        },
        reason="اعتماد حساب الزكاة وتسوية التسبيقات",
        decision_ref=decision_ref,
        effective_on=fiscal_year.end_date,
    )
    return approved_list
