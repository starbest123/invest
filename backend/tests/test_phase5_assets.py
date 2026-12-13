"""Phase 5 tests: assets, depreciation_entry, idempotent generation, and T09/T10/Example 5.3."""

from datetime import date
from decimal import Decimal

import pytest
from django.contrib.auth import get_user_model
from django.db import DatabaseError, connection, transaction

from apps.assets.exceptions import AssetValidationError
from apps.assets.models import Asset, DepreciationEntry
from apps.assets.services import (
    approve_asset,
    compute_asset_state_for_year,
    create_asset,
    generate_depreciation_entries_for_year,
    get_subsidiary_net_investments_by_category,
)
from apps.companies.models import Company
from apps.companies.services import create_company
from apps.core.exceptions import AppendOnlyViolationError
from apps.core.services import create_fiscal_year

User = get_user_model()


@pytest.fixture()
def asset_setup() -> dict[str, object]:
    """Create parent, subsidiary, users, and fiscal years 2025..2031."""
    parent = create_company(
        name="Parent Holding",
        founded_on=date(2025, 1, 1),
        company_type=Company.CompanyType.PARENT,
    )
    sub = create_company(
        name="KDS Subsidiary",
        founded_on=date(2025, 1, 1),
        company_type=Company.CompanyType.SUBSIDIARY,
    )
    partner_user = User.objects.create_user(username="effort_partner_1")
    admin_user = User.objects.create_user(username="admin_1")
    fys = {yr: create_fiscal_year(year=yr) for yr in range(2025, 2032)}
    return {
        "parent": parent,
        "sub": sub,
        "partner_user": partner_user,
        "admin_user": admin_user,
        "fys": fys,
    }


@pytest.mark.django_db
class TestAssetsAndDepreciation:
    """Test Asset model, T09, T10, Example 5.3, idempotent entries, and triggers."""

    def test_t09_example_5_1_new_asset_depreciation_entries_sum_equals_original_value(
        self,
        asset_setup: dict[str, object],
    ) -> None:
        """T09 (Example 5.1): 1,200,000 acquired Oct 1, 2026, useful_life_years=5."""
        sub: Company = asset_setup["sub"]  # type: ignore[assignment]
        partner_user = asset_setup["partner_user"]
        admin_user = asset_setup["admin_user"]
        fys: dict[int, object] = asset_setup["fys"]  # type: ignore[assignment]

        asset = create_asset(
            subsidiary=sub,
            category="معدات النقل",
            name="شاحنة توزيع",
            original_value=Decimal("1200000.00"),
            acquired_on=date(2026, 10, 1),
            useful_life_years=5,
            entered_by=partner_user,
        )
        approve_asset(asset=asset, approved_by=admin_user)

        expected = {
            2026: (92, Decimal("60493.15"), Decimal("60493.15"), Decimal("1139506.85")),
            2027: (365, Decimal("240000.00"), Decimal("300493.15"), Decimal("899506.85")),
            2028: (366, Decimal("240000.00"), Decimal("540493.15"), Decimal("659506.85")),
            2029: (365, Decimal("240000.00"), Decimal("780493.15"), Decimal("419506.85")),
            2030: (365, Decimal("240000.00"), Decimal("1020493.15"), Decimal("179506.85")),
            2031: (273, Decimal("179506.85"), Decimal("1200000.00"), Decimal("0.00")),
        }

        for yr in range(2026, 2032):
            fy = fys[yr]
            entries = generate_depreciation_entries_for_year(
                subsidiary=sub,
                fiscal_year=fy,  # type: ignore[arg-type]
                budget_id=yr,
                actor=admin_user,
            )
            assert len(entries) == 1
            entry = entries[0]
            exp_days, exp_amt, exp_acc, exp_net = expected[yr]
            assert entry.days_counted == exp_days
            assert entry.amount == exp_amt
            assert entry.accumulated_after == exp_acc
            assert entry.net_after == exp_net

        # Idempotency check: calling again for 2026 does not duplicate
        dup_entries = generate_depreciation_entries_for_year(
            subsidiary=sub,
            fiscal_year=fys[2026],  # type: ignore[arg-type]
            budget_id=2026,
            actor=admin_user,
        )
        assert len(dup_entries) == 1
        assert DepreciationEntry.objects.filter(asset=asset).count() == 6

        total_depreciated = sum(
            (e.amount for e in DepreciationEntry.objects.filter(asset=asset)),
            Decimal("0.00"),
        )
        assert total_depreciated == Decimal("1200000.00")

    def test_t10_example_5_2_and_5_3_legacy_and_fully_depreciated_assets(
        self,
        asset_setup: dict[str, object],
    ) -> None:
        """T10 (Example 5.2) & Example 5.3: Legacy asset and asset fully depreciated before 2026."""
        sub: Company = asset_setup["sub"]  # type: ignore[assignment]
        partner_user = asset_setup["partner_user"]
        admin_user = asset_setup["admin_user"]
        fys: dict[int, object] = asset_setup["fys"]  # type: ignore[assignment]

        legacy_asset = create_asset(
            subsidiary=sub,
            category="العتاد والتجهيزات",
            name="خط إنتاج",
            original_value=Decimal("1200000.00"),
            acquired_on=date(2024, 7, 1),
            useful_life_years=5,
            entered_by=partner_user,
        )
        approve_asset(asset=legacy_asset, approved_by=admin_user)

        state_2025 = compute_asset_state_for_year(
            asset=legacy_asset,
            fiscal_year=fys[2025],  # type: ignore[arg-type]
        )
        assert state_2025.accumulated_after == Decimal("360655.74")
        assert state_2025.net_after == Decimal("839344.26")

        state_2026 = compute_asset_state_for_year(
            asset=legacy_asset,
            fiscal_year=fys[2026],  # type: ignore[arg-type]
        )
        assert state_2026.amount == Decimal("240000.00")
        assert state_2026.net_after == Decimal("599344.26")

        old_asset = create_asset(
            subsidiary=sub,
            category="تهيئة المحلات",
            name="تهيئة قديمة",
            original_value=Decimal("500000.00"),
            acquired_on=date(2019, 1, 1),
            useful_life_years=5,
            entered_by=partner_user,
        )
        approve_asset(asset=old_asset, approved_by=admin_user)

        old_state_2026 = compute_asset_state_for_year(
            asset=old_asset,
            fiscal_year=fys[2026],  # type: ignore[arg-type]
        )
        assert old_state_2026.amount == Decimal("0.00")
        assert old_state_2026.net_after == Decimal("0.00")

        by_cat = get_subsidiary_net_investments_by_category(
            subsidiary=sub,
            fiscal_year=fys[2026],  # type: ignore[arg-type]
        )
        assert by_cat["العتاد والتجهيزات"] == Decimal("599344.26")
        assert by_cat["تهيئة المحلات"] == Decimal("0.00")

    def test_asset_validation_and_append_only_depreciation_entry(
        self,
        asset_setup: dict[str, object],
    ) -> None:
        """Parent cannot own assets, useful_life_years required, no sale fields, and entry is 🔒."""
        parent: Company = asset_setup["parent"]  # type: ignore[assignment]
        sub: Company = asset_setup["sub"]  # type: ignore[assignment]
        partner_user = asset_setup["partner_user"]
        admin_user = asset_setup["admin_user"]
        fys: dict[int, object] = asset_setup["fys"]  # type: ignore[assignment]

        with pytest.raises(AssetValidationError):
            create_asset(
                subsidiary=parent,
                category="معدات النقل",
                name="سيارة",
                original_value=Decimal("100000.00"),
                acquired_on=date(2026, 1, 1),
                useful_life_years=5,
                entered_by=partner_user,
            )

        with pytest.raises(AssetValidationError):
            create_asset(
                subsidiary=sub,
                category="تصنيف غير موجود",
                name="أصل",
                original_value=Decimal("100000.00"),
                acquired_on=date(2026, 1, 1),
                useful_life_years=5,
                entered_by=partner_user,
            )

        field_names = {f.name for f in Asset._meta.get_fields()}
        assert "sold_on" not in field_names
        assert "disposed_on" not in field_names
        assert "sale_price" not in field_names

        asset = create_asset(
            subsidiary=sub,
            category="التجهيزات الاجتماعية",
            name="تجهيزات مطعم",
            original_value=Decimal("365000.00"),
            acquired_on=date(2026, 1, 1),
            useful_life_years=1,
            entered_by=partner_user,
        )
        approve_asset(asset=asset, approved_by=admin_user)
        entries = generate_depreciation_entries_for_year(
            subsidiary=sub,
            fiscal_year=fys[2026],  # type: ignore[arg-type]
            budget_id=1,
            actor=admin_user,
        )
        entry = entries[0]

        entry.amount = Decimal("0.00")
        with pytest.raises(AppendOnlyViolationError):
            entry.save()
        with pytest.raises(AppendOnlyViolationError):
            entry.delete()

        with pytest.raises(DatabaseError, match="append-only"):
            with transaction.atomic(), connection.cursor() as cursor:
                cursor.execute(
                    "UPDATE assets_depreciation_entry SET amount = 0 WHERE id = %s;",
                    [entry.pk],
                )
