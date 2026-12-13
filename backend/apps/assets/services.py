"""Services for assets and annual straight-line depreciation with prorata temporis (DATA_MODEL.md §6 & spec.md §8)."""

from decimal import Decimal
from typing import Any

from django.db import transaction
from django.utils import timezone

from apps.companies.models import Company
from apps.core.models import FiscalYear
from apps.core.services import audit, get_rule
from calc.depreciation import YearlyDepreciationRow, compute_asset_depreciation_for_year
from calc.rounding import round_money

from .exceptions import AssetValidationError
from .models import Asset, DepreciationEntry

ZERO = Decimal("0.00")


@transaction.atomic
def create_asset(
    *,
    subsidiary: Company,
    category: str,
    name: str,
    original_value: Decimal,
    acquired_on: Any,
    useful_life_years: int,
    entered_by: Any = None,
    decision_ref: str = "",
) -> Asset:
    """Create a fixed asset for a subsidiary company (useful_life_years stored on the asset)."""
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
    if useful_life_years <= 0:
        raise AssetValidationError("مدة اهتلاك الأصل بالسنوات يجب أن تكون عدداً صحيحاً موجباً.")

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
        useful_life_years=useful_life_years,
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
            "useful_life_years": useful_life_years,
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
    fresh_asset = Asset.objects.select_related("subsidiary").get(pk=asset.pk)
    if not fresh_asset.subsidiary.is_active:
        raise AssetValidationError(
            f"الشركة '{fresh_asset.subsidiary.name}' مؤرشفة ولا يمكن اعتماد أصل لها؛ يرجى إلغاء الأرشفة أولاً."
        )
    now = timezone.now()
    asset.approved_by = approved_by
    asset.approved_at = now
    asset.updated_by = approved_by
    asset.save(update_fields=["approved_by", "approved_at", "updated_by", "updated_at"])

    audit(
        actor=approved_by,
        action="approve_asset",
        obj=asset,
        old={"approved_by": None},
        new={
            "approved_by": getattr(approved_by, "pk", None),
            "approved_at": now.isoformat(),
        },
        reason="اعتماد أصل",
        decision_ref=decision_ref,
        effective_on=asset.acquired_on,
    )
    return asset


def compute_asset_state_for_year(
    *,
    asset: Asset,
    fiscal_year: FiscalYear,
) -> YearlyDepreciationRow:
    """Compute accumulated, net, and yearly depreciation for `asset` in `fiscal_year`."""
    try:
        year_int = int(fiscal_year.label)
    except ValueError:
        year_int = fiscal_year.start_date.year

    return compute_asset_depreciation_for_year(
        original_value=asset.original_value,
        acquired_on=asset.acquired_on,
        useful_life_years=asset.useful_life_years,
        year_label=year_int,
        year_start=fiscal_year.start_date,
        year_end=fiscal_year.end_date,
    )


def get_subsidiary_net_investments_by_category(
    *,
    subsidiary: Company,
    fiscal_year: FiscalYear,
) -> dict[str, Decimal]:
    """Return net value after depreciation per category for a subsidiary in `fiscal_year`."""
    categories_rule = get_rule("asset_categories", fiscal_year.end_date)
    totals: dict[str, Decimal] = {cat: ZERO for cat in categories_rule.value}

    assets = Asset.objects.filter(
        subsidiary=subsidiary,
        approved_by__isnull=False,
        acquired_on__lte=fiscal_year.end_date,
    ).order_by("id")

    for asset in assets:
        state = compute_asset_state_for_year(asset=asset, fiscal_year=fiscal_year)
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
        ).order_by("id")
    )

    entries: list[DepreciationEntry] = []
    for asset in assets:
        existing = DepreciationEntry.objects.filter(
            asset=asset,
            fiscal_year=fiscal_year,
        ).first()
        if existing is not None:
            entries.append(existing)
            continue

        row = compute_asset_state_for_year(asset=asset, fiscal_year=fiscal_year)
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
