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
from apps.core.models import FiscalYear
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


@transaction.atomic
def compute_fiscal_year_zakat(
    *,
    fiscal_year: FiscalYear,
    kind: str = ZakatCalculation.Kind.ORIGINAL,
    actor: Any = None,
    decision_ref: str = "",
) -> list[ZakatCalculation]:
    """Compute or recompute zakat calculations for all partners in `fiscal_year`."""
    zakat_rate_rule = get_rule("zakat_rate", fiscal_year.end_date)
    zakat_rate = Decimal(str(zakat_rate_rule.value))
    rule_version = zakat_rate_rule.version

    nisab_val: Decimal | None = None
    try:
        nisab_rule = get_rule("nisab", fiscal_year.end_date)
        # Ensure nisab rule is effective for this fiscal year (effective_from >= start_date)
        if nisab_rule.effective_from >= fiscal_year.start_date:
            raw_nisab = str(nisab_rule.value if nisab_rule.value is not None else "").strip()
            if raw_nisab:
                parsed_nisab = round_money(Decimal(raw_nisab))
                if parsed_nisab > ZERO:
                    nisab_val = parsed_nisab
                    rule_version = max(rule_version, nisab_rule.version)
    except (RuleNotFoundError, InvalidOperation, ValueError):
        nisab_val = None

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
            .order_by("-version")
            .first()
        )

        if existing_draft is not None and (
            not existing_draft.components.exists()
            or (
                existing_draft.status == target_status
                and existing_draft.own_funds == p_res.own_funds
                and existing_draft.non_zakat_share == p_res.non_zakat_share
                and existing_draft.base == p_res.base
                and existing_draft.nisab == nisab_val
                and existing_draft.due == (p_res.due if is_complete else ZERO)
                and existing_draft.remaining == (p_res.remaining if is_complete else ZERO)
            )
        ):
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
                kind=kind,
                supersedes=prev_approved if kind == ZakatCalculation.Kind.CORRECTION else None,
                created_by=actor,
            )

        calc_obj.status = target_status
        calc_obj.own_funds = p_res.own_funds
        calc_obj.non_zakat_share = p_res.non_zakat_share
        calc_obj.base = p_res.base
        calc_obj.nisab = nisab_val
        calc_obj.rate = zakat_rate
        calc_obj.due = p_res.due if is_complete else ZERO
        calc_obj.advances_share = p_res.advances_share if is_complete else ZERO
        calc_obj.carried_in = p_res.carried_in
        calc_obj.remaining = p_res.remaining if is_complete else ZERO
        calc_obj.carried_out = p_res.carried_out if is_complete else ZERO
        calc_obj.rule_set_version = rule_version
        calc_obj.updated_by = actor
        calc_obj.save()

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
