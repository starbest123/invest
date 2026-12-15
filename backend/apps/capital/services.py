"""Capital services and derived balance queries (DATA_MODEL.md §4 & spec.md §6)."""

from collections.abc import Sequence
from datetime import date, datetime
from decimal import Decimal
from typing import Any

from django.db import transaction
from django.db.models import Sum
from django.utils import timezone

from apps.companies.models import Company, Participation
from apps.core.services import audit
from calc.rounding import distribute_rounded, round_money
from calc.time_weight import CapitalMovementItem, PoolWeightResult, compute_pool_weights

from .exceptions import CapitalBalanceViolationError, CapitalValidationError
from .models import (
    AllocationMovement,
    CapitalMovement,
    CapitalOperation,
    allow_capital_writes,
)

ZERO = Decimal("0.00")


def _validate_subsidiary(company: Company) -> None:
    if company.type != Company.CompanyType.SUBSIDIARY:
        raise CapitalValidationError(
            f"الشركة '{company.name}' ليست شركة فرعية؛ التخصيص يكون للشركات الفرعية فقط."
        )


def _validate_active_subsidiary(company: Company) -> None:
    _validate_subsidiary(company)
    if not company.is_active:
        raise CapitalValidationError(
            f"الشركة '{company.name}' مؤرشفة ولا يمكن الإيداع أو التخصيص أو إعادة الضخ إليها."
        )


def _validate_money_participation(participation: Participation) -> None:
    if participation.kind == Participation.Kind.EFFORT_ONLY:
        raise CapitalValidationError(
            f"المشاركة #{participation.pk} من نوع 'effort_only' ولا يجوز تسجيل حركة رأسمالية لها."
        )


def _ensure_not_in_approved_fiscal_year(effective_on: date) -> None:
    """Block any capital movement whose `effective_on` falls inside an approved fiscal year."""
    from apps.budgets.models import Budget
    from apps.distributions.models import Distribution
    from apps.zakat.models import ZakatCalculation

    approved_budget = (
        Budget.objects.select_related("fiscal_year")
        .filter(
            status__in=[Budget.Status.APPROVED, Budget.Status.SUPERSEDED],
            fiscal_year__start_date__lte=effective_on,
            fiscal_year__end_date__gte=effective_on,
        )
        .first()
    )
    if approved_budget is not None:
        fy = approved_budget.fiscal_year
        raise CapitalValidationError(
            f"لا يجوز تسجيل حركة رأسمالية أو تخصيص بتاريخ ({effective_on.isoformat()}) "
            f"لأنه يقع داخل السنة التجارية المعتمدة ({fy.label})."
        )

    approved_dist = (
        Distribution.objects.select_related("company_result__budget__fiscal_year")
        .filter(
            status=Distribution.Status.APPROVED,
            company_result__budget__fiscal_year__start_date__lte=effective_on,
            company_result__budget__fiscal_year__end_date__gte=effective_on,
        )
        .first()
    )
    if approved_dist is not None:
        fy = approved_dist.company_result.budget.fiscal_year
        raise CapitalValidationError(
            f"لا يجوز تسجيل حركة رأسمالية أو تخصيص بتاريخ ({effective_on.isoformat()}) "
            f"لأنه يقع داخل السنة التجارية المعتمدة ({fy.label})."
        )

    approved_zakat = (
        ZakatCalculation.objects.select_related("fiscal_year")
        .filter(
            status=ZakatCalculation.Status.APPROVED,
            fiscal_year__start_date__lte=effective_on,
            fiscal_year__end_date__gte=effective_on,
        )
        .first()
    )
    if approved_zakat is not None:
        fy = approved_zakat.fiscal_year
        raise CapitalValidationError(
            f"لا يجوز تسجيل حركة رأسمالية أو تخصيص بتاريخ ({effective_on.isoformat()}) "
            f"لأنه يقع داخل السنة التجارية المعتمدة ({fy.label})."
        )


def get_pool_balance(*, as_of: date | None = None) -> Decimal:
    """Return derived total capital pool balance in the parent company up to `as_of`."""
    qs = CapitalMovement.objects.all()
    if as_of is not None:
        qs = qs.filter(effective_on__lte=as_of)
    total = qs.aggregate(s=Sum("amount"))["s"] or ZERO
    return round_money(total)


def get_total_allocated_balance(*, as_of: date | None = None) -> Decimal:
    """Return derived total allocated capital across all subsidiaries up to `as_of`."""
    qs = AllocationMovement.objects.all()
    if as_of is not None:
        qs = qs.filter(effective_on__lte=as_of)
    total = qs.aggregate(s=Sum("amount"))["s"] or ZERO
    return round_money(total)


def get_total_unallocated_balance(*, as_of: date | None = None) -> Decimal:
    """Return derived total unallocated capital held in the parent company pool up to `as_of`."""
    return round_money(
        get_pool_balance(as_of=as_of) - get_total_allocated_balance(as_of=as_of)
    )


def get_participant_balance(
    participation: Participation,
    *,
    as_of: date | None = None,
) -> Decimal:
    """Return derived total capital balance (allocated + unallocated) for a participation."""
    qs = CapitalMovement.objects.filter(participation=participation)
    if as_of is not None:
        qs = qs.filter(effective_on__lte=as_of)
    total = qs.aggregate(s=Sum("amount"))["s"] or ZERO
    return round_money(total)


def get_participant_allocated_balance(
    participation: Participation,
    *,
    as_of: date | None = None,
) -> Decimal:
    """Return derived allocated capital balance across all subsidiaries for a participation."""
    qs = AllocationMovement.objects.filter(participation=participation)
    if as_of is not None:
        qs = qs.filter(effective_on__lte=as_of)
    total = qs.aggregate(s=Sum("amount"))["s"] or ZERO
    return round_money(total)


def get_participant_unallocated_balance(
    participation: Participation,
    *,
    as_of: date | None = None,
) -> Decimal:
    """Return derived unallocated capital balance in the parent pool for a participation."""
    return round_money(
        get_participant_balance(participation, as_of=as_of)
        - get_participant_allocated_balance(participation, as_of=as_of)
    )


def get_participant_subsidiary_balance(
    participation: Participation,
    subsidiary: Company,
    *,
    as_of: date | None = None,
) -> Decimal:
    """Return derived allocated balance for a specific participation in a specific subsidiary."""
    _validate_subsidiary(subsidiary)
    qs = AllocationMovement.objects.filter(
        participation=participation,
        subsidiary=subsidiary,
    )
    if as_of is not None:
        qs = qs.filter(effective_on__lte=as_of)
    total = qs.aggregate(s=Sum("amount"))["s"] or ZERO
    return round_money(total)


def get_subsidiary_allocation_balance(
    subsidiary: Company,
    *,
    as_of: date | None = None,
) -> Decimal:
    """Return derived allocated capital balance for a single subsidiary up to `as_of`."""
    _validate_subsidiary(subsidiary)
    qs = AllocationMovement.objects.filter(subsidiary=subsidiary)
    if as_of is not None:
        qs = qs.filter(effective_on__lte=as_of)
    total = qs.aggregate(s=Sum("amount"))["s"] or ZERO
    return round_money(total)


def _get_participant_checkpoints(
    participation: Participation,
    effective_on: date,
) -> list[date]:
    """Return sorted unique checkpoint dates >= `effective_on` for a participant."""
    cap_dates = set(
        CapitalMovement.objects.filter(
            participation=participation,
            effective_on__gte=effective_on,
        ).values_list("effective_on", flat=True)
    )
    alloc_dates = set(
        AllocationMovement.objects.filter(
            participation=participation,
            effective_on__gte=effective_on,
        ).values_list("effective_on", flat=True)
    )
    return sorted({effective_on, *cap_dates, *alloc_dates})


def _get_subsidiary_checkpoints(
    subsidiary: Company,
    effective_on: date,
) -> list[date]:
    """Return sorted unique checkpoint dates >= `effective_on` for a subsidiary."""
    alloc_dates = set(
        AllocationMovement.objects.filter(
            subsidiary=subsidiary,
            effective_on__gte=effective_on,
        ).values_list("effective_on", flat=True)
    )
    return sorted({effective_on, *alloc_dates})


def _validate_chronological_unallocated_reduction(
    *,
    participation: Participation,
    effective_on: date,
    reduction_amount: Decimal,
    action_label: str,
) -> None:
    """Verify participant's unallocated balance is >= `reduction_amount` on `effective_on` and all subsequent dates."""
    for d in _get_participant_checkpoints(participation, effective_on):
        avail = get_participant_unallocated_balance(participation, as_of=d)
        if reduction_amount > avail:
            if d == effective_on:
                raise CapitalValidationError(
                    f"مبلغ {action_label} ({reduction_amount}) يتجاوز الرصيد غير المخصص المتاح للمستثمر "
                    f"بتاريخ {d.isoformat()} ({avail})."
                )
            raise CapitalValidationError(
                f"مبلغ {action_label} ({reduction_amount}) بتاريخ {effective_on.isoformat()} يجعل الرصيد غير المخصص "
                f"للمستثمر سالباً في تاريخ لاحق ({d.isoformat()}: المتاح {avail})."
            )


def _validate_chronological_subsidiary_reduction(
    *,
    subsidiary: Company,
    effective_on: date,
    reduction_amount: Decimal,
    action_label: str,
    participation: Participation | None = None,
) -> None:
    """Verify subsidiary (and optional participant-in-subsidiary) balance is >= `reduction_amount` for all t >= `effective_on`."""
    for d in _get_subsidiary_checkpoints(subsidiary, effective_on):
        sub_avail = get_subsidiary_allocation_balance(subsidiary, as_of=d)
        if reduction_amount > sub_avail:
            if d == effective_on:
                raise CapitalValidationError(
                    f"مبلغ {action_label} ({reduction_amount}) يتجاوز رأس المال المخصص للفرعية "
                    f"'{subsidiary.name}' بتاريخ {d.isoformat()} ({sub_avail})."
                )
            raise CapitalValidationError(
                f"مبلغ {action_label} ({reduction_amount}) بتاريخ {effective_on.isoformat()} يجعل رأس مال الفرعية "
                f"'{subsidiary.name}' سالباً في تاريخ لاحق ({d.isoformat()}: المتاح {sub_avail})."
            )

    if participation is not None:
        has_tracked = AllocationMovement.objects.filter(
            subsidiary=subsidiary,
            participation__isnull=False,
        ).exists()
        if has_tracked:
            for d in _get_participant_checkpoints(participation, effective_on):
                part_sub_avail = get_participant_subsidiary_balance(
                    participation,
                    subsidiary,
                    as_of=d,
                )
                if reduction_amount > part_sub_avail:
                    if d == effective_on:
                        raise CapitalValidationError(
                            f"مبلغ {action_label} ({reduction_amount}) يتجاوز رصيد المستثمر المخصص في الفرعية "
                            f"'{subsidiary.name}' بتاريخ {d.isoformat()} ({part_sub_avail})."
                        )
                    raise CapitalValidationError(
                        f"مبلغ {action_label} ({reduction_amount}) بتاريخ {effective_on.isoformat()} يجعل رصيد المستثمر "
                        f"المخصص في الفرعية '{subsidiary.name}' سالباً في تاريخ لاحق ({d.isoformat()}: المتاح {part_sub_avail})."
                    )


def get_pool_weights_for_year(
    *,
    year_start: date,
    year_end: date,
) -> PoolWeightResult:
    """Compute time-weighted capital and pool ratios for [year_start, year_end].

    Time-weighting starts from the day capital is allocated to a subsidiary (`AllocationMovement.effective_on`).
    Unallocated capital in the parent pool has zero weight in subsidiary profit/loss distributions.
    """
    alloc_rows = list(
        AllocationMovement.objects.filter(
            effective_on__lte=year_end,
            participation__isnull=False,
        ).order_by("effective_on", "id")
    )
    items = [
        CapitalMovementItem(
            participation_id=r.participation_id,  # type: ignore[arg-type]
            amount=r.amount,
            effective_on=r.effective_on,
        )
        for r in alloc_rows
    ]
    return compute_pool_weights(
        movements=items,
        year_start=year_start,
        year_end=year_end,
    )


def verify_operation_balance(
    operation: CapitalOperation,
    *,
    op_cap: Decimal | None = None,
    op_alloc: Decimal | None = None,
) -> None:
    """Verify per-operation movement invariants for a single `CapitalOperation`."""
    if op_cap is None:
        op_cap = round_money(
            operation.capital_movements.aggregate(s=Sum("amount"))["s"] or ZERO
        )
    if op_alloc is None:
        op_alloc = round_money(
            operation.allocation_movements.aggregate(s=Sum("amount"))["s"] or ZERO
        )
    if operation.kind in {
        CapitalOperation.Kind.OPENING_BALANCE,
        CapitalOperation.Kind.PROFIT_REINVEST,
        CapitalOperation.Kind.LOSS_REDUCTION,
    }:
        if op_cap != op_alloc:
            raise CapitalBalanceViolationError(
                f"العملية الرأسمالية #{operation.pk} ({operation.kind}) غير متوازنة: "
                f"حركات الأم ({op_cap}) ≠ تخصيصات الفرعيات ({op_alloc})."
            )
    elif operation.kind == CapitalOperation.Kind.REALLOCATION:
        if op_cap != ZERO or op_alloc != ZERO:
            raise CapitalBalanceViolationError(
                f"عملية إعادة التخصيص #{operation.pk} غير متوازنة: "
                f"صافي حركات الأم ({op_cap}) وصافي التخصيصات ({op_alloc}) يجب أن يساويا صفراً."
            )
    elif operation.kind in {
        CapitalOperation.Kind.INITIAL,
        CapitalOperation.Kind.ADDITION,
    }:
        if op_cap <= ZERO or op_alloc < ZERO or op_alloc > op_cap:
            raise CapitalBalanceViolationError(
                f"عملية الإيداع #{operation.pk} غير صالحة: المخصص ({op_alloc}) يتجاوز المودع ({op_cap})."
            )
    elif operation.kind == CapitalOperation.Kind.ALLOCATION:
        if op_cap != ZERO or op_alloc <= ZERO:
            raise CapitalBalanceViolationError(
                f"عملية التخصيص #{operation.pk} غير صالحة: حركات الأم ({op_cap}) والتخصيص ({op_alloc})."
            )
    elif operation.kind in {
        CapitalOperation.Kind.WITHDRAWAL,
        CapitalOperation.Kind.REDUCTION,
    }:
        if op_cap >= ZERO or op_alloc not in {ZERO, op_cap}:
            raise CapitalBalanceViolationError(
                f"عملية السحب #{operation.pk} غير متوازنة: حركات الأم ({op_cap}) والتخصيص ({op_alloc})."
            )
    elif operation.kind == CapitalOperation.Kind.RETURN_TO_PARENT:
        if op_cap != ZERO or op_alloc >= ZERO:
            raise CapitalBalanceViolationError(
                f"عملية الإرجاع إلى الأم #{operation.pk} غير صالحة: "
                f"حركات الأم ({op_cap}) والتخصيصات ({op_alloc})."
            )


def verify_capital_balance(*, operation: CapitalOperation | None = None) -> None:
    """Verify capital invariants globally and for `operation`:

    1. Pool Total == Total Allocated + Total Unallocated, with Total Unallocated >= 0.
    2. For every participant: Participant Capital == Participant Allocated + Participant Unallocated, with Unallocated >= 0.
    3. For every subsidiary: Subsidiary Allocated >= 0, and if participant-tagged allocations exist, every participant's balance in that subsidiary >= 0.
    """
    if operation is not None:
        verify_operation_balance(operation)

    cap_by_part = {
        row["participation_id"]: round_money(row["s"] or ZERO)
        for row in CapitalMovement.objects.values("participation_id").annotate(s=Sum("amount"))
    }
    alloc_by_part: dict[int | None, Decimal] = {}
    for row in AllocationMovement.objects.values("participation_id").annotate(s=Sum("amount")):
        alloc_by_part[row["participation_id"]] = round_money(row["s"] or ZERO)

    pool_total = round_money(sum(cap_by_part.values(), ZERO))
    alloc_total = round_money(sum(alloc_by_part.values(), ZERO))
    unalloc_total = round_money(pool_total - alloc_total)
    if unalloc_total < ZERO:
        raise CapitalBalanceViolationError(
            f"انكسر توازن رأس المال العام: مجموع التخصيصات ({alloc_total}) "
            f"يتجاوز إجمالي رأس المال في الشركة الأم ({pool_total})؛ غير المخصص = ({unalloc_total})."
        )

    part_ids = sorted(set(cap_by_part.keys()) | {pid for pid in alloc_by_part.keys() if pid is not None})
    for pid in part_ids:
        p_cap = cap_by_part.get(pid, ZERO)
        p_alloc = alloc_by_part.get(pid, ZERO)
        p_unalloc = round_money(p_cap - p_alloc)
        if p_cap < ZERO:
            raise CapitalBalanceViolationError(
                f"رصيد رأس مال المشارك #{pid} سالب ({p_cap})."
            )
        if p_unalloc < ZERO:
            raise CapitalBalanceViolationError(
                f"الرصيد غير المخصص للمشارك #{pid} سالب ({p_unalloc}): "
                f"رأس المال ({p_cap}) < المخصص للفرعيات ({p_alloc})."
            )

    subs_by_id = {
        sub.pk: sub
        for sub in Company.objects.filter(type=Company.CompanyType.SUBSIDIARY).order_by("id")
    }
    alloc_by_sub = {
        row["subsidiary_id"]: round_money(row["s"] or ZERO)
        for row in AllocationMovement.objects.values("subsidiary_id").annotate(s=Sum("amount"))
    }
    for sub_id, sub in subs_by_id.items():
        sub_bal = alloc_by_sub.get(sub_id, ZERO)
        if sub_bal < ZERO:
            raise CapitalBalanceViolationError(
                f"رأس المال المخصص للفرعية '{sub.name}' سالب ({sub_bal})."
            )

    sub_part_sums = (
        AllocationMovement.objects.filter(participation__isnull=False)
        .values("subsidiary_id", "participation_id")
        .annotate(s=Sum("amount"))
    )
    for row in sub_part_sums:
        bal = round_money(row["s"] or ZERO)
        if bal < ZERO:
            sub = subs_by_id.get(row["subsidiary_id"])
            sub_name = sub.name if sub is not None else str(row["subsidiary_id"])
            raise CapitalBalanceViolationError(
                f"رصيد المشارك #{row['participation_id']} في الفرعية '{sub_name}' سالب ({bal})."
            )


def _normalize_allocation_tuple(
    item: tuple[Any, ...],
    default_participation: Participation | None = None,
    default_source_cm: CapitalMovement | None = None,
) -> tuple[Company, Decimal, Participation | None, CapitalMovement | None]:
    if len(item) == 2:
        sub, amt = item
        return sub, amt, default_participation, default_source_cm
    if len(item) == 3:
        sub, amt, part = item
        return sub, amt, part, default_source_cm
    if len(item) == 4:
        sub, amt, part, src_cm = item
        return sub, amt, part, src_cm
    raise CapitalValidationError("صيغة سطر التخصيص غير صالحة.")


def _execute_capital_operation(
    *,
    kind: str,
    effective_on: date,
    decision_ref: str,
    capital_lines: Sequence[tuple[Participation, Decimal, int | None]],
    allocation_lines: Sequence[tuple[Any, ...]],
    performed_by: Any = None,
    note: str = "",
    entered_at: datetime | None = None,
) -> CapitalOperation:
    """Internal atomic executor creating CapitalOperation + movements + audit_log."""
    _ensure_not_in_approved_fiscal_year(effective_on)

    with transaction.atomic(), allow_capital_writes():
        op_kwargs: dict[str, Any] = {
            "kind": kind,
            "effective_on": effective_on,
            "decision_ref": decision_ref,
            "performed_by": performed_by,
            "note": note,
        }
        if entered_at is not None:
            op_kwargs["entered_at"] = entered_at

        op = CapitalOperation.objects.create(**op_kwargs)

        created_cap: list[CapitalMovement] = []
        for part, amt, source_ent_id in capital_lines:
            _validate_money_participation(part)
            amt_dec = round_money(Decimal(str(amt)))
            if amt_dec == ZERO:
                raise CapitalValidationError("قيمة الحركة الرأسمالية لا يجوز أن تساوي صفراً.")
            cm = CapitalMovement.objects.create(
                operation=op,
                participation=part,
                amount=amt_dec,
                effective_on=effective_on,
                source_entitlement_id=source_ent_id,
            )
            created_cap.append(cm)

        default_part = created_cap[0].participation if len(created_cap) == 1 else None
        default_cm = created_cap[0] if len(created_cap) == 1 else None

        created_alloc: list[AllocationMovement] = []
        for raw_line in allocation_lines:
            sub, amt, line_part, line_cm = _normalize_allocation_tuple(
                raw_line,
                default_participation=default_part,
                default_source_cm=default_cm,
            )
            if line_part is None:
                raise CapitalValidationError(
                    "لا يمكن إنشاء حركة تخصيص دون تحديد مشارك."
                )
            _validate_subsidiary(sub)
            if line_part is not None:
                _validate_money_participation(line_part)
            amt_dec = round_money(Decimal(str(amt)))
            if amt_dec == ZERO:
                raise CapitalValidationError("قيمة حركة التخصيص لا يجوز أن تساوي صفراً.")
            am = AllocationMovement.objects.create(
                operation=op,
                subsidiary=sub,
                participation=line_part,
                source_capital_movement=line_cm,
                amount=amt_dec,
                effective_on=effective_on,
            )
            created_alloc.append(am)

        verify_capital_balance(operation=op)

        audit(
            actor=performed_by,
            action=f"capital_{kind}",
            obj=op,
            old=None,
            new={
                "kind": kind,
                "effective_on": effective_on.isoformat(),
                "entered_at": op.entered_at.isoformat(),
                "capital_movements": [
                    {
                        "id": c.pk,
                        "participation_id": c.participation_id,
                        "amount": str(c.amount),
                        "source_entitlement_id": c.source_entitlement_id,
                    }
                    for c in created_cap
                ],
                "allocation_movements": [
                    {
                        "id": a.pk,
                        "subsidiary_id": a.subsidiary_id,
                        "participation_id": a.participation_id,
                        "source_capital_movement_id": a.source_capital_movement_id,
                        "amount": str(a.amount),
                    }
                    for a in created_alloc
                ],
            },
            reason=note or f"عملية رأسمالية ({kind})",
            decision_ref=decision_ref,
            effective_on=effective_on,
        )
        return op


def _lock_capital_entities(
    *,
    subsidiary_ids: Sequence[int] = (),
    participation_ids: Sequence[int] = (),
) -> None:
    """Acquire deterministic PostgreSQL row locks (Company then Participation) inside atomic()."""
    unique_sub_ids = sorted({int(sid) for sid in subsidiary_ids if sid is not None})
    if unique_sub_ids:
        list(Company.objects.select_for_update().filter(pk__in=unique_sub_ids).order_by("pk"))
    unique_part_ids = sorted({int(pid) for pid in participation_ids if pid is not None})
    if unique_part_ids:
        list(
            Participation.objects.select_for_update()
            .filter(pk__in=unique_part_ids)
            .order_by("pk")
        )


@transaction.atomic
def add_capital(
    *,
    participation: Participation,
    amount: Decimal,
    effective_on: date,
    allocations: Sequence[tuple[Company, Decimal]] | None = None,
    decision_ref: str,
    performed_by: Any = None,
    note: str = "",
    kind: str = CapitalOperation.Kind.ADDITION,
) -> CapitalOperation:
    """Record a capital deposit in the parent company pool, with optional immediate subsidiary allocations."""
    alloc_list = list(allocations or [])
    _lock_capital_entities(
        subsidiary_ids=[sub.pk for sub, _ in alloc_list],
        participation_ids=[participation.pk],
    )
    amt_dec = round_money(Decimal(str(amount)))
    if amt_dec <= ZERO:
        raise CapitalValidationError("مبلغ الإضافة الرأسمالية يجب أن يكون موجباً.")

    alloc_sum = ZERO
    normalized_allocs: list[tuple[Company, Decimal, Participation]] = []
    for sub, sub_amt in alloc_list:
        _validate_active_subsidiary(sub)
        sub_amt_dec = round_money(Decimal(str(sub_amt)))
        if sub_amt_dec <= ZERO:
            raise CapitalValidationError("مبلغ التخصيص في عملية الإضافة يجب أن يكون موجباً.")
        alloc_sum = round_money(alloc_sum + sub_amt_dec)
        normalized_allocs.append((sub, sub_amt_dec, participation))

    if alloc_sum > amt_dec:
        raise CapitalBalanceViolationError(
            f"مجموع التخصيصات ({alloc_sum}) يتجاوز مبلغ الإيداع الرأسمالي ({amt_dec})."
        )

    # If backdated deposit leaves unallocated amount, check if any future operations depend on it
    # (adding positive unallocated balance never violates future checkpoints unless net unallocated < 0,
    # which verify_capital_balance checks).
    return _execute_capital_operation(
        kind=kind,
        effective_on=effective_on,
        decision_ref=decision_ref,
        capital_lines=[(participation, amt_dec, None)],
        allocation_lines=normalized_allocs,
        performed_by=performed_by,
        note=note or ("إيداع رأس مال في صندوق الشركة الأم" if not normalized_allocs else ""),
    )


@transaction.atomic
def allocate_capital(
    *,
    participation: Participation,
    allocations: Sequence[tuple[Company, Decimal]],
    effective_on: date,
    decision_ref: str,
    source_capital_movement: CapitalMovement | None = None,
    performed_by: Any = None,
    note: str = "",
) -> CapitalOperation:
    """Allocate unallocated parent pool capital of `participation` to one or more subsidiaries."""
    _validate_money_participation(participation)
    alloc_list = list(allocations)
    if not alloc_list:
        raise CapitalValidationError("يجب تحديد شركة فرعية واحدة على الأقل للتخصيص.")
    _lock_capital_entities(
        subsidiary_ids=[sub.pk for sub, _ in alloc_list],
        participation_ids=[participation.pk],
    )

    if source_capital_movement is not None:
        if source_capital_movement.participation_id != participation.pk:
            raise CapitalValidationError("حركة الإيداع المصدر لا تخص المستثمر المحدد.")
        if effective_on < source_capital_movement.effective_on:
            raise CapitalValidationError(
                f"تاريخ التخصيص ({effective_on.isoformat()}) لا يجوز أن يسبق تاريخ الإيداع "
                f"({source_capital_movement.effective_on.isoformat()})."
            )

    total_to_allocate = ZERO
    alloc_lines: list[tuple[Company, Decimal, Participation, CapitalMovement | None]] = []
    for sub, sub_amt in alloc_list:
        _validate_active_subsidiary(sub)
        amt_dec = round_money(Decimal(str(sub_amt)))
        if amt_dec <= ZERO:
            raise CapitalValidationError("مبلغ التخصيص لكل شركة فرعية يجب أن يكون أكبر من الصفر.")
        total_to_allocate = round_money(total_to_allocate + amt_dec)
        alloc_lines.append((sub, amt_dec, participation, source_capital_movement))

    _validate_chronological_unallocated_reduction(
        participation=participation,
        effective_on=effective_on,
        reduction_amount=total_to_allocate,
        action_label="التخصيص",
    )

    return _execute_capital_operation(
        kind=CapitalOperation.Kind.ALLOCATION,
        effective_on=effective_on,
        decision_ref=decision_ref,
        capital_lines=[],
        allocation_lines=alloc_lines,
        performed_by=performed_by,
        note=note or "تخصيص رأس مال من صندوق الشركة الأم للفرعيات",
    )


@transaction.atomic
def withdraw_capital(
    *,
    participation: Participation,
    amount: Decimal,
    from_subsidiary: Company | None = None,
    effective_on: date,
    decision_ref: str,
    performed_by: Any = None,
    note: str = "",
    kind: str = CapitalOperation.Kind.WITHDRAWAL,
) -> CapitalOperation:
    """Record a capital withdrawal either from the unallocated parent pool (`from_subsidiary=None`)
    or from a specific subsidiary (`from_subsidiary=Company`).
    """
    _lock_capital_entities(
        subsidiary_ids=[from_subsidiary.pk] if from_subsidiary is not None else (),
        participation_ids=[participation.pk],
    )
    amt_dec = round_money(Decimal(str(amount)))
    if amt_dec <= ZERO:
        raise CapitalValidationError("مبلغ السحب يجب أن يكون موجباً (يُسجَّل سالباً تلقائياً).")

    for d in _get_participant_checkpoints(participation, effective_on):
        part_bal = get_participant_balance(participation, as_of=d)
        if amt_dec > part_bal:
            raise CapitalValidationError(
                f"مبلغ السحب ({amt_dec}) يتجاوز رصيد المشارك بتاريخ {d.isoformat()} ({part_bal})."
            )

    if from_subsidiary is None:
        _validate_chronological_unallocated_reduction(
            participation=participation,
            effective_on=effective_on,
            reduction_amount=amt_dec,
            action_label="السحب من الرصيد غير المخصص",
        )
        alloc_lines: list[tuple[Any, ...]] = []
        default_note = "سحب رأس مال من الرصيد غير المخصص في صندوق الشركة الأم"
    else:
        _validate_chronological_subsidiary_reduction(
            subsidiary=from_subsidiary,
            effective_on=effective_on,
            reduction_amount=amt_dec,
            action_label="السحب",
            participation=participation,
        )
        alloc_lines = [(from_subsidiary, -amt_dec, participation, None)]
        default_note = f"سحب رأس مال من الفرعية {from_subsidiary.name}"

    return _execute_capital_operation(
        kind=kind,
        effective_on=effective_on,
        decision_ref=decision_ref,
        capital_lines=[(participation, -amt_dec, None)],
        allocation_lines=alloc_lines,
        performed_by=performed_by,
        note=note or default_note,
    )


@transaction.atomic
def reallocate(
    *,
    from_subsidiary: Company,
    to_subsidiary: Company,
    amount: Decimal,
    effective_on: date,
    decision_ref: str,
    participation: Participation | None = None,
    performed_by: Any = None,
    note: str = "",
) -> CapitalOperation:
    """Reallocate capital between two subsidiaries (preserving per-investor tracking)."""
    _lock_capital_entities(
        subsidiary_ids=[from_subsidiary.pk, to_subsidiary.pk],
        participation_ids=[participation.pk] if participation is not None else (),
    )
    _validate_subsidiary(from_subsidiary)
    _validate_active_subsidiary(to_subsidiary)
    if from_subsidiary.pk == to_subsidiary.pk:
        raise CapitalValidationError("لا يمكن إعادة التخصيص من الشركة الفرعية إلى نفسها.")

    amt_dec = round_money(Decimal(str(amount)))
    if amt_dec <= ZERO:
        raise CapitalValidationError("مبلغ إعادة التخصيص يجب أن يكون موجباً.")

    _validate_chronological_subsidiary_reduction(
        subsidiary=from_subsidiary,
        effective_on=effective_on,
        reduction_amount=amt_dec,
        action_label="إعادة التخصيص",
        participation=participation,
    )

    alloc_lines: list[tuple[Company, Decimal, Participation | None, None]] = []
    if participation is not None:
        alloc_lines.append((from_subsidiary, -amt_dec, participation, None))
        alloc_lines.append((to_subsidiary, amt_dec, participation, None))
    else:
        # Proportional split across participants with positive balance in `from_subsidiary` as of `effective_on`
        part_rows = list(
            AllocationMovement.objects.filter(
                subsidiary=from_subsidiary,
                effective_on__lte=effective_on,
                participation__isnull=False,
            )
            .values("participation_id")
            .annotate(s=Sum("amount"))
            .order_by("participation_id")
        )
        positive_parts: list[tuple[int, Decimal]] = [
            (int(r["participation_id"]), round_money(r["s"] or ZERO))
            for r in part_rows
            if round_money(r["s"] or ZERO) > ZERO
        ]
        total_tracked = round_money(sum((b for _, b in positive_parts), ZERO))

        if positive_parts and total_tracked >= amt_dec:
            part_objs = {
                p.pk: p
                for p in Participation.objects.filter(
                    pk__in=[pid for pid, _ in positive_parts]
                )
            }
            raw_shares = [
                (Decimal(amt_dec) * Decimal(bal)) / Decimal(total_tracked)
                for _, bal in positive_parts
            ]
            tie_ids = [pid for pid, _ in positive_parts]
            rounded_shares = distribute_rounded(amt_dec, raw_shares, tie_ids)

            for (pid, _), share in zip(positive_parts, rounded_shares, strict=True):
                if share > ZERO:
                    p_obj = part_objs[pid]
                    _validate_chronological_subsidiary_reduction(
                        subsidiary=from_subsidiary,
                        effective_on=effective_on,
                        reduction_amount=share,
                        action_label="إعادة التخصيص",
                        participation=p_obj,
                    )
                    alloc_lines.append((from_subsidiary, -share, p_obj, None))
                    alloc_lines.append((to_subsidiary, share, p_obj, None))
        else:
            raise CapitalValidationError(
                "لا يمكن إنشاء حركة تخصيص دون تحديد مشارك."
            )

    return _execute_capital_operation(
        kind=CapitalOperation.Kind.REALLOCATION,
        effective_on=effective_on,
        decision_ref=decision_ref,
        capital_lines=[],
        allocation_lines=alloc_lines,
        performed_by=performed_by,
        note=note,
    )


@transaction.atomic
def return_subsidiary_capital_to_parent(
    *,
    subsidiary: Company,
    effective_on: date,
    decision_ref: str,
    performed_by: Any = None,
    note: str = "",
) -> CapitalOperation:
    """Return all allocated capital of `subsidiary` back to the parent unallocated pool atomically."""
    _lock_capital_entities(subsidiary_ids=[subsidiary.pk])
    _validate_subsidiary(subsidiary)
    _ensure_not_in_approved_fiscal_year(effective_on)

    untracked_sum = round_money(
        AllocationMovement.objects.filter(
            subsidiary=subsidiary,
            effective_on__lte=effective_on,
            participation__isnull=True,
        ).aggregate(s=Sum("amount"))["s"]
        or ZERO
    )
    if untracked_sum != ZERO:
        raise CapitalValidationError(
            f"يوجد رصيد مخصّص غير متتبّع للمستثمرين ({untracked_sum}) في الفرعية '{subsidiary.name}' "
            f"بتاريخ {effective_on.isoformat()}؛ لا يمكن تنفيذ الإرجاع الكامل إلى الأم."
        )

    part_rows = list(
        AllocationMovement.objects.filter(
            subsidiary=subsidiary,
            effective_on__lte=effective_on,
            participation__isnull=False,
        )
        .values("participation_id")
        .annotate(s=Sum("amount"))
        .order_by("participation_id")
    )
    positive_parts: list[tuple[int, Decimal]] = [
        (int(r["participation_id"]), round_money(r["s"] or ZERO))
        for r in part_rows
        if round_money(r["s"] or ZERO) > ZERO
    ]
    total_to_return = round_money(sum((bal for _, bal in positive_parts), ZERO))
    if not positive_parts or total_to_return <= ZERO:
        raise CapitalValidationError(
            f"لا يوجد رأس مال مخصّص في الفرعية '{subsidiary.name}' بتاريخ {effective_on.isoformat()} لإرجاعه إلى الأم."
        )

    _validate_chronological_subsidiary_reduction(
        subsidiary=subsidiary,
        effective_on=effective_on,
        reduction_amount=total_to_return,
        action_label="الإرجاع إلى الأم",
    )

    part_objs = {
        p.pk: p
        for p in Participation.objects.filter(
            pk__in=[pid for pid, _ in positive_parts]
        )
    }
    alloc_lines: list[tuple[Company, Decimal, Participation, None]] = []
    for pid, bal in positive_parts:
        p_obj = part_objs[pid]
        _validate_chronological_subsidiary_reduction(
            subsidiary=subsidiary,
            effective_on=effective_on,
            reduction_amount=bal,
            action_label="الإرجاع إلى الأم",
            participation=p_obj,
        )
        alloc_lines.append((subsidiary, -bal, p_obj, None))

    default_note = f"إرجاع كامل رأس المال المخصّص للفرعية {subsidiary.name} إلى صندوق الأم"
    return _execute_capital_operation(
        kind=CapitalOperation.Kind.RETURN_TO_PARENT,
        effective_on=effective_on,
        decision_ref=decision_ref,
        capital_lines=[],
        allocation_lines=alloc_lines,
        performed_by=performed_by,
        note=note or default_note,
    )


@transaction.atomic
def record_loss_reduction(
    *,
    subsidiary: Company,
    effective_on: date,
    investor_reductions: Sequence[tuple[Participation, Decimal]],
    total_loss: Decimal,
    decision_ref: str,
    performed_by: Any = None,
    note: str = "",
) -> CapitalOperation:
    """Record automatic loss reduction on investors and matching reduction on `subsidiary`
    with Internal Pool Offset (`المقاصة الداخلية`) so no investor balance in any subsidiary ever becomes negative.
    """
    _lock_capital_entities(
        subsidiary_ids=[subsidiary.pk],
        participation_ids=[p.pk for p, _ in investor_reductions],
    )
    _validate_subsidiary(subsidiary)
    loss_abs = abs(round_money(Decimal(str(total_loss))))
    if loss_abs <= ZERO:
        raise CapitalValidationError("مبلغ الخسارة لتخفيض رأس المال يجب أن يكون أكبر من الصفر.")
    if not investor_reductions:
        raise CapitalBalanceViolationError("تخفيض الخسارة يتطلب تحديد أنصبة المستثمرين.")

    sub_capital = get_subsidiary_allocation_balance(subsidiary, as_of=effective_on)
    if loss_abs > sub_capital:
        raise CapitalValidationError(
            f"خسارة الفرعية '{subsidiary.name}' ({loss_abs} د.ج) تتجاوز إجمالي رأس مالها المخصص "
            f"({sub_capital} د.ج)؛ تم إيقاف العملية وعدم توزيع الباقي."
        )

    # Sort investor reductions deterministically by participation.pk
    sorted_reductions = sorted(
        [
            (part, abs(round_money(Decimal(str(share)))))
            for part, share in investor_reductions
            if abs(round_money(Decimal(str(share)))) > ZERO
        ],
        key=lambda item: item[0].pk,
    )
    sum_reductions = round_money(sum((s for _, s in sorted_reductions), ZERO))
    if sum_reductions != loss_abs:
        raise CapitalBalanceViolationError(
            f"مجموع أنصبة الخسارة للمستثمرين ({sum_reductions}) ≠ إجمالي خسارة الفرعية ({loss_abs})."
        )

    cap_lines: list[tuple[Participation, Decimal, int | None]] = []
    for part, share_abs in sorted_reductions:
        part_alloc = get_participant_allocated_balance(part, as_of=effective_on)
        if share_abs > part_alloc:
            raise CapitalValidationError(
                f"نصيب المستثمر '{part.person.full_name}' من الخسارة ({share_abs}) يتجاوز إجمالي رأس ماله المخصص ({part_alloc})."
            )
        cap_lines.append((part, -share_abs, None))

    # Build internal pool offset allocation lines so that:
    # 1. Net change on `subsidiary` == -loss_abs
    # 2. Net change on every other subsidiary == 0.00
    # 3. Net change for every investor i across all subsidiaries == -share_i
    # 4. No investor balance in any subsidiary becomes negative.
    all_subs = list(
        Company.objects.filter(type=Company.CompanyType.SUBSIDIARY).order_by("id")
    )
    # Current balance matrix B[part_id][sub_id] as of effective_on
    all_parts_Map: dict[int, Participation] = {p.pk: p for p, _ in sorted_reductions}
    for p_extra in Participation.objects.select_related("person").all().order_by("id"):
        all_parts_Map[p_extra.pk] = p_extra

    bal_matrix: dict[int, dict[int, Decimal]] = {pid: {} for pid in sorted(all_parts_Map)}
    for pid, p_obj in all_parts_Map.items():
        for s_obj in all_subs:
            bal_matrix[pid][s_obj.pk] = get_participant_subsidiary_balance(
                p_obj,
                s_obj,
                as_of=effective_on,
            )

    loss_by_pid: dict[int, Decimal] = {p.pk: s for p, s in sorted_reductions}

    # Step 1: Direct deduction from the losing subsidiary up to each investor's balance in `subsidiary`
    direct_deduction: dict[int, Decimal] = {}
    uncovered_by_pid: dict[int, Decimal] = {}
    for part, share_abs in sorted_reductions:
        pid = part.pk
        avail_in_loss_sub = max(ZERO, bal_matrix[pid].get(subsidiary.pk, ZERO))
        direct = min(share_abs, avail_in_loss_sub)
        direct_deduction[pid] = round_money(direct)
        uncovered_by_pid[pid] = round_money(share_abs - direct_deduction[pid])

    total_uncovered = round_money(sum(uncovered_by_pid.values(), ZERO))

    alloc_lines: list[tuple[Company, Decimal, Participation, None]] = []

    if total_uncovered == ZERO:
        # Every investor had sufficient balance directly in `subsidiary`
        for part, _ in sorted_reductions:
            d_amt = direct_deduction[part.pk]
            if d_amt > ZERO:
                alloc_lines.append((subsidiary, -d_amt, part, None))
    else:
        # Step 2: Deficit investors (uncovered > 0) give up `uncovered[pid]` from their holdings in other subsidiaries
        other_subs = [s for s in all_subs if s.pk != subsidiary.pk]
        # Track how much capital is freed in each other subsidiary `s.pk`
        freed_in_other_sub: dict[int, Decimal] = {s.pk: ZERO for s in other_subs}
        deficit_deductions_by_pid_sub: dict[tuple[int, int], Decimal] = {}

        for part, _ in sorted_reductions:
            pid = part.pk
            uncovered = uncovered_by_pid[pid]
            if uncovered <= ZERO:
                continue
            avail_other_list = [
                (s, max(ZERO, bal_matrix[pid].get(s.pk, ZERO)))
                for s in other_subs
                if max(ZERO, bal_matrix[pid].get(s.pk, ZERO)) > ZERO
            ]
            total_avail_other = round_money(
                sum((amt for _, amt in avail_other_list), ZERO)
            )
            if total_avail_other < uncovered:
                raise CapitalValidationError(
                    f"تعذر إتمام المقاصة الداخلية للمستثمر '{part.person.full_name}': "
                    f"الرصيد المتاح في الفرعيات الأخرى ({total_avail_other}) أقل من الفارق غير المغطى ({uncovered})."
                )
            raw_deductions = [
                (Decimal(uncovered) * Decimal(amt)) / Decimal(total_avail_other)
                for _, amt in avail_other_list
            ]
            tie_sub_ids = [s.pk for s, _ in avail_other_list]
            rounded_deductions = distribute_rounded(uncovered, raw_deductions, tie_sub_ids)
            for (s_obj, _), ded_amt in zip(avail_other_list, rounded_deductions, strict=True):
                if ded_amt > ZERO:
                    deficit_deductions_by_pid_sub[(pid, s_obj.pk)] = ded_amt
                    freed_in_other_sub[s_obj.pk] = round_money(
                        freed_in_other_sub[s_obj.pk] + ded_amt
                    )

        # Step 3: Surplus investors in `subsidiary` (remaining balance in `subsidiary` after direct_deduction > 0)
        # absorb the remaining `-total_uncovered` in `subsidiary` and receive matching `+total_uncovered` in `other_subs`
        surplus_pids: list[tuple[int, Decimal]] = []
        for pid in sorted(all_parts_Map):
            rem_in_loss_sub = round_money(
                max(ZERO, bal_matrix[pid].get(subsidiary.pk, ZERO))
                - direct_deduction.get(pid, ZERO)
            )
            if rem_in_loss_sub > ZERO:
                surplus_pids.append((pid, rem_in_loss_sub))

        total_surplus_in_loss_sub = round_money(
            sum((rem for _, rem in surplus_pids), ZERO)
        )
        if total_surplus_in_loss_sub < total_uncovered:
            raise CapitalValidationError(
                f"تعذر إتمام المقاصة الداخلية في الفرعية '{subsidiary.name}': "
                f"الرصيد الفائض فيها ({total_surplus_in_loss_sub}) أقل من الخسارة غير المغطاة ({total_uncovered})."
            )

        raw_absorptions = [
            (Decimal(total_uncovered) * Decimal(rem)) / Decimal(total_surplus_in_loss_sub)
            for _, rem in surplus_pids
        ]
        tie_surplus_pids = [pid for pid, _ in surplus_pids]
        rounded_absorptions = distribute_rounded(
            total_uncovered,
            raw_absorptions,
            tie_surplus_pids,
        )
        # Map of how much each surplus investor gives up in `subsidiary` (and must receive across `other_subs`)
        surplus_absorb_by_pid: dict[int, Decimal] = {
            pid: amt
            for (pid, _), amt in zip(surplus_pids, rounded_absorptions, strict=True)
            if amt > ZERO
        }

        # Emit direct loss deductions on `subsidiary`
        for part, _ in sorted_reductions:
            d_amt = direct_deduction[part.pk]
            if d_amt > ZERO:
                alloc_lines.append((subsidiary, -d_amt, part, None))

        # Emit internal offset movements:
        # 1) Surplus investors: -absorb in `subsidiary`
        for pid, absorb_amt in sorted(surplus_absorb_by_pid.items()):
            alloc_lines.append((subsidiary, -absorb_amt, all_parts_Map[pid], None))

        # 2) Deficit investors: -ded_amt in each `other_sub`
        for (pid, sid), ded_amt in sorted(deficit_deductions_by_pid_sub.items()):
            sub_obj = next(s for s in other_subs if s.pk == sid)
            alloc_lines.append((sub_obj, -ded_amt, all_parts_Map[pid], None))

        # 3) Match surplus investors' +absorb_amt across `other_subs`'s `freed_in_other_sub`
        # Deterministic greedy/proportional matching by (other_sub.id, surplus_pid) so exact column & row sums hold to the cent
        rem_need_by_pid: dict[int, Decimal] = dict(surplus_absorb_by_pid)
        active_other_subs = [s for s in other_subs if freed_in_other_sub[s.pk] > ZERO]
        for idx_sub, s_obj in enumerate(active_other_subs):
            sub_freed = freed_in_other_sub[s_obj.pk]
            candidates = [
                (pid, need)
                for pid, need in sorted(rem_need_by_pid.items())
                if need > ZERO
            ]
            total_rem_need = round_money(sum((need for _, need in candidates), ZERO))
            if idx_sub == len(active_other_subs) - 1:
                # Last subsidiary gets exact remaining needs
                for pid, need in candidates:
                    if need > ZERO:
                        alloc_lines.append((s_obj, need, all_parts_Map[pid], None))
                        rem_need_by_pid[pid] = ZERO
            else:
                raw_gains = [
                    (Decimal(sub_freed) * Decimal(need)) / Decimal(total_rem_need)
                    for _, need in candidates
                ]
                tie_c_pids = [pid for pid, _ in candidates]
                rounded_gains = distribute_rounded(sub_freed, raw_gains, tie_c_pids)
                # Ensure no investor receives more than their remaining need
                for (pid, _), g_amt in zip(candidates, rounded_gains, strict=True):
                    if g_amt > ZERO:
                        alloc_lines.append((s_obj, g_amt, all_parts_Map[pid], None))
                        rem_need_by_pid[pid] = round_money(rem_need_by_pid[pid] - g_amt)

    default_note = (
        note
        or f"تخفيض رأس مال بسبب خسارة الفرعية {subsidiary.name} (مع مقاصة داخلية لتسوية أرصدة الفرعيات)"
    )
    return _execute_capital_operation(
        kind=CapitalOperation.Kind.LOSS_REDUCTION,
        effective_on=effective_on,
        decision_ref=decision_ref,
        capital_lines=cap_lines,
        allocation_lines=alloc_lines,
        performed_by=performed_by,
        note=default_note,
    )


def record_profit_reinvest(
    *,
    participation: Participation,
    amount: Decimal,
    source_subsidiary: Company,
    effective_on: date,
    decision_ref: str,
    source_entitlement_id: int | None = None,
    performed_by: Any = None,
    note: str = "",
    entered_at: datetime | None = None,
) -> CapitalOperation:
    """Record profit reinvestment in parent and allocate it directly to the profit-generating subsidiary."""
    _validate_active_subsidiary(source_subsidiary)
    amt_dec = round_money(Decimal(str(amount)))
    if amt_dec <= ZERO:
        raise CapitalValidationError("مبلغ إعادة ضخ الأرباح يجب أن يكون موجباً.")

    return _execute_capital_operation(
        kind=CapitalOperation.Kind.PROFIT_REINVEST,
        effective_on=effective_on,
        decision_ref=decision_ref,
        capital_lines=[(participation, amt_dec, source_entitlement_id)],
        allocation_lines=[(source_subsidiary, amt_dec, participation, None)],
        performed_by=performed_by,
        note=note,
        entered_at=entered_at or timezone.now(),
    )


def opening_balance(
    *,
    effective_on: date,
    capital_lines: Sequence[tuple[Participation, Decimal]],
    allocation_lines: Sequence[tuple[Any, ...]],
    decision_ref: str,
    performed_by: Any = None,
    note: str = "",
) -> CapitalOperation:
    """Record opening balances (e.g. 1/1/2026 migration) as a single balanced operation."""
    if not capital_lines or not allocation_lines:
        raise CapitalBalanceViolationError(
            "الرصيد الافتتاحي يتطلب حركات رأس مال في الأم وتخصيصات مقابلة للفرعيات."
        )

    cap_with_source = [
        (part, round_money(Decimal(str(amt))), None) for part, amt in capital_lines
    ]
    total_cap = round_money(sum((amt for _, amt, _ in cap_with_source), ZERO))
    total_alloc = round_money(
        sum((round_money(Decimal(str(item[1]))) for item in allocation_lines), ZERO)
    )
    if total_cap != total_alloc:
        raise CapitalBalanceViolationError(
            f"الرصيد الافتتاحي غير متوازن: مجموع رؤوس أموال الشركاء ({total_cap}) "
            f"≠ مجموع تخصيصات الفرعيات ({total_alloc})."
        )

    # If allocation_lines are 2-tuples (subsidiary, amount) without explicit participation,
    # distribute each subsidiary's opening allocation proportionally across `capital_lines`
    # so every investor has an exact tracked allocation balance per subsidiary from day 1.
    expanded_allocs: list[tuple[Any, ...]] = []
    all_two_tuples = all(len(item) == 2 for item in allocation_lines)
    if all_two_tuples and len(cap_with_source) >= 1 and total_cap > ZERO:
        sorted_caps = sorted(cap_with_source, key=lambda x: x[0].pk)
        tie_pids = [p.pk for p, _, _ in sorted_caps]
        # Track remaining unallocated opening capital per investor so row and column sums match 100%
        rem_by_pid: dict[int, Decimal] = {p.pk: amt for p, amt, _ in sorted_caps}
        part_by_pid: dict[int, Participation] = {p.pk: p for p, _, _ in sorted_caps}
        sub_items = [
            (sub, round_money(Decimal(str(amt)))) for sub, amt in allocation_lines
        ]
        for idx_sub, (sub, sub_amt) in enumerate(sub_items):
            if idx_sub == len(sub_items) - 1:
                for pid in tie_pids:
                    rem = rem_by_pid[pid]
                    if rem > ZERO:
                        expanded_allocs.append((sub, rem, part_by_pid[pid], None))
                        rem_by_pid[pid] = ZERO
            else:
                candidates = [(pid, rem_by_pid[pid]) for pid in tie_pids if rem_by_pid[pid] > ZERO]
                total_rem = round_money(sum((r for _, r in candidates), ZERO))
                raw_shares = [
                    (Decimal(sub_amt) * Decimal(r)) / Decimal(total_rem)
                    for _, r in candidates
                ]
                c_pids = [pid for pid, _ in candidates]
                rounded_shares = distribute_rounded(sub_amt, raw_shares, c_pids)
                for (pid, _), share in zip(candidates, rounded_shares, strict=True):
                    if share > ZERO:
                        expanded_allocs.append((sub, share, part_by_pid[pid], None))
                        rem_by_pid[pid] = round_money(rem_by_pid[pid] - share)
    else:
        expanded_allocs = list(allocation_lines)

    return _execute_capital_operation(
        kind=CapitalOperation.Kind.OPENING_BALANCE,
        effective_on=effective_on,
        decision_ref=decision_ref,
        capital_lines=cap_with_source,
        allocation_lines=expanded_allocs,
        performed_by=performed_by,
        note=note,
    )
