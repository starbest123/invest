"""Services for companies, company_split, person, participation, and effort_assignment."""

from collections.abc import Sequence
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from django.db import transaction
from django.utils import timezone

from apps.core.services import audit

from .exceptions import (
    CompanyArchiveBlockedError,
    CompanyDeletionError,
    CompanySplitValidationError,
    EffortRatioValidationError,
    ParentCompanyConstraintError,
    ParticipationKindError,
)
from .models import Company, CompanySplit, EffortAssignment, Participation, Person

ONE = Decimal("1.00000000")
ZERO = Decimal("0.00000000")


@transaction.atomic
def create_company(
    *,
    name: str,
    founded_on: date,
    company_type: str,
    sector: str = "",
    actor: Any = None,
    decision_ref: str = "",
) -> Company:
    """Create a parent or subsidiary company and record an audit log entry."""
    if (
        company_type == Company.CompanyType.PARENT
        and Company.objects.filter(type=Company.CompanyType.PARENT).exists()
    ):
        raise ParentCompanyConstraintError("لا يمكن إنشاء أكثر من شركة أم واحدة في المجموعة.")

    company = Company.objects.create(
        name=name,
        founded_on=founded_on,
        sector=sector,
        type=company_type,
        created_by=actor,
        updated_by=actor,
    )
    audit(
        actor=actor,
        action="create_company",
        obj=company,
        old=None,
        new={
            "name": company.name,
            "founded_on": company.founded_on.isoformat(),
            "sector": company.sector,
            "type": company.type,
        },
        reason="إنشاء شركة",
        decision_ref=decision_ref,
        effective_on=founded_on,
    )
    return company


def get_company_archive_readiness(*, company: Company) -> dict[str, Any]:
    """Return archive blockers (capital, loans, budgets, distributions, entitlements) and assets summary."""
    from django.db.models import Q

    from apps.assets.models import Asset
    from apps.budgets.models import Budget, CompanyResult
    from apps.capital.services import get_subsidiary_allocation_balance
    from apps.core.models import FiscalYear
    from apps.distributions.models import Distribution, Entitlement
    from apps.distributions.services import (
        compute_entitlement_buckets,
        get_entitlement_subsidiary_q,
    )
    from apps.loans.models import IntercompanyLoan
    from apps.loans.services import get_loan_remaining_balance
    from apps.assets.services import compute_asset_state_for_year
    from calc.depreciation import compute_asset_depreciation_for_year
    from calc.rounding import round_money

    blockers: list[dict[str, Any]] = []

    if company.type == Company.CompanyType.PARENT:
        blockers.append(
            {
                "kind": "parent",
                "label": "لا يمكن أرشفة الشركة الأم الحاضنة لرأس المال.",
                "amount": None,
                "screen": "S03",
            }
        )
        return {
            "can_archive": False,
            "requires_asset_ack": False,
            "blockers": blockers,
            "assets": [],
            "assets_total_net": "0.00",
        }

    alloc_bal = round_money(get_subsidiary_allocation_balance(company))
    if alloc_bal > Decimal("0.00"):
        blockers.append(
            {
                "kind": "capital",
                "label": f"رأس مال مخصّص متبقٍ في {company.name}: {alloc_bal:,.2f} د.ج",
                "amount": str(alloc_bal),
                "screen": "S05",
            }
        )

    open_loans = list(
        IntercompanyLoan.objects.select_related("lender", "borrower")
        .filter(
            Q(lender=company) | Q(borrower=company),
            status__in=[IntercompanyLoan.Status.DRAFT, IntercompanyLoan.Status.ACTIVE],
        )
        .order_by("id")
    )
    for ln in open_loans:
        rem = (
            round_money(get_loan_remaining_balance(ln))
            if ln.status == IntercompanyLoan.Status.ACTIVE
            else round_money(ln.amount)
        )
        if rem > Decimal("0.00") or ln.status == IntercompanyLoan.Status.DRAFT:
            role_label = "ممولة" if ln.lender_id == company.pk else "مستفيدة"
            blockers.append(
                {
                    "kind": "loan",
                    "label": f"سلفة #{ln.pk} ({role_label}: {ln.lender.name} ← {ln.borrower.name}) بمبلغ متبقٍ {rem:,.2f} د.ج",
                    "amount": str(rem),
                    "screen": "S11",
                }
            )

    pending_budgets = list(
        Budget.objects.select_related("fiscal_year")
        .filter(
            subsidiary=company,
            status__in=[Budget.Status.DRAFT, Budget.Status.SUBMITTED],
        )
        .order_by("id")
    )
    for b in pending_budgets:
        blockers.append(
            {
                "kind": "budget",
                "label": f"ميزانية سنة {b.fiscal_year.label} ({b.get_status_display()}) غير معتمدة بعد",
                "amount": None,
                "screen": "S06",
                "budget_id": b.pk,
            }
        )

    undistributed_results = list(
        CompanyResult.objects.select_related("budget__fiscal_year")
        .filter(
            budget__subsidiary=company,
            budget__status=Budget.Status.APPROVED,
        )
        .exclude(distribution__status=Distribution.Status.APPROVED)
        .order_by("id")
    )
    for cr in undistributed_results:
        blockers.append(
            {
                "kind": "distribution",
                "label": f"نتيجة معتمدة لسنة {cr.budget.fiscal_year.label} ({cr.net_result:,.2f} د.ج) غير موزّعة بعد",
                "amount": str(round_money(cr.net_result)),
                "screen": "S09",
            }
        )

    entitlements = list(
        Entitlement.objects.select_related(
            "participation__person",
            "fiscal_year",
            "distribution_line__distribution__company_result__budget__subsidiary",
        )
        .filter(get_entitlement_subsidiary_q(company.pk))
        .order_by("id")
    )
    if entitlements:
        buckets, _, _, _ = compute_entitlement_buckets(entitlements)
        part_names = {e.participation_id: e.participation.person.full_name for e in entitlements}
        fy_labels = {e.fiscal_year_id: e.fiscal_year.label for e in entitlements}
        for (part_id, _, fy_id), bucket in buckets.items():
            pname = part_names.get(part_id, f"#{part_id}")
            fy_label = fy_labels.get(fy_id, f"#{fy_id}")
            if bucket.payable_remaining > Decimal("0.00"):
                blockers.append(
                    {
                        "kind": "entitlement",
                        "label": f"استحقاق غير مسوّى للشريك {pname} (سنة {fy_label}): {bucket.payable_remaining:,.2f} د.ج",
                        "amount": str(bucket.payable_remaining),
                        "screen": "S10",
                    }
                )
            elif bucket.partner_debt > Decimal("0.00"):
                blockers.append(
                    {
                        "kind": "entitlement_debt",
                        "label": f"دين غير مسوّى على الشريك {pname} (سنة {fy_label}): {bucket.partner_debt:,.2f} د.ج",
                        "amount": str(bucket.partner_debt),
                        "screen": "S10",
                    }
                )

    latest_fy = FiscalYear.objects.order_by("-start_date").first()
    today = timezone.now().date()
    yr_start = latest_fy.start_date if latest_fy else date(today.year, 1, 1)
    yr_end = latest_fy.end_date if latest_fy else date(today.year, 12, 31)
    try:
        yr_int = int(latest_fy.label) if latest_fy else today.year
    except ValueError:
        yr_int = yr_start.year

    assets_summary: list[dict[str, Any]] = []
    assets_total_net = Decimal("0.00")
    assets_qs = (
        Asset.objects.filter(subsidiary=company)
        .prefetch_related("depreciation_entries__fiscal_year", "valuations__fiscal_year")
        .order_by("id")
    )
    for a in assets_qs:
        if a.approved_by_id is None:
            blockers.append(
                {
                    "kind": "draft_asset",
                    "label": f"أصل غير معتمد (مسودة): {a.name}",
                    "amount": str(round_money(a.original_value)),
                    "screen": "S12",
                }
            )
        if latest_fy is not None:
            dep_row = compute_asset_state_for_year(
                asset=a,
                fiscal_year=latest_fy,
                locked_entries_cache=list(a.depreciation_entries.all()),
                valuations_cache=list(a.valuations.all()),
            )
            net_val = round_money(dep_row.net_after)
        elif a.valuation_method == Asset.ValuationMethod.MARKET_VALUE or not a.useful_life_years:
            net_val = round_money(a.original_value)
        else:
            dep_row = compute_asset_depreciation_for_year(
                original_value=a.original_value,
                acquired_on=a.acquired_on,
                useful_life_years=a.useful_life_years,
                year_label=yr_int,
                year_start=yr_start,
                year_end=yr_end,
            )
            net_val = round_money(dep_row.net_after)
        assets_total_net = round_money(assets_total_net + net_val)
        assets_summary.append(
            {
                "id": a.pk,
                "name": a.name,
                "category": a.category,
                "original_value": str(round_money(a.original_value)),
                "net_value": str(net_val),
            }
        )

    return {
        "can_archive": len(blockers) == 0,
        "requires_asset_ack": len(assets_summary) > 0,
        "blockers": blockers,
        "assets": assets_summary,
        "assets_total_net": str(assets_total_net),
    }


@transaction.atomic
def archive_company(
    *,
    company: Company,
    actor: Any = None,
    reason: str = "أرشفة شركة",
    decision_ref: str = "",
    acknowledge_assets: bool = False,
) -> Company:
    """Archive/deactivate a company after checking capital, loans, budgets, distributions, entitlements, and asset ack."""
    reason_clean = reason.strip()
    if not reason_clean:
        raise CompanyArchiveBlockedError("سبب الأرشفة إلزامي.")

    readiness = get_company_archive_readiness(company=company)
    if readiness["blockers"]:
        details = "؛ ".join(b["label"] for b in readiness["blockers"])
        raise CompanyArchiveBlockedError(
            f"لا يمكن أرشفة الشركة '{company.name}': {details}.",
            blockers=readiness["blockers"],
            assets=readiness["assets"],
        )

    if readiness["assets"] and not acknowledge_assets:
        raise CompanyArchiveBlockedError(
            f"توجد أصول ثابتة مسجلة على الشركة '{company.name}' (صافي القيمة {readiness['assets_total_net']} د.ج)؛ يلزم إقرار المدير قبل الأرشفة.",
            blockers=[
                {
                    "kind": "asset_ack",
                    "label": f"إقرار المدير بالأصول الثابتة ({len(readiness['assets'])} أصل — صافي {readiness['assets_total_net']} د.ج)",
                    "amount": readiness["assets_total_net"],
                    "screen": "S03",
                }
            ],
            assets=readiness["assets"],
        )

    old_active = company.is_active
    company.is_active = False
    company.archived_at = timezone.now()
    company.updated_by = actor
    company.save(update_fields=["is_active", "archived_at", "updated_by", "updated_at"])

    audit(
        actor=actor,
        action="archive_company",
        obj=company,
        old={"is_active": old_active},
        new={
            "is_active": False,
            "archived_at": company.archived_at.isoformat(),
            "assets_acknowledged": bool(acknowledge_assets),
            "assets_snapshot": readiness["assets"],
            "assets_total_net": readiness["assets_total_net"],
        },
        reason=reason_clean,
        decision_ref=decision_ref,
        effective_on=company.archived_at.date(),
    )
    return company


@transaction.atomic
def unarchive_company(
    *,
    company: Company,
    actor: Any = None,
    reason: str = "",
    decision_ref: str = "",
) -> Company:
    """Restore an archived company to active status (admin-only, mandatory reason)."""
    reason_clean = reason.strip()
    if not reason_clean:
        raise CompanyArchiveBlockedError("سبب إلغاء الأرشفة إلزامي.")
    if company.is_active:
        raise CompanyArchiveBlockedError(f"الشركة '{company.name}' نشطة بالفعل.")

    old_archived_at = company.archived_at.isoformat() if company.archived_at else None
    company.is_active = True
    company.archived_at = None
    company.updated_by = actor
    company.save(update_fields=["is_active", "archived_at", "updated_by", "updated_at"])

    audit(
        actor=actor,
        action="unarchive_company",
        obj=company,
        old={"is_active": False, "archived_at": old_archived_at},
        new={"is_active": True, "archived_at": None},
        reason=reason_clean,
        decision_ref=decision_ref,
        effective_on=timezone.now().date(),
    )
    return company


@transaction.atomic
def delete_company(*, company: Company) -> None:
    """Delete a company only if it has no linked participations, splits, or effort assignments."""
    if company.effort_assignments.exists() or company.splits.exists():
        raise CompanyDeletionError(
            f"لا يجوز حذف الشركة '{company.name}' لارتباطها بمشاركات أو حصص؛ استعمل الأرشفة."
        )
    if company.type == Company.CompanyType.PARENT and Participation.objects.exists():
        raise CompanyDeletionError("لا يجوز حذف الشركة الأم لوجود مشاركات مرتبطة بها.")
    company.delete()


@transaction.atomic
def set_company_split(
    *,
    subsidiary: Company,
    effort_share: Decimal,
    money_share: Decimal,
    effective_from: date,
    decision_ref: str,
    actor: Any = None,
) -> CompanySplit:
    """Append a new effort/money split row for a subsidiary (effort_share + money_share == 1)."""
    if subsidiary.type != Company.CompanyType.SUBSIDIARY:
        raise CompanySplitValidationError(
            "حصة الجهد والمال تخص الشركات الفرعية فقط ولا تخص الشركة الأم."
        )
    fresh_sub = Company.objects.get(pk=subsidiary.pk)
    if not fresh_sub.is_active:
        raise CompanySplitValidationError(
            f"الشركة '{fresh_sub.name}' مؤرشفة ولا يمكن تعديل حصص الجهد والمال لها؛ يرجى إلغاء الأرشفة أولاً."
        )

    effort_dec = Decimal(str(effort_share))
    money_dec = Decimal(str(money_share))
    if effort_dec < ZERO or money_dec < ZERO or (effort_dec + money_dec) != ONE:
        raise CompanySplitValidationError(
            f"مجموع حصة الجهد ({effort_dec}) وحصة المال ({money_dec}) يجب أن يساوي 1 تماماً."
        )

    split = CompanySplit.objects.create(
        subsidiary=subsidiary,
        effort_share=effort_dec,
        money_share=money_dec,
        effective_from=effective_from,
        decision_ref=decision_ref,
    )
    audit(
        actor=actor,
        action="set_company_split",
        obj=split,
        old=None,
        new={
            "subsidiary_id": subsidiary.pk,
            "effort_share": str(effort_dec),
            "money_share": str(money_dec),
            "effective_from": effective_from.isoformat(),
        },
        reason="تحديد حصة الجهد وحصة المال",
        decision_ref=decision_ref,
        effective_on=effective_from,
    )
    return split


@transaction.atomic
def create_person(
    *,
    full_name: str,
    phone: str = "",
    notes: str = "",
    actor: Any = None,
) -> Person:
    """Create a Person record and audit it."""
    person = Person.objects.create(
        full_name=full_name,
        phone=phone,
        notes=notes,
        created_by=actor,
        updated_by=actor,
    )
    audit(
        actor=actor,
        action="create_person",
        obj=person,
        old=None,
        new={"full_name": full_name, "phone": phone},
        reason="تسجيل شخص جديد",
        effective_on=timezone.now().date(),
    )
    return person


@transaction.atomic
def create_participation(
    *,
    person: Person,
    kind: str,
    started_on: date,
    ended_on: date | None = None,
    actor: Any = None,
    decision_ref: str = "",
) -> Participation:
    """Create a participation in the parent company.

    A person with dual roles (investor + effort partner) has a single participation
    of kind 'effort_and_money'. Duplicate active participations are rejected.
    """
    valid_kinds = {choice[0] for choice in Participation.Kind.choices}
    if kind not in valid_kinds:
        raise ParticipationKindError(f"نوع المشاركة غير صالح: {kind}")

    if (
        ended_on is None
        and Participation.objects.filter(person=person, ended_on__isnull=True).exists()
    ):
        raise ParticipationKindError(
            f"الشخص '{person.full_name}' لديه مشاركة نشطة بالفعل؛ "
            "الشخص ذو الصفتين له مشاركة واحدة من نوع 'effort_and_money'."
        )

    part = Participation.objects.create(
        person=person,
        kind=kind,
        started_on=started_on,
        ended_on=ended_on,
        created_by=actor,
        updated_by=actor,
    )
    audit(
        actor=actor,
        action="create_participation",
        obj=part,
        old=None,
        new={
            "person_id": person.pk,
            "kind": kind,
            "started_on": started_on.isoformat(),
            "ended_on": ended_on.isoformat() if ended_on else None,
        },
        reason="إنشاء مشاركة في الشركة الأم",
        decision_ref=decision_ref,
        effective_on=started_on,
    )
    return part


def validate_effort_ratios(
    subsidiary: Company,
    start_date: date | None = None,
    end_date: date | None = None,
) -> None:
    """Verify that the subsidiary has effort partners summing to 100% on every day.

    Raises EffortRatioValidationError if:
    - The subsidiary has no effort assignments at all.
    - Any day in the range has no active effort partner or the active ratios do not sum to 1 (100%).
    """
    if subsidiary.type != Company.CompanyType.SUBSIDIARY:
        raise EffortRatioValidationError("فحص نسب الجهد يخص الشركات الفرعية فقط.")

    rows = list(
        EffortAssignment.objects.filter(subsidiary=subsidiary).order_by("effective_from", "id")
    )
    if not rows:
        raise EffortRatioValidationError(f"الشركة الفرعية '{subsidiary.name}' ليس لها أي شريك جهد.")

    for row in rows:
        if row.participation.kind == Participation.Kind.MONEY_ONLY:
            raise ParticipationKindError(
                f"المشاركة #{row.participation_id} من نوع 'money_only' ولا يجوز تعيينها كشريك جهد."
            )

    earliest = min(r.effective_from for r in rows)
    latest_Candidates = [r.effective_from for r in rows] + [
        r.effective_to for r in rows if r.effective_to is not None
    ]
    latest = max(latest_Candidates)

    check_start = start_date if start_date is not None else earliest
    check_end = end_date if end_date is not None else max(latest, earliest)

    if check_start < earliest:
        raise EffortRatioValidationError(
            f"الشركة الفرعية '{subsidiary.name}' بلا شريك جهد في التاريخ {check_start.isoformat()} "
            f"(أول تعيين يبدأ في {earliest.isoformat()})."
        )

    current = check_start
    while current <= check_end:
        active_sum = sum(
            (
                r.effort_ratio
                for r in rows
                if r.effective_from <= current
                and (r.effective_to is None or current <= r.effective_to)
            ),
            ZERO,
        )
        if active_sum != ONE:
            raise EffortRatioValidationError(
                f"مجموع نسب شركاء الجهد في '{subsidiary.name}' ليوم {current.isoformat()} "
                f"يساوي {active_sum} بدلاً من 1.00000000 (100%)."
            )
        current += timedelta(days=1)


@transaction.atomic
def rebalance_effort_assignments(
    *,
    subsidiary: Company,
    effective_from: date,
    assignments: Sequence[tuple[Participation, Decimal]],
    decision_ref: str,
    actor: Any = None,
) -> list[EffortAssignment]:
    """Rebalance effort ratios for a subsidiary starting on effective_from in a single transaction.

    - Closes currently open assignments (effective_to = effective_from - 1 day).
    - Opens new assignment rows starting at effective_from.
    - Rejects money_only participations, empty assignments, duplicate participations,
      or any configuration that breaks the 100% daily invariant.
    """
    if subsidiary.type != Company.CompanyType.SUBSIDIARY:
        raise EffortRatioValidationError("تعيين شركاء الجهد يخص الشركات الفرعية فقط.")
    fresh_sub = Company.objects.get(pk=subsidiary.pk)
    if not fresh_sub.is_active:
        raise EffortRatioValidationError(
            f"الشركة '{fresh_sub.name}' مؤرشفة ولا يمكن تعديل نسب الجهد لها؛ يرجى إلغاء الأرشفة أولاً."
        )

    if not assignments:
        raise EffortRatioValidationError(
            f"لا يجوز ترك الشركة الفرعية '{subsidiary.name}' بدون شريك جهد."
        )

    seen_participations: set[int] = set()
    total_ratio = ZERO
    normalized: list[tuple[Participation, Decimal]] = []

    for part, ratio in assignments:
        if part.kind == Participation.Kind.MONEY_ONLY:
            raise ParticipationKindError(
                f"المشاركة #{part.pk} من نوع 'money_only' ولا يمكن أن تكون شريك جهد."
            )
        if part.pk in seen_participations:
            raise EffortRatioValidationError(
                f"تكرار المشاركة #{part.pk} في نفس عملية توزيع نسب الجهد."
            )
        seen_participations.add(part.pk)

        ratio_dec = Decimal(str(ratio))
        if ratio_dec <= ZERO or ratio_dec > ONE:
            raise EffortRatioValidationError(
                f"نسبة الجهد للمشاركة #{part.pk} يجب أن تكون بين 0 و 1 (القيمة: {ratio_dec})."
            )
        total_ratio += ratio_dec
        normalized.append((part, ratio_dec))

    if total_ratio != ONE:
        raise EffortRatioValidationError(
            f"مجموع نسب شركاء الجهد يجب أن يساوي 100% (1.00000000)، المجموع المدخل: {total_ratio}."
        )

    # Close existing open rows for this subsidiary
    open_rows = list(
        EffortAssignment.objects.select_for_update().filter(
            subsidiary=subsidiary,
            effective_to__isnull=True,
        )
    )
    close_date = effective_from - timedelta(days=1)
    for row in open_rows:
        if effective_from <= row.effective_from:
            raise EffortRatioValidationError(
                f"تاريخ السريان الجديد ({effective_from.isoformat()}) يجب أن يكون بعد "
                f"تاريخ السريان القائم ({row.effective_from.isoformat()})."
            )
        row.effective_to = close_date
        row._allow_close_effective_to = True  # type: ignore[attr-defined]
        row.save(update_fields=["effective_to"])

    created_rows: list[EffortAssignment] = []
    for part, ratio_dec in normalized:
        new_row = EffortAssignment.objects.create(
            participation=part,
            subsidiary=subsidiary,
            effort_ratio=ratio_dec,
            effective_from=effective_from,
            effective_to=None,
            decision_ref=decision_ref,
        )
        created_rows.append(new_row)

    # Validate daily continuity from earliest assignment through effective_from
    validate_effort_ratios(subsidiary=subsidiary, end_date=effective_from)

    audit(
        actor=actor,
        action="rebalance_effort_assignments",
        obj=subsidiary,
        old=[
            {
                "id": r.pk,
                "participation_id": r.participation_id,
                "effort_ratio": str(r.effort_ratio),
                "closed_at": close_date.isoformat(),
            }
            for r in open_rows
        ],
        new=[
            {
                "id": r.pk,
                "participation_id": r.participation_id,
                "effort_ratio": str(r.effort_ratio),
                "effective_from": effective_from.isoformat(),
            }
            for r in created_rows
        ],
        reason="تعيين / إعادة موازنة نسب شركاء الجهد",
        decision_ref=decision_ref,
        effective_on=effective_from,
    )
    return created_rows
