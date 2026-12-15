"""Services for distributions, entitlements, choices, payments, and withdraw deadlines."""

from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any

from django.db import transaction
from django.db.models import Min, Sum
from django.utils import timezone

from apps.budgets.models import Budget, CompanyResult
from apps.budgets.services import register_unpaid_entitlements_provider
from apps.capital.models import AllocationMovement, CapitalOperation
from apps.capital.services import get_pool_weights_for_year, record_profit_reinvest
from apps.companies.models import Company, CompanySplit, EffortAssignment, Participation
from apps.core.exceptions import RuleNotFoundError
from apps.core.models import FiscalYear, RuleSet
from apps.core.services import audit, get_rule
from calc.daily_split import (
    DailyEffortRatioSegment,
    DailySplitSegment,
    InvestorWeight,
    compute_daily_profit_distribution,
    compute_loss_distribution,
)
from calc.rounding import round_money

from .exceptions import DistributionValidationError, EntitlementLimitViolationError
from .models import (
    Distribution,
    DistributionLine,
    Entitlement,
    EntitlementChoice,
    Payment,
)

ZERO = Decimal("0.00")


def _compute_subsidiary_activity_start(
    subsidiary: Company,
    fiscal_year: FiscalYear,
) -> date:
    """Return activity start date for `subsidiary` in `fiscal_year`."""
    first_alloc = AllocationMovement.objects.filter(
        subsidiary=subsidiary,
        amount__gt=ZERO,
        effective_on__lte=fiscal_year.end_date,
    ).aggregate(first_d=Min("effective_on"))["first_d"]
    if first_alloc is None:
        return fiscal_year.start_date
    return max(fiscal_year.start_date, first_alloc)


@transaction.atomic
def _compute_distribution_calc_details(*, company_result: CompanyResult) -> dict[str, Any]:
    """Compute distribution breakdown dictionary using pure calc/ functions (no DB writes)."""
    budget = company_result.budget
    if budget.status != Budget.Status.APPROVED or company_result.status != "approved":
        raise DistributionValidationError(
            "لا يجوز إعداد حساب توزيع نهائي من ميزانية أو نتيجة غير معتمدة."
        )

    sub = budget.subsidiary
    fy = budget.fiscal_year
    activity_start = _compute_subsidiary_activity_start(sub, fy)
    activity_end = fy.end_date

    weights = get_pool_weights_for_year(
        year_start=fy.start_date,
        year_end=fy.end_date,
    )
    investor_weights = [
        InvestorWeight(participation_id=pid, weighted_capital=w)
        for pid, w in weights.weighted_amounts.items()
        if w > ZERO
    ]

    if company_result.result_type == CompanyResult.ResultType.PROFIT:
        splits_qs = CompanySplit.objects.filter(
            subsidiary=sub,
            effective_from__lte=activity_end,
        ).order_by("effective_from", "id")
        company_splits = [
            DailySplitSegment(
                effective_from=s.effective_from,
                effort_share=s.effort_share,
                money_share=s.money_share,
            )
            for s in splits_qs
        ]
        if not company_splits:
            raise DistributionValidationError(f"لا توجد حصة جهد/مال مسجلة للفرعية '{sub.name}'.")

        eff_qs = EffortAssignment.objects.filter(
            subsidiary=sub,
            effective_from__lte=activity_end,
        ).order_by("effective_from", "id")
        effort_segments = [
            DailyEffortRatioSegment(
                participation_id=e.participation_id,
                effort_ratio=e.effort_ratio,
                effective_from=e.effective_from,
                effective_to=e.effective_to,
            )
            for e in eff_qs
        ]

        profit_calc = compute_daily_profit_distribution(
            net_result=company_result.net_result,
            activity_start=activity_start,
            activity_end=activity_end,
            company_splits=company_splits,
            effort_segments=effort_segments,
            investor_weights=investor_weights,
        )

        return {
            "result_type": "profit",
            "activity_start": activity_start.isoformat(),
            "activity_end": activity_end.isoformat(),
            "active_days": profit_calc.active_days,
            "total_effort_pool": str(profit_calc.total_effort_pool),
            "total_money_pool": str(profit_calc.total_money_pool),
            "weighted_money_share": str(profit_calc.weighted_money_share),
            "effort_shares": {str(k): str(v) for k, v in profit_calc.effort_shares.items()},
            "money_shares": {str(k): str(v) for k, v in profit_calc.money_shares.items()},
            "pool_display_ratios": {str(k): str(v) for k, v in weights.display_ratios.items()},
        }
    if company_result.result_type == CompanyResult.ResultType.LOSS:
        loss_calc = compute_loss_distribution(
            net_loss=company_result.net_result,
            investor_weights=investor_weights,
        )
        return {
            "result_type": "loss",
            "activity_start": activity_start.isoformat(),
            "activity_end": activity_end.isoformat(),
            "active_days": (activity_end - activity_start).days + 1,
            "loss_shares": {str(k): str(v) for k, v in loss_calc.loss_shares.items()},
            "pool_display_ratios": {str(k): str(v) for k, v in weights.display_ratios.items()},
        }
    return {
        "result_type": "zero",
        "activity_start": activity_start.isoformat(),
        "activity_end": activity_end.isoformat(),
        "active_days": (activity_end - activity_start).days + 1,
    }


def preview_distribution(*, company_result: CompanyResult) -> dict[str, Any]:
    """Return a read-only preview of distribution lines using the exact calculation function without DB writes."""
    budget = company_result.budget
    details = _compute_distribution_calc_details(company_result=company_result)
    res_type = details.get("result_type")

    raw_rows: list[tuple[int, str, Decimal]] = []
    if res_type == "profit":
        for pid_str, amt_str in sorted(details.get("effort_shares", {}).items(), key=lambda kv: int(kv[0])):
            amt = round_money(Decimal(amt_str))
            if amt != ZERO:
                raw_rows.append((int(pid_str), DistributionLine.Component.EFFORT, amt))
        for pid_str, amt_str in sorted(details.get("money_shares", {}).items(), key=lambda kv: int(kv[0])):
            amt = round_money(Decimal(amt_str))
            if amt != ZERO:
                raw_rows.append((int(pid_str), DistributionLine.Component.MONEY, amt))
    elif res_type == "loss":
        for pid_str, amt_str in sorted(details.get("loss_shares", {}).items(), key=lambda kv: int(kv[0])):
            amt = round_money(Decimal(amt_str))
            if amt != ZERO:
                raw_rows.append((int(pid_str), DistributionLine.Component.LOSS, amt))

    part_ids = {pid for pid, _, _ in raw_rows}
    parts_map = {
        p.pk: p
        for p in Participation.objects.select_related("person").filter(pk__in=part_ids)
    }

    lines = [
        {
            "participation_id": pid,
            "participant_name": parts_map[pid].person.full_name if pid in parts_map else f"#{pid}",
            "component": comp,
            "share_amount": str(amt),
        }
        for pid, comp, amt in raw_rows
    ]

    return {
        "budget_id": budget.pk,
        "subsidiary_name": budget.subsidiary.name,
        "fiscal_year": budget.fiscal_year.label,
        "result_type": res_type,
        "result_before_grants": str(company_result.result_before_grants),
        "total_grants": str(company_result.grants_total),
        "net_result": str(company_result.net_result),
        "active_days": details.get("active_days"),
        "lines": lines,
    }


@transaction.atomic
def prepare_distribution(
    *,
    company_result: CompanyResult,
    idempotency_key: str,
    actor: Any = None,
) -> Distribution:
    """Prepare a draft distribution for an approved CompanyResult (idempotent)."""
    locked_result = CompanyResult.objects.select_for_update().get(pk=company_result.pk)
    existing_by_key = Distribution.objects.filter(idempotency_key=idempotency_key).first()
    if existing_by_key is not None:
        return existing_by_key

    existing_by_result = Distribution.objects.filter(company_result=locked_result).first()
    if existing_by_result is not None:
        return existing_by_result

    fy = locked_result.budget.fiscal_year
    calc_details = _compute_distribution_calc_details(company_result=locked_result)

    dist = Distribution.objects.create(
        company_result=locked_result,
        status=Distribution.Status.DRAFT,
        rule_set_version=locked_result.rule_set_version,
        idempotency_key=idempotency_key,
        calc_details=calc_details,
        created_by=actor,
        updated_by=actor,
    )

    audit(
        actor=actor,
        action="prepare_distribution",
        obj=dist,
        old=None,
        new={
            "company_result_id": locked_result.pk,
            "status": dist.status,
            "idempotency_key": idempotency_key,
            "net_result": str(locked_result.net_result),
        },
        reason="إعداد مسودة حساب التوزيع",
        effective_on=fy.end_date,
    )
    return dist


@transaction.atomic
def review_distribution(
    *,
    distribution: Distribution,
    actor: Any = None,
) -> Distribution:
    """Transition distribution from draft to reviewed."""
    if distribution.status == Distribution.Status.REVIEWED:
        return distribution
    if distribution.status != Distribution.Status.DRAFT:
        raise DistributionValidationError("لا يمكن مراجعة توزيع ليس في حالة مسودة.")

    distribution.status = Distribution.Status.REVIEWED
    distribution.updated_by = actor
    distribution.save(update_fields=["status", "updated_by", "updated_at"])

    audit(
        actor=actor,
        action="review_distribution",
        obj=distribution,
        old={"status": Distribution.Status.DRAFT},
        new={"status": Distribution.Status.REVIEWED},
        reason="مراجعة حساب التوزيع",
        effective_on=distribution.company_result.budget.fiscal_year.end_date,
    )
    return distribution


@transaction.atomic
def approve_distribution(
    *,
    distribution: Distribution,
    actor: Any,
    approved_at: datetime | None = None,
    decision_ref: str = "",
) -> Distribution:
    """Approve a reviewed distribution, create lines, and create entitlements (profit only)."""
    locked_dist = (
        Distribution.objects.select_for_update()
        .select_related("company_result__budget__fiscal_year", "company_result__budget__subsidiary")
        .get(pk=distribution.pk)
    )
    if locked_dist.status == Distribution.Status.APPROVED:
        distribution.status = locked_dist.status
        distribution.approved_by = locked_dist.approved_by
        distribution.approved_at = locked_dist.approved_at
        return locked_dist

    sub = locked_dist.company_result.budget.subsidiary
    if not sub.is_active:
        raise DistributionValidationError(
            f"الشركة '{sub.name}' مؤرشفة ولا يمكن اعتماد توزيعاتها؛ يرجى إلغاء الأرشفة أولاً."
        )

    if locked_dist.status != Distribution.Status.REVIEWED:
        raise DistributionValidationError("لا يمكن اعتماد توزيع لم يمر بمرحلة المراجعة.")

    comp_res = locked_dist.company_result
    fy = comp_res.budget.fiscal_year
    details = locked_dist.calc_details
    res_type = details.get("result_type")

    created_lines: list[DistributionLine] = []

    if res_type == "profit":
        effort_map: dict[str, str] = details.get("effort_shares", {})
        money_map: dict[str, str] = details.get("money_shares", {})
        pool_ratios: dict[str, str] = details.get("pool_display_ratios", {})

        for pid_str, amt_str in sorted(effort_map.items(), key=lambda kv: int(kv[0])):
            amt = round_money(Decimal(amt_str))
            if amt != ZERO:
                line = DistributionLine.objects.create(
                    distribution=locked_dist,
                    participation_id=int(pid_str),
                    component=DistributionLine.Component.EFFORT,
                    share_amount=amt,
                    basis={
                        "component": "effort",
                        "active_days": details.get("active_days"),
                    },
                )
                created_lines.append(line)

        for pid_str, amt_str in sorted(money_map.items(), key=lambda kv: int(kv[0])):
            amt = round_money(Decimal(amt_str))
            if amt != ZERO:
                line = DistributionLine.objects.create(
                    distribution=locked_dist,
                    participation_id=int(pid_str),
                    component=DistributionLine.Component.MONEY,
                    share_amount=amt,
                    basis={
                        "component": "money",
                        "pool_ratio": pool_ratios.get(pid_str),
                        "active_days": details.get("active_days"),
                    },
                )
                created_lines.append(line)

    elif res_type == "loss":
        loss_map: dict[str, str] = details.get("loss_shares", {})
        pool_ratios = details.get("pool_display_ratios", {})
        for pid_str, amt_str in sorted(loss_map.items(), key=lambda kv: int(kv[0])):
            amt = round_money(Decimal(amt_str))
            if amt != ZERO:
                line = DistributionLine.objects.create(
                    distribution=locked_dist,
                    participation_id=int(pid_str),
                    component=DistributionLine.Component.LOSS,
                    share_amount=amt,
                    basis={
                        "component": "loss",
                        "pool_ratio": pool_ratios.get(pid_str),
                    },
                )
                created_lines.append(line)

    # Verify iron invariant: sum(share_amount) == net_result
    total_shares = round_money(sum((line.share_amount for line in created_lines), ZERO))
    if total_shares != round_money(comp_res.net_result):
        raise DistributionValidationError(
            f"مجموع أنصبة التوزيع ({total_shares}) ≠ النتيجة الصافية ({comp_res.net_result})."
        )

    # Create entitlements for profit lines only (idempotent via get_or_create)
    if res_type == "profit" and comp_res.budget.kind == Budget.Kind.ORIGINAL:
        for line in created_lines:
            if line.share_amount > ZERO:
                Entitlement.objects.get_or_create(
                    distribution_line=line,
                    kind=Entitlement.Kind.NORMAL,
                    defaults={
                        "participation_id": line.participation_id,
                        "fiscal_year": fy,
                        "amount": line.share_amount,
                    },
                )

    now = approved_at or timezone.now()
    locked_dist.status = Distribution.Status.APPROVED
    locked_dist.approved_by = actor
    locked_dist.approved_at = now
    locked_dist.updated_by = actor
    locked_dist.save(
        update_fields=[
            "status",
            "approved_by",
            "approved_at",
            "updated_by",
            "updated_at",
        ]
    )

    distribution.status = locked_dist.status
    distribution.approved_by = locked_dist.approved_by
    distribution.approved_at = locked_dist.approved_at

    audit(
        actor=actor,
        action="approve_distribution",
        obj=locked_dist,
        old={"status": Distribution.Status.REVIEWED},
        new={
            "status": Distribution.Status.APPROVED,
            "net_result": str(comp_res.net_result),
            "lines_count": len(created_lines),
        },
        reason="اعتماد حساب التوزيع وإنشاء الاستحقاقات",
        decision_ref=decision_ref,
        effective_on=fy.end_date,
    )
    return locked_dist


def get_entitlement_paid_total(
    entitlement: Entitlement,
    *,
    as_of: date | None = None,
) -> Decimal:
    """Return total net paid amount on `entitlement` (including negative reversal rows)."""
    qs = entitlement.payments.all()
    if as_of is not None:
        qs = qs.filter(paid_on__lte=as_of)
    total = qs.aggregate(s=Sum("amount"))["s"] or ZERO
    return round_money(total)


def get_entitlement_reinvested_total(
    entitlement: Entitlement,
    *,
    as_of_entered_date: date | None = None,
) -> Decimal:
    """Return total reinvested amount recorded for `entitlement`."""
    qs = entitlement.choices.all()
    if as_of_entered_date is not None:
        qs = qs.filter(decided_at__date__lte=as_of_entered_date)
    total = qs.aggregate(s=Sum("reinvest_amount"))["s"] or ZERO
    return round_money(total)


def get_entitlement_remaining_balance(
    entitlement: Entitlement,
    *,
    as_of: date | None = None,
) -> Decimal:
    """Return remaining unpaid and unreinvested balance of a positive entitlement."""
    if entitlement.amount <= ZERO:
        return ZERO
    paid = get_entitlement_paid_total(entitlement, as_of=as_of)
    reinvested = get_entitlement_reinvested_total(entitlement, as_of_entered_date=as_of)
    return round_money(entitlement.amount - paid - reinvested)


def prefetch_withdraw_deadline_rules() -> dict[str, list[RuleSet]]:
    """Load withdraw_deadline and withdraw_grace_days rule versions in a single query."""
    rules_by_key: dict[str, list[RuleSet]] = {}
    for rule in RuleSet.objects.filter(
        key__in=["withdraw_deadline", "withdraw_grace_days"]
    ).order_by("-effective_from", "-version", "-id"):
        rules_by_key.setdefault(rule.key, []).append(rule)
    return rules_by_key


def _resolve_prefetched_rule(
    prefetched_rules: dict[str, list[RuleSet]],
    key: str,
    on_date: date,
) -> RuleSet:
    for rule in prefetched_rules.get(key, ()):
        if rule.effective_from <= on_date:
            return rule
    raise RuleNotFoundError(
        f"الإعداد '{key}' غير مُعرَّف لتاريخ {on_date.isoformat()} أو ما قبله."
    )


def compute_withdraw_deadline_for_entitlement(
    entitlement: Entitlement,
    *,
    approved_at_override: datetime | None = None,
    prefetched_rules: dict[str, list[RuleSet]] | None = None,
) -> date:
    """Compute the withdrawal deadline for an entitlement (CALCULATIONS.md Examples 1.4 & 1.5)."""
    fy = entitlement.fiscal_year
    next_year = (
        fy.end_date.year + 1 if fy.start_date.year == fy.end_date.year else fy.end_date.year
    )
    probe_date = fy.end_date + timedelta(days=1)

    if prefetched_rules is not None:
        deadline_rule = _resolve_prefetched_rule(prefetched_rules, "withdraw_deadline", probe_date)
        grace_rule = _resolve_prefetched_rule(prefetched_rules, "withdraw_grace_days", probe_date)
    else:
        deadline_rule = get_rule("withdraw_deadline", probe_date)
        grace_rule = get_rule("withdraw_grace_days", probe_date)
    month = int(deadline_rule.value["month"])
    day = int(deadline_rule.value["day"])
    base_deadline = date(next_year, month, day)

    grace_days = int(grace_rule.value)

    approved_dt = approved_at_override
    if approved_dt is None and entitlement.distribution_line is not None:
        approved_dt = entitlement.distribution_line.distribution.approved_at
    if approved_dt is None:
        approved_dt = entitlement.created_at

    approved_date = (
        timezone.localtime(approved_dt).date()
        if timezone.is_aware(approved_dt)
        else approved_dt.date()
    )

    if approved_date > base_deadline:
        return approved_date + timedelta(days=grace_days)
    return base_deadline


def _resolve_entitlement_subsidiary(entitlement: Entitlement) -> Company:
    """Return the subsidiary that generated `entitlement`."""
    if entitlement.distribution_line is None:
        raise DistributionValidationError(
            f"الاستحقاق #{entitlement.pk} لا يرتبط بسطر توزيع شركة فرعية."
        )
    return entitlement.distribution_line.distribution.company_result.budget.subsidiary


@transaction.atomic
def record_entitlement_choice(
    *,
    entitlement: Entitlement,
    withdraw_amount: Decimal,
    reinvest_amount: Decimal,
    decided_by: Any = None,
    decision_ref: str = "",
) -> EntitlementChoice:
    """Record partner choice to withdraw and/or reinvest an entitlement (DATA_MODEL.md §7 & W7)."""
    locked_ent = Entitlement.objects.select_for_update().get(pk=entitlement.pk)
    if locked_ent.amount <= ZERO:
        raise DistributionValidationError("لا يمكن تسجيل اختيار سحب أو إعادة ضخ لاستحقاق غير موجب.")

    w_dec = round_money(Decimal(str(withdraw_amount)))
    r_dec = round_money(Decimal(str(reinvest_amount)))
    if w_dec < ZERO or r_dec < ZERO:
        raise DistributionValidationError("مبالغ الاختيار لا يجوز أن تكون سالبة.")
    if w_dec == ZERO and r_dec == ZERO:
        raise DistributionValidationError("أدخل مبلغاً أكبر من الصفر للسحب أو لإعادة الضخ.")

    paid = get_entitlement_paid_total(locked_ent)
    already_reinvested = get_entitlement_reinvested_total(locked_ent)
    remaining = round_money(locked_ent.amount - paid - already_reinvested)

    if round_money(w_dec + r_dec) > remaining:
        raise EntitlementLimitViolationError(
            f"مجموع السحب ({w_dec}) وإعادة الضخ ({r_dec}) يساوي ({round_money(w_dec + r_dec)}) "
            f"ويتجاوز المتبقي من الاستحقاق ({remaining})."
        )

    decided_by_label = (
        "system" if decided_by == "system" else getattr(decided_by, "username", "admin")
    )
    actor_user = None if decided_by == "system" else decided_by

    choice = EntitlementChoice.objects.create(
        entitlement=locked_ent,
        withdraw_amount=w_dec,
        reinvest_amount=r_dec,
        decided_by=decided_by_label,
    )

    if r_dec > ZERO:
        sub = _resolve_entitlement_subsidiary(locked_ent)
        next_year_start = locked_ent.fiscal_year.end_date + timedelta(days=1)
        record_profit_reinvest(
            participation=locked_ent.participation,
            amount=r_dec,
            source_subsidiary=sub,
            effective_on=next_year_start,
            decision_ref=decision_ref or f"REINVEST-ENT-{locked_ent.pk}",
            source_entitlement_id=locked_ent.pk,
            performed_by=actor_user,
            note=f"إعادة ضخ أرباح من الاستحقاق #{locked_ent.pk}",
        )

    audit(
        actor=actor_user,
        action="record_entitlement_choice",
        obj=choice,
        old=None,
        new={
            "entitlement_id": locked_ent.pk,
            "withdraw_amount": str(w_dec),
            "reinvest_amount": str(r_dec),
            "decided_by": decided_by_label,
        },
        reason="تسجيل اختيار الشريك (سحب / إعادة ضخ)",
        decision_ref=decision_ref,
        effective_on=locked_ent.fiscal_year.end_date + timedelta(days=1),
    )
    return choice


@transaction.atomic
def record_payment(
    *,
    entitlement: Entitlement,
    amount: Decimal,
    paid_on: date,
    method: str = "",
    note: str = "",
    created_by: Any = None,
    decision_ref: str = "",
) -> Payment:
    """Record a full or partial payment against an entitlement."""
    locked_ent = Entitlement.objects.select_for_update().get(pk=entitlement.pk)
    if locked_ent.amount <= ZERO:
        raise DistributionValidationError("لا يمكن تسجيل دفعة على استحقاق غير موجب.")

    amt_dec = round_money(Decimal(str(amount)))
    if amt_dec <= ZERO:
        raise DistributionValidationError("مبلغ الدفعة يجب أن يكون أكبر من الصفر.")

    paid = get_entitlement_paid_total(locked_ent)
    reinvested = get_entitlement_reinvested_total(locked_ent)

    if round_money(paid + reinvested + amt_dec) > locked_ent.amount:
        raise EntitlementLimitViolationError(
            f"مبلغ الدفعة ({amt_dec}) يجعل مجموع المدفوع والمُعاد ضخه "
            f"({paid + reinvested + amt_dec}) يتجاوز الاستحقاق ({locked_ent.amount})."
        )

    payment = Payment.objects.create(
        entitlement=locked_ent,
        amount=amt_dec,
        paid_on=paid_on,
        method=method,
        note=note,
        created_by=created_by,
    )

    audit(
        actor=created_by,
        action="record_payment",
        obj=payment,
        old={"paid_before": str(paid)},
        new={
            "entitlement_id": locked_ent.pk,
            "amount": str(amt_dec),
            "paid_on": paid_on.isoformat(),
            "paid_after": str(round_money(paid + amt_dec)),
        },
        reason=note or "تسجيل دفعة استحقاق",
        decision_ref=decision_ref,
        effective_on=paid_on,
    )
    return payment


@transaction.atomic
def reverse_payment(
    *,
    payment: Payment,
    paid_on: date,
    reason: str,
    created_by: Any = None,
    decision_ref: str = "",
) -> Payment:
    """Reverse a payment by appending a negative Payment row pointing to `reverses`."""
    fresh_payment = (
        Payment.objects.select_for_update(of=("self",))
        .select_related(
            "entitlement__distribution_line__distribution__company_result__budget__subsidiary"
        )
        .get(pk=payment.pk)
    )
    if fresh_payment.entitlement.distribution_line_id is not None:
        sub = _resolve_entitlement_subsidiary(fresh_payment.entitlement)
        if not sub.is_active:
            raise DistributionValidationError(
                f"الشركة '{sub.name}' مؤرشفة ولا يمكن عكس دفعة من استحقاقاتها؛ يرجى إلغاء الأرشفة أولاً."
            )
    if not reason or not reason.strip():
        raise DistributionValidationError("سبب عكس الدفعة إلزامي.")
    if fresh_payment.amount <= ZERO or fresh_payment.reverses_id is not None:
        raise DistributionValidationError("لا يمكن عكس سجل عكسي أو دفعة غير موجبة.")
    if Payment.objects.filter(reverses=fresh_payment).exists():
        raise DistributionValidationError("هذه الدفعة تم عكسها مسبقاً.")

    reversal = Payment.objects.create(
        entitlement=fresh_payment.entitlement,
        amount=round_money(-fresh_payment.amount),
        paid_on=paid_on,
        method=fresh_payment.method,
        note=reason.strip(),
        reverses=fresh_payment,
        created_by=created_by,
    )
    audit(
        actor=created_by,
        action="reverse_payment",
        obj=reversal,
        old={
            "reversed_payment_id": fresh_payment.pk,
            "original_amount": str(fresh_payment.amount),
        },
        new={
            "id": reversal.pk,
            "amount": str(reversal.amount),
            "paid_on": paid_on.isoformat(),
        },
        reason=reason.strip(),
        decision_ref=decision_ref,
        effective_on=paid_on,
    )
    return reversal


@transaction.atomic
def process_withdraw_deadlines(*, as_of: date) -> list[CapitalOperation]:
    """Idempotently auto-reinvest remaining entitlement balances whose deadline <= `as_of`."""
    entitlements = list(
        Entitlement.objects.select_for_update(of=("self",))
        .select_related(
            "fiscal_year",
            "participation",
            "distribution_line__distribution__company_result__budget__subsidiary",
        )
        .filter(kind=Entitlement.Kind.NORMAL, amount__gt=ZERO)
        .order_by("id")
    )

    created_ops: list[CapitalOperation] = []
    entered_dt = timezone.make_aware(datetime(as_of.year, as_of.month, as_of.day, 12, 0, 0))

    for ent in entitlements:
        remaining = get_entitlement_remaining_balance(ent)
        if remaining <= ZERO:
            continue

        deadline = compute_withdraw_deadline_for_entitlement(ent)
        if as_of < deadline:
            continue

        sub = _resolve_entitlement_subsidiary(ent)
        next_year_start = ent.fiscal_year.end_date + timedelta(days=1)

        EntitlementChoice.objects.create(
            entitlement=ent,
            withdraw_amount=ZERO,
            reinvest_amount=remaining,
            decided_by="system",
        )
        op = record_profit_reinvest(
            participation=ent.participation,
            amount=remaining,
            source_subsidiary=sub,
            effective_on=next_year_start,
            decision_ref=f"AUTO-REINVEST-ENT-{ent.pk}",
            source_entitlement_id=ent.pk,
            performed_by=None,
            note=f"إعادة ضخ تلقائية بعد حلول موعد السحب ({deadline.isoformat()})",
            entered_at=entered_dt,
        )
        created_ops.append(op)

    return created_ops


def compute_unpaid_entitlements_for_budget(
    subsidiary: Company,
    fiscal_year: FiscalYear,
) -> Decimal:
    """Compute derived 'ديون مختلفة' component for `subsidiary` in `fiscal_year`.

    Includes unpaid/unreinvested balances of approved entitlements from prior fiscal years
    that have not yet been reinvested or paid.
    """
    prior_entitlements = Entitlement.objects.select_related(
        "fiscal_year",
        "distribution_line__distribution__company_result__budget",
    ).filter(
        kind=Entitlement.Kind.NORMAL,
        amount__gt=ZERO,
        fiscal_year__end_date__lt=fiscal_year.start_date,
        distribution_line__distribution__company_result__budget__subsidiary=subsidiary,
    )

    total_unpaid = ZERO
    for ent in prior_entitlements:
        rem = get_entitlement_remaining_balance(ent)
        if rem > ZERO:
            total_unpaid = round_money(total_unpaid + rem)

    return total_unpaid


# Register provider so Budget derived line 'debts_misc_derived' works automatically
register_unpaid_entitlements_provider(compute_unpaid_entitlements_for_budget)
