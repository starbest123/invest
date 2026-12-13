"""Tests for asset useful life editing and yearly market valuation."""

from datetime import date
from decimal import Decimal

import pytest
from django.contrib.auth import get_user_model
from django.db import IntegrityError, transaction

from apps.assets.models import Asset, AssetValuation
from apps.companies.models import Company
from apps.companies.services import create_company
from apps.core.services import create_fiscal_year

User = get_user_model()


@pytest.fixture()
def asset_edit_setup() -> dict[str, object]:
    """Create parent, subsidiaries, users, and fiscal years 2025..2032."""
    parent = create_company(
        name="Parent Group",
        founded_on=date(2024, 1, 1),
        company_type=Company.CompanyType.PARENT,
    )
    sub = create_company(
        name="KDS",
        founded_on=date(2024, 1, 1),
        company_type=Company.CompanyType.SUBSIDIARY,
    )
    sub_b = create_company(
        name="TIRGET",
        founded_on=date(2024, 1, 1),
        company_type=Company.CompanyType.SUBSIDIARY,
    )
    admin_user = User.objects.create_user(username="admin_val", is_superuser=True, is_staff=True)
    partner_user = User.objects.create_user(username="partner_val")
    fys = {yr: create_fiscal_year(year=yr) for yr in range(2024, 2033)}
    return {
        "parent": parent,
        "sub": sub,
        "sub_b": sub_b,
        "admin_user": admin_user,
        "partner_user": partner_user,
        "fys": fys,
        "fy_2025": fys[2025],
        "fy_2026": fys[2026],
        "fy_2027": fys[2027],
    }


@pytest.mark.django_db
def test_asset_valuation_model_constraints_and_defaults(
    asset_edit_setup: dict[str, object],
) -> None:
    """Asset defaults to depreciation; market_value allows null years and >=0 valuations."""
    sub: Company = asset_edit_setup["sub"]  # type: ignore[assignment]
    fy_2026 = asset_edit_setup["fy_2026"]

    dep_asset = Asset.objects.create(
        subsidiary=sub,
        category="العتاد والتجهيزات",
        name="أصل خطي",
        original_value=Decimal("100000.00"),
        acquired_on=date(2026, 1, 1),
        useful_life_years=5,
    )
    assert dep_asset.valuation_method == Asset.ValuationMethod.DEPRECIATION

    mkt_asset = Asset.objects.create(
        subsidiary=sub,
        category="العتاد والتجهيزات",
        name="CNC",
        original_value=Decimal("1320000.00"),
        acquired_on=date(2022, 1, 1),
        valuation_method=Asset.ValuationMethod.MARKET_VALUE,
        useful_life_years=None,
    )
    val = AssetValuation.objects.create(
        asset=mkt_asset,
        fiscal_year=fy_2026,  # type: ignore[arg-type]
        market_value=Decimal("0.00"),
        note="خارج الخدمة عملياً",
    )
    assert val.market_value == Decimal("0.00")

    with pytest.raises(IntegrityError):
        with transaction.atomic():
            Asset.objects.create(
                subsidiary=sub,
                category="العتاد والتجهيزات",
                name="خطأ بدون سنوات",
                original_value=Decimal("50000.00"),
                acquired_on=date(2026, 1, 1),
                valuation_method=Asset.ValuationMethod.DEPRECIATION,
                useful_life_years=None,
            )

    with pytest.raises(IntegrityError):
        with transaction.atomic():
            AssetValuation.objects.create(
                asset=mkt_asset,
                fiscal_year=fy_2026,  # type: ignore[arg-type]
                market_value=Decimal("-1.00"),
            )
