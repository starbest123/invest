"""Services for assets, useful life editing, annual straight-line depreciation, and market valuation."""

from datetime import date, timedelta
from decimal import Decimal
from fractions import Fraction
from typing import Any

from django.db import transaction
from django.utils import timezone

from apps.companies.models import Company
from apps.core.models import FiscalYear
from apps.core.services import audit, get_rule
from calc.depreciation import (
    YearlyDepreciationRow,
    compute_accumulated_depreciation_at,
    compute_asset_depreciation_for_year,
    compute_useful_life_end_date,
)
from calc.rounding import round_money

from .exceptions import AssetValidationError
from .models import Asset, AssetValuation, DepreciationEntry

ZERO = Decimal("0.00")
_UNSET: Any = object()
VALID_VALUATION_METHODS = {
    Asset.ValuationMethod.DEPRECIATION,
    Asset.ValuationMethod.MARKET_VALUE,
}


def _days_in_calendar_year(year: int) -> int:
    return (date(year, 12, 31) - date(year, 1, 1)).days + 1


def _year_fraction_between(start: date, end: date) -> Fraction:
    if start > end:
        return Fraction(0, 1)
    total = Fraction(0, 1)
    for yr in range(start.year, end.year + 1):
        seg_start = max(date(yr, 1, 1), start)
        seg_end = min(date(yr, 12, 31), end)
        if seg_start <= seg_end:
            seg_days = (seg_end - seg_start).days + 1
            total += Fraction(seg_days, _days_in_calendar_year(yr))
    return total


def _validate_valuation_and_life(
    *,
    valuation_method: str,
    useful_life_years: int | None,
) -> tuple[str, int | None]:
    if valuation_method not in VALID_VALUATION_METHODS:
        raise AssetValidationError(
            "طريقة التقييم غير صالحة. القيم المتاحة: اهتلاك خطي (depreciation) أو تقييم سوقي (market_value)."
        )
    if valuation_method == Asset.ValuationMethod.MARKET_VALUE:
        return valuation_method, None
    if useful_life_years is None or not isinstance(useful_life_years, int) or useful_life_years <= 0:
        raise AssetValidationError("مدة اهتلاك الأصل بالسنوات يجب أن تكون عدداً صحيحاً موجباً.")
    return valuation_method, useful_life_years


@transaction.atomic
def create_asset(
    *,
    subsidiary: Company,
    category: str,
    name: str,
    original_value: Decimal,
    acquired_on: Any,
    useful_life_years: int | None = None,
    valuation_method: str = Asset.ValuationMethod.DEPRECIATION,
    entered_by: Any = None,
    decision_ref: str = "",
) -> Asset:
    """Create a fixed asset for a subsidiary company (depreciated or market-valued)."""
    if subsidiary.type != Company.CompanyType.SUBSIDIARY:
        raise AssetValidationError("الأصول تخص الشركات الفرعية فقط ولا تخص الشركة الأم.")
    if not subsidiary.is_active:
        raise AssetValidationError(f"الشركة '{subsidiary.name}' مؤرشفة ولا يمكن إضافة أصول جديدة لها.")

    name = str(name or "").strip()
    if not name:
        raise AssetValidationError("اسم الأصل مطلوب ولا يمكن أن يكون فارغاً.")

    val_dec = round_money(Decimal(str(original_value)))
    if val_dec <= ZERO:
        raise AssetValidationError("القيمة الأصلية للأصل يجب أن تكون أكبر من الصفر.")

    norm_method, norm_life = _validate_valuation_and_life(
        valuation_method=valuation_method,
        useful_life_years=useful_life_years,
    )

    categories_rule = get_rule("asset_categories", acquired_on)
    allowed_categories = list(categories_rule.value)
    if category not in allowed_categories:
        raise AssetValidationError(
            f"تصنيف الأصل '{category}' غير موجود في التصنيفات المعتمدة: {allowed_categories}."
        )

    asset = Asset.objects.create(
        subsidiary=subsidiary,
        category=category,
        name=name,
        original_value=val_dec,
        acquired_on=acquired_on,
        valuation_method=norm_method,
        useful_life_years=norm_life,
        entered_by=entered_by,
        created_by=entered_by,
        updated_by=entered_by,
    )
    audit(
        actor=entered_by,
        action="create_asset",
        obj=asset,
        old=None,
        new={
            "subsidiary_id": subsidiary.pk,
            "category": category,
            "name": name,
            "original_value": str(val_dec),
            "acquired_on": acquired_on.isoformat(),
            "valuation_method": norm_method,
            "useful_life_years": norm_life,
        },
        reason="إدخال أصل جديد",
        decision_ref=decision_ref,
        effective_on=acquired_on,
    )
    return asset


@transaction.atomic
def approve_asset(
    *,
    asset: Asset,
    approved_by: Any,
    decision_ref: str = "",
) -> Asset:
    """Approve an entered asset so it enters budget investment and depreciation calculations."""
    fresh_asset = (
        Asset.objects.select_for_update(of=("self",))
        .select_related("subsidiary")
        .get(pk=asset.pk)
    )
    if not fresh_asset.subsidiary.is_active:
        raise AssetValidationError(
            f"الشركة '{fresh_asset.subsidiary.name}' مؤرشفة ولا يمكن اعتماد أصل لها؛ يرجى إلغاء الأرشفة أولاً."
        )
    if fresh_asset.approved_by_id is not None:
        raise AssetValidationError("هذا الأصل معتمد مسبقاً.")
    now = timezone.now()
    fresh_asset.approved_by = approved_by
    fresh_asset.approved_at = now
    fresh_asset.updated_by = approved_by
    fresh_asset.save(update_fields=["approved_by", "approved_at", "updated_by", "updated_at"])
    asset.approved_by = approved_by
    asset.approved_at = now
    asset.updated_by = approved_by

    audit(
        actor=approved_by,
        action="approve_asset",
        obj=fresh_asset,
        old={"approved_by": None},
        new={
            "approved_by": getattr(approved_by, "pk", None),
            "approved_at": now.isoformat(),
        },
        reason="اعتماد أصل",
        decision_ref=decision_ref,
        effective_on=fresh_asset.acquired_on,
    )
    return fresh_asset


@transaction.atomic
def update_asset(
    *,
    asset: Asset,
    actor: Any,
    valuation_method: str | None = None,
    useful_life_years: int | None = _UNSET,
    reason: str = "",
    decision_ref: str = "",
) -> Asset:
    """Update an asset's valuation_method and/or useful_life_years with locked-year protection."""
    fresh = Asset.objects.select_related("subsidiary").get(pk=asset.pk)
    if not fresh.subsidiary.is_active:
        raise AssetValidationError(
            f"الشركة '{fresh.subsidiary.name}' مؤرشفة ولا يمكن تعديل أصولها."
        )

    new_method = valuation_method if valuation_method is not None else fresh.valuation_method
    if useful_life_years is _UNSET:
        new_life = fresh.useful_life_years
    else:
        new_life = useful_life_years

    norm_method, norm_life = _validate_valuation_and_life(
        valuation_method=new_method,
        useful_life_years=new_life,
    )

    last_locked = (
        DepreciationEntry.objects.filter(asset=fresh)
        .select_related("fiscal_year")
        .order_by("-fiscal_year__end_date")
        .first()
    )
    if (
        norm_method == Asset.ValuationMethod.DEPRECIATION
        and norm_life is not None
        and last_locked is not None
    ):
        new_end, _ = compute_useful_life_end_date(
            acquired_on=fresh.acquired_on,
            useful_life_years=norm_life,
        )
        if new_end <= last_locked.fiscal_year.end_date:
            raise AssetValidationError(
                f"لا يمكن تقليص مدة الاهتلاك بحيث تنتهي قبل أو في نهاية آخر سنة معتمدة ({last_locked.fiscal_year.label})."
            )

    old_state = {
        "valuation_method": fresh.valuation_method,
        "useful_life_years": fresh.useful_life_years,
    }
    fresh.valuation_method = norm_method
    fresh.useful_life_years = norm_life
    fresh.updated_by = actor
    fresh.save(update_fields=["valuation_method", "useful_life_years", "updated_by", "updated_at"])

    asset.valuation_method = fresh.valuation_method
    asset.useful_life_years = fresh.useful_life_years
    asset.updated_by = fresh.updated_by
    asset.updated_at = fresh.updated_at

    audit(
        actor=actor,
        action="update_asset",
        obj=fresh,
        old=old_state,
        new={
            "valuation_method": norm_method,
            "useful_life_years": norm_life,
        },
        reason=reason.strip() or "تعديل خصائص الأصل",
        decision_ref=decision_ref,
        effective_on=timezone.now().date(),
    )
    return fresh


def resolve_asset_market_valuation(
    *,
    asset: Asset,
    fiscal_year: FiscalYear,
    valuations_cache: list[AssetValuation] | None = None,
) -> tuple[Decimal, bool, str]:
    """Return (effective_market_value, needs_valuation, note) for a market-valued asset in `fiscal_year`."""
    if valuations_cache is not None:
        exact = next((v for v in valuations_cache if v.fiscal_year_id == fiscal_year.pk), None)
        if exact is not None:
            return round_money(exact.market_value), False, exact.note
        priors = [
            v
            for v in valuations_cache
            if v.fiscal_year.start_date < fiscal_year.start_date
        ]
        if priors:
            latest_prior = max(priors, key=lambda v: v.fiscal_year.start_date)
            return round_money(latest_prior.market_value), True, latest_prior.note
        return round_money(asset.original_value), True, ""

    exact = AssetValuation.objects.filter(asset=asset, fiscal_year=fiscal_year).first()
    if exact is not None:
        return round_money(exact.market_value), False, exact.note

    prior = (
        AssetValuation.objects.filter(
            asset=asset,
            fiscal_year__start_date__lt=fiscal_year.start_date,
        )
        .select_related("fiscal_year")
        .order_by("-fiscal_year__start_date")
        .first()
    )
    if prior is not None:
        return round_money(prior.market_value), True, prior.note

    return round_money(asset.original_value), True, ""


@transaction.atomic
def set_asset_market_valuation(
    *,
    asset: Asset,
    fiscal_year: FiscalYear,
    market_value: Decimal,
    note: str = "",
    actor: Any = None,
    decision_ref: str = "",
) -> AssetValuation:
    """Create or update the market valuation of a market-valued asset for an open fiscal year."""
    fresh = Asset.objects.select_related("subsidiary").get(pk=asset.pk)
    if not fresh.subsidiary.is_active:
        raise AssetValidationError(
            f"الشركة '{fresh.subsidiary.name}' مؤرشفة ولا يمكن تقييم أصولها."
        )
    if fresh.valuation_method != Asset.ValuationMethod.MARKET_VALUE:
        raise AssetValidationError(
            "لا يمكن تحديد سعر سوقي إلا للأصول التي تعتمد طريقة «تقييم سوقي سنوي»."
        )

    val_dec = round_money(Decimal(str(market_value)))
    if val_dec < ZERO:
        raise AssetValidationError("القيمة السوقية للأصل لا يمكن أن تكون سالبة.")

    if DepreciationEntry.objects.filter(asset=fresh, fiscal_year=fiscal_year).exists():
        raise AssetValidationError(
            f"لا يمكن تعديل التقييم السوقي لسنة {fiscal_year.label} لأن ميزانيتها معتمدة ومقفلة."
        )

    clean_note = str(note or "").strip()
    existing = AssetValuation.objects.filter(asset=fresh, fiscal_year=fiscal_year).first()
    old_data = (
        {"market_value": str(existing.market_value), "note": existing.note}
        if existing is not None
        else None
    )

    if existing is not None:
        existing.market_value = val_dec
        existing.note = clean_note
        existing.updated_by = actor
        existing.save(update_fields=["market_value", "note", "updated_by", "updated_at"])
        valuation = existing
    else:
        valuation = AssetValuation.objects.create(
            asset=fresh,
            fiscal_year=fiscal_year,
            market_value=val_dec,
            note=clean_note,
            created_by=actor,
            updated_by=actor,
        )

    audit(
        actor=actor,
        action="set_asset_market_valuation",
        obj=valuation,
        old=old_data,
        new={
            "asset_id": fresh.pk,
            "fiscal_year": fiscal_year.label,
            "market_value": str(val_dec),
            "note": clean_note,
        },
        reason=clean_note or f"تحديد القيمة السوقية لسنة {fiscal_year.label}",
        decision_ref=decision_ref,
        effective_on=fiscal_year.end_date,
    )
    return valuation


def _compute_prospective_depreciation_for_year(
    *,
    asset: Asset,
    last_locked: DepreciationEntry,
    year_label: int,
    year_start: date,
    year_end: date,
) -> YearlyDepreciationRow:
    """Depreciate `last_locked.net_after` prospectively from day after `last_locked` to `end_of_life`."""
    assert asset.useful_life_years is not None
    remaining_start = last_locked.fiscal_year.end_date + timedelta(days=1)
    end_of_life, _ = compute_useful_life_end_date(
        acquired_on=asset.acquired_on,
        useful_life_years=asset.useful_life_years,
    )
    remaining_val = round_money(last_locked.net_after)
    base_acc = round_money(last_locked.accumulated_after)
    carrying_basis = round_money(base_acc + remaining_val)

    if end_of_life < remaining_start or remaining_val <= ZERO or year_start > end_of_life:
        final_acc = carrying_basis if year_end >= end_of_life else base_acc
        final_net = round_money(carrying_basis - final_acc)
        return YearlyDepreciationRow(
            year_label=year_label,
            days_counted=0,
            amount=ZERO,
            accumulated_after=final_acc,
            net_after=final_net,
        )

    total_rem_years = _year_fraction_between(remaining_start, end_of_life)
    total_rem_days = (end_of_life - remaining_start).days + 1

    def _acc_at(as_of: date) -> tuple[Decimal, int]:
        if as_of < remaining_start:
            return base_acc, 0
        if as_of >= end_of_life:
            return carrying_basis, total_rem_days
        elapsed = (as_of - remaining_start).days + 1
        frac = min(_year_fraction_between(remaining_start, as_of), total_rem_years)
        prosp = round_money(
            (remaining_val * Decimal(frac.numerator * total_rem_years.denominator))
            / Decimal(frac.denominator * total_rem_years.numerator)
        )
        return round_money(base_acc + prosp), elapsed

    prev_end = year_start - timedelta(days=1)
    acc_before, days_before = _acc_at(prev_end)
    acc_after, days_after = _acc_at(year_end)
    days_counted = max(0, days_after - days_before)
    amount = round_money(acc_after - acc_before)
    net_after = round_money(carrying_basis - acc_after)
    return YearlyDepreciationRow(
        year_label=year_label,
        days_counted=days_counted,
        amount=amount,
        accumulated_after=acc_after,
        net_after=net_after,
    )


def compute_asset_state_for_year(
    *,
    asset: Asset,
    fiscal_year: FiscalYear,
    locked_entries_cache: list[DepreciationEntry] | None = None,
    valuations_cache: list[AssetValuation] | None = None,
) -> YearlyDepreciationRow:
    """Compute accumulated, net, and yearly depreciation (or market value) for `asset` in `fiscal_year`."""
    try:
        year_int = int(fiscal_year.label)
    except ValueError:
        year_int = fiscal_year.start_date.year

    if locked_entries_cache is not None:
        locked = next((e for e in locked_entries_cache if e.fiscal_year_id == fiscal_year.pk), None)
    else:
        locked = DepreciationEntry.objects.filter(asset=asset, fiscal_year=fiscal_year).first()

    if locked is not None:
        return YearlyDepreciationRow(
            year_label=year_int,
            days_counted=locked.days_counted,
            amount=round_money(locked.amount),
            accumulated_after=round_money(locked.accumulated_after),
            net_after=round_money(locked.net_after),
        )

    if asset.valuation_method == Asset.ValuationMethod.MARKET_VALUE:
        val, _, _ = resolve_asset_market_valuation(
            asset=asset,
            fiscal_year=fiscal_year,
            valuations_cache=valuations_cache,
        )
        return YearlyDepreciationRow(
            year_label=year_int,
            days_counted=0,
            amount=ZERO,
            accumulated_after=ZERO,
            net_after=val,
        )

    assert asset.useful_life_years is not None
    if locked_entries_cache is not None:
        priors = [
            e
            for e in locked_entries_cache
            if e.fiscal_year.end_date < fiscal_year.start_date
        ]
        last_locked = max(priors, key=lambda e: e.fiscal_year.end_date) if priors else None
    else:
        last_locked = (
            DepreciationEntry.objects.filter(
                asset=asset,
                fiscal_year__end_date__lt=fiscal_year.start_date,
            )
            .select_related("fiscal_year")
            .order_by("-fiscal_year__end_date")
            .first()
        )

    if last_locked is not None:
        expected_acc, _ = compute_accumulated_depreciation_at(
            original_value=asset.original_value,
            acquired_on=asset.acquired_on,
            useful_life_years=asset.useful_life_years,
            as_of=last_locked.fiscal_year.end_date,
        )
        if round_money(last_locked.accumulated_after) != expected_acc:
            return _compute_prospective_depreciation_for_year(
                asset=asset,
                last_locked=last_locked,
                year_label=year_int,
                year_start=fiscal_year.start_date,
                year_end=fiscal_year.end_date,
            )

    return compute_asset_depreciation_for_year(
        original_value=asset.original_value,
        acquired_on=asset.acquired_on,
        useful_life_years=asset.useful_life_years,
        year_label=year_int,
        year_start=fiscal_year.start_date,
        year_end=fiscal_year.end_date,
    )


def compute_asset_display_schedule(
    *,
    asset: Asset,
    locked_entries_cache: list[DepreciationEntry] | None = None,
) -> list[dict[str, Any]]:
    """Build yearly schedule rows for a depreciated asset (empty list for market-valued assets)."""
    if asset.valuation_method != Asset.ValuationMethod.DEPRECIATION or not asset.useful_life_years:
        return []

    if locked_entries_cache is None:
        locked_entries_cache = list(
            DepreciationEntry.objects.filter(asset=asset)
            .select_related("fiscal_year")
            .order_by("fiscal_year__start_date")
        )

    locked_by_year: dict[int, DepreciationEntry] = {}
    for entry in locked_entries_cache:
        try:
            yr_num = int(entry.fiscal_year.label)
        except ValueError:
            yr_num = entry.fiscal_year.start_date.year
        locked_by_year[yr_num] = entry

    end_of_life, _ = compute_useful_life_end_date(
        acquired_on=asset.acquired_on,
        useful_life_years=asset.useful_life_years,
    )
    max_yr = max(end_of_life.year, *(locked_by_year.keys() or [end_of_life.year]))

    rows: list[dict[str, Any]] = []
    for yr in range(asset.acquired_on.year, max_yr + 1):
        if yr in locked_by_year:
            entry = locked_by_year[yr]
            if entry.days_counted > 0 or entry.amount > ZERO:
                rows.append(
                    {
                        "year": yr,
                        "days_counted": entry.days_counted,
                        "amount": str(round_money(entry.amount)),
                        "accumulated_after": str(round_money(entry.accumulated_after)),
                        "net_after": str(round_money(entry.net_after)),
                        "is_locked": True,
                    }
                )
            continue

        yr_start = date(yr, 1, 1)
        yr_end = date(yr, 12, 31)
        priors = [e for e in locked_entries_cache if e.fiscal_year.end_date < yr_start]
        last_locked = max(priors, key=lambda e: e.fiscal_year.end_date) if priors else None

        if last_locked is not None:
            expected_acc, _ = compute_accumulated_depreciation_at(
                original_value=asset.original_value,
                acquired_on=asset.acquired_on,
                useful_life_years=asset.useful_life_years,
                as_of=last_locked.fiscal_year.end_date,
            )
            if round_money(last_locked.accumulated_after) != expected_acc:
                row = _compute_prospective_depreciation_for_year(
                    asset=asset,
                    last_locked=last_locked,
                    year_label=yr,
                    year_start=yr_start,
                    year_end=yr_end,
                )
            else:
                row = compute_asset_depreciation_for_year(
                    original_value=asset.original_value,
                    acquired_on=asset.acquired_on,
                    useful_life_years=asset.useful_life_years,
                    year_label=yr,
                    year_start=yr_start,
                    year_end=yr_end,
                )
        else:
            row = compute_asset_depreciation_for_year(
                original_value=asset.original_value,
                acquired_on=asset.acquired_on,
                useful_life_years=asset.useful_life_years,
                year_label=yr,
                year_start=yr_start,
                year_end=yr_end,
            )

        if row.days_counted > 0:
            rows.append(
                {
                    "year": row.year_label,
                    "days_counted": row.days_counted,
                    "amount": str(row.amount),
                    "accumulated_after": str(row.accumulated_after),
                    "net_after": str(row.net_after),
                    "is_locked": False,
                }
            )
    return rows


def get_subsidiary_net_investments_by_category(
    *,
    subsidiary: Company,
    fiscal_year: FiscalYear,
) -> dict[str, Decimal]:
    """Return net value after depreciation (or market value) per category for a subsidiary in `fiscal_year`."""
    categories_rule = get_rule("asset_categories", fiscal_year.end_date)
    totals: dict[str, Decimal] = {cat: ZERO for cat in categories_rule.value}

    assets = (
        Asset.objects.filter(
            subsidiary=subsidiary,
            approved_by__isnull=False,
            acquired_on__lte=fiscal_year.end_date,
        )
        .prefetch_related("depreciation_entries__fiscal_year", "valuations__fiscal_year")
        .order_by("id")
    )

    for asset in assets:
        state = compute_asset_state_for_year(
            asset=asset,
            fiscal_year=fiscal_year,
            locked_entries_cache=list(asset.depreciation_entries.all()),
            valuations_cache=list(asset.valuations.all()),
        )
        totals[asset.category] = round_money(totals.get(asset.category, ZERO) + state.net_after)

    return totals


@transaction.atomic
def generate_depreciation_entries_for_year(
    *,
    subsidiary: Company,
    fiscal_year: FiscalYear,
    budget_id: int | None = None,
    actor: Any = None,
) -> list[DepreciationEntry]:
    """Idempotently create DepreciationEntry rows for approved assets in `fiscal_year`."""
    assets = list(
        Asset.objects.filter(
            subsidiary=subsidiary,
            approved_by__isnull=False,
            acquired_on__lte=fiscal_year.end_date,
        )
        .prefetch_related("depreciation_entries__fiscal_year", "valuations__fiscal_year")
        .order_by("id")
    )

    entries: list[DepreciationEntry] = []
    for asset in assets:
        locked_entries = list(asset.depreciation_entries.all())
        existing = next((e for e in locked_entries if e.fiscal_year_id == fiscal_year.pk), None)
        if existing is not None:
            entries.append(existing)
            continue

        row = compute_asset_state_for_year(
            asset=asset,
            fiscal_year=fiscal_year,
            locked_entries_cache=locked_entries,
            valuations_cache=list(asset.valuations.all()),
        )
        entry = DepreciationEntry.objects.create(
            asset=asset,
            fiscal_year=fiscal_year,
            amount=row.amount,
            accumulated_after=row.accumulated_after,
            net_after=row.net_after,
            days_counted=row.days_counted,
            budget_id=budget_id,
        )
        audit(
            actor=actor,
            action="create_depreciation_entry",
            obj=entry,
            old=None,
            new={
                "asset_id": asset.pk,
                "fiscal_year": fiscal_year.label,
                "valuation_method": asset.valuation_method,
                "amount": str(entry.amount),
                "accumulated_after": str(entry.accumulated_after),
                "net_after": str(entry.net_after),
                "days_counted": entry.days_counted,
                "budget_id": budget_id,
            },
            reason="تثبيت قسط اهتلاك السنة المالية",
            effective_on=fiscal_year.end_date,
        )
        entries.append(entry)

    return entries
