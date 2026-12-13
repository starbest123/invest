"""Tests for asset useful life editing and yearly market valuation."""

from datetime import date
from decimal import Decimal

import pytest
from django.contrib.auth import get_user_model
from django.db import IntegrityError, transaction

from apps.assets.exceptions import AssetValidationError
from apps.assets.models import Asset, AssetValuation, DepreciationEntry
from apps.assets.services import (
    approve_asset,
    compute_asset_display_schedule,
    compute_asset_state_for_year,
    create_asset,
    generate_depreciation_entries_for_year,
    get_subsidiary_net_investments_by_category,
    resolve_asset_market_valuation,
    set_asset_market_valuation,
    update_asset,
)
from apps.companies.models import Company
from apps.companies.services import create_company, get_company_archive_readiness
from apps.core.models import AuditLog
from apps.core.services import create_fiscal_year
from apps.reports.services import generate_report_data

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


@pytest.mark.django_db
def test_create_market_value_asset_and_budget_integration(
    asset_edit_setup: dict[str, object],
) -> None:
    """Market-valued assets bypass linear depreciation, feed budgets, and accept 0.00."""
    sub: Company = asset_edit_setup["sub"]  # type: ignore[assignment]
    admin = asset_edit_setup["admin_user"]
    fy_2026 = asset_edit_setup["fy_2026"]
    fy_2027 = asset_edit_setup["fy_2027"]

    asset = create_asset(
        subsidiary=sub,
        category="العتاد والتجهيزات",
        name="CNC جديد",
        original_value=Decimal("1320000.00"),
        acquired_on=date(2022, 1, 1),
        valuation_method=Asset.ValuationMethod.MARKET_VALUE,
        useful_life_years=None,
        entered_by=admin,
    )
    approve_asset(asset=asset, approved_by=admin)
    assert asset.valuation_method == Asset.ValuationMethod.MARKET_VALUE
    assert asset.useful_life_years is None

    # Unvalued fallback -> original_value with needs_valuation=True
    val, needs_val, note = resolve_asset_market_valuation(asset=asset, fiscal_year=fy_2026)  # type: ignore[arg-type]
    assert val == Decimal("1320000.00")
    assert needs_val is True
    assert note == ""

    state_unvalued = compute_asset_state_for_year(asset=asset, fiscal_year=fy_2026)  # type: ignore[arg-type]
    assert state_unvalued.amount == Decimal("0.00")
    assert state_unvalued.accumulated_after == Decimal("0.00")
    assert state_unvalued.net_after == Decimal("1320000.00")
    assert state_unvalued.days_counted == 0

    # Explicit 2026 market valuation flows directly into budget net investments
    set_asset_market_valuation(
        asset=asset,
        fiscal_year=fy_2026,  # type: ignore[arg-type]
        market_value=Decimal("1150000.00"),
        note="تقدير السوق 2026",
        actor=admin,
    )
    val2, needs_val2, note2 = resolve_asset_market_valuation(asset=asset, fiscal_year=fy_2026)  # type: ignore[arg-type]
    assert val2 == Decimal("1150000.00")
    assert needs_val2 is False
    assert note2 == "تقدير السوق 2026"

    by_cat = get_subsidiary_net_investments_by_category(subsidiary=sub, fiscal_year=fy_2026)  # type: ignore[arg-type]
    assert by_cat["العتاد والتجهيزات"] == Decimal("1150000.00")

    # Unvalued 2027 carries forward prior 2026 market valuation with needs_valuation=True
    val_2027, needs_2027, _ = resolve_asset_market_valuation(asset=asset, fiscal_year=fy_2027)  # type: ignore[arg-type]
    assert val_2027 == Decimal("1150000.00")
    assert needs_2027 is True

    # Setting 0.00 is valid and flows into budgets
    set_asset_market_valuation(
        asset=asset,
        fiscal_year=fy_2027,  # type: ignore[arg-type]
        market_value=Decimal("0.00"),
        note="توقف كلي",
        actor=admin,
    )
    by_cat_2027 = get_subsidiary_net_investments_by_category(subsidiary=sub, fiscal_year=fy_2027)  # type: ignore[arg-type]
    assert by_cat_2027["العتاد والتجهيزات"] == Decimal("0.00")

    # Freezing 2026 via generate_depreciation_entries_for_year locks net_after=1,150,000.00
    entries = generate_depreciation_entries_for_year(
        subsidiary=sub,
        fiscal_year=fy_2026,  # type: ignore[arg-type]
        budget_id=2026,
        actor=admin,
    )
    assert len(entries) == 1
    assert entries[0].amount == Decimal("0.00")
    assert entries[0].accumulated_after == Decimal("0.00")
    assert entries[0].net_after == Decimal("1150000.00")
    assert compute_asset_display_schedule(asset=asset) == []


@pytest.mark.django_db
def test_market_valuation_blocked_on_locked_year_or_non_market_asset(
    asset_edit_setup: dict[str, object],
) -> None:
    """Cannot set market valuation on depreciation assets or already-locked fiscal years."""
    sub: Company = asset_edit_setup["sub"]  # type: ignore[assignment]
    admin = asset_edit_setup["admin_user"]
    fy_2026 = asset_edit_setup["fy_2026"]

    dep_asset = create_asset(
        subsidiary=sub,
        category="العتاد والتجهيزات",
        name="حاسوب",
        original_value=Decimal("100000.00"),
        acquired_on=date(2026, 1, 1),
        useful_life_years=5,
        entered_by=admin,
    )
    with pytest.raises(AssetValidationError):
        set_asset_market_valuation(
            asset=dep_asset,
            fiscal_year=fy_2026,  # type: ignore[arg-type]
            market_value=Decimal("90000.00"),
            actor=admin,
        )

    mkt_asset = create_asset(
        subsidiary=sub,
        category="العتاد والتجهيزات",
        name="Press",
        original_value=Decimal("1196000.00"),
        acquired_on=date(2024, 11, 9),
        valuation_method=Asset.ValuationMethod.MARKET_VALUE,
        entered_by=admin,
    )
    approve_asset(asset=mkt_asset, approved_by=admin)
    generate_depreciation_entries_for_year(
        subsidiary=sub,
        fiscal_year=fy_2026,  # type: ignore[arg-type]
        budget_id=101,
        actor=admin,
    )
    with pytest.raises(AssetValidationError):
        set_asset_market_valuation(
            asset=mkt_asset,
            fiscal_year=fy_2026,  # type: ignore[arg-type]
            market_value=Decimal("1000000.00"),
            actor=admin,
        )


@pytest.mark.django_db
def test_update_asset_life_before_and_after_locked_year(
    asset_edit_setup: dict[str, object],
) -> None:
    """Editing useful_life_years works cleanly before locking and prospectively after locking."""
    sub: Company = asset_edit_setup["sub"]  # type: ignore[assignment]
    admin = asset_edit_setup["admin_user"]
    fys = asset_edit_setup["fys"]

    # Case A: Before any locked year (like Mixeur in 2026)
    mixeur = create_asset(
        subsidiary=sub,
        category="العتاد والتجهيزات",
        name="Mixeur",
        original_value=Decimal("27000.00"),
        acquired_on=date(2024, 6, 1),
        useful_life_years=10,
        entered_by=admin,
    )
    approve_asset(asset=mixeur, approved_by=admin)
    assert compute_asset_state_for_year(asset=mixeur, fiscal_year=fys[2026]).amount == Decimal("2700.00")

    update_asset(asset=mixeur, actor=admin, useful_life_years=5, reason="تعديل المدة")
    mixeur.refresh_from_db()
    assert mixeur.useful_life_years == 5
    assert compute_asset_state_for_year(asset=mixeur, fiscal_year=fys[2026]).amount == Decimal("5400.00")
    assert AuditLog.objects.filter(action="update_asset", object_id=str(mixeur.pk)).exists()

    # Case B: After 2026 is locked in DepreciationEntry
    machine = create_asset(
        subsidiary=sub,
        category="العتاد والتجهيزات",
        name="آلة تعبئة",
        original_value=Decimal("120000.00"),
        acquired_on=date(2026, 1, 1),
        useful_life_years=4,
        entered_by=admin,
    )
    approve_asset(asset=machine, approved_by=admin)
    generate_depreciation_entries_for_year(
        subsidiary=sub,
        fiscal_year=fys[2026],
        budget_id=2026,
        actor=admin,
    )
    # Reject shrinking useful_life_years so end_of_life <= 2026-12-31
    with pytest.raises(AssetValidationError):
        update_asset(asset=machine, actor=admin, useful_life_years=1)

    # Extend useful_life_years from 4 -> 7 (remaining 90,000 over 6 remaining years = 15,000/yr)
    update_asset(asset=machine, actor=admin, useful_life_years=7, reason="تمديد العمر")
    s_2026 = compute_asset_state_for_year(asset=machine, fiscal_year=fys[2026])
    assert s_2026.amount == Decimal("30000.00")
    assert s_2026.net_after == Decimal("90000.00")

    for yr in range(2027, 2033):
        st = compute_asset_state_for_year(asset=machine, fiscal_year=fys[yr])
        assert st.amount == Decimal("15000.00")
    assert compute_asset_state_for_year(asset=machine, fiscal_year=fys[2032]).net_after == Decimal("0.00")


@pytest.mark.django_db
def test_switch_asset_between_depreciation_and_market_value(
    asset_edit_setup: dict[str, object],
) -> None:
    """Switching methods validates useful_life_years and records audit trail."""
    sub: Company = asset_edit_setup["sub"]  # type: ignore[assignment]
    admin = asset_edit_setup["admin_user"]

    asset = create_asset(
        subsidiary=sub,
        category="العتاد والتجهيزات",
        name="CNC قديم",
        original_value=Decimal("1150000.00"),
        acquired_on=date(2021, 1, 1),
        useful_life_years=15,
        entered_by=admin,
    )
    approve_asset(asset=asset, approved_by=admin)

    update_asset(
        asset=asset,
        actor=admin,
        valuation_method=Asset.ValuationMethod.MARKET_VALUE,
        reason="التقييم بالسوق",
    )
    asset.refresh_from_db()
    assert asset.valuation_method == Asset.ValuationMethod.MARKET_VALUE
    assert asset.useful_life_years is None

    # Switching back without useful_life_years must fail
    with pytest.raises(AssetValidationError):
        update_asset(
            asset=asset,
            actor=admin,
            valuation_method=Asset.ValuationMethod.DEPRECIATION,
        )

    # Switching back with useful_life_years=10 succeeds
    update_asset(
        asset=asset,
        actor=admin,
        valuation_method=Asset.ValuationMethod.DEPRECIATION,
        useful_life_years=10,
    )
    asset.refresh_from_db()
    assert asset.valuation_method == Asset.ValuationMethod.DEPRECIATION
    assert asset.useful_life_years == 10


@pytest.mark.django_db
def test_company_archive_preview_and_report_support_market_value(
    asset_edit_setup: dict[str, object],
) -> None:
    """Archive preview and assets_depreciation report use market valuation without error."""
    sub: Company = asset_edit_setup["sub"]  # type: ignore[assignment]
    admin = asset_edit_setup["admin_user"]
    fy_2026 = asset_edit_setup["fy_2026"]

    mkt = create_asset(
        subsidiary=sub,
        category="العتاد والتجهيزات",
        name="آلة قص",
        original_value=Decimal("500000.00"),
        acquired_on=date(2024, 1, 1),
        valuation_method=Asset.ValuationMethod.MARKET_VALUE,
        entered_by=admin,
    )
    approve_asset(asset=mkt, approved_by=admin)
    set_asset_market_valuation(
        asset=mkt,
        fiscal_year=fy_2026,  # type: ignore[arg-type]
        market_value=Decimal("420000.00"),
        actor=admin,
    )

    preview = get_company_archive_readiness(company=sub)
    assert preview["assets_total_net"] == "420000.00"

    report = generate_report_data(
        report_type="assets_depreciation",
        company_id=sub.pk,
        fiscal_year_id=fy_2026.pk,  # type: ignore[union-attr]
    )
    assert report["rows"][0]["net_after"] == "420000.00"
    assert report["rows"][0]["valuation_method"] == "تقييم سوقي سنوي"


@pytest.fixture()
def api_auth_setup() -> dict[str, object]:
    """Create admin and two effort partners assigned to Sub A and Sub B."""
    from apps.companies.models import Participation
    from apps.companies.services import (
        create_participation,
        create_person,
        rebalance_effort_assignments,
    )
    from apps.core.models import AppUser
    from apps.core.services import create_app_user

    p_admin = create_person(full_name="Admin API")
    p_a = create_person(full_name="Partner A API")
    p_b = create_person(full_name="Partner B API")

    admin_u = create_app_user(
        username="admin_api_val",
        password="password123",
        role=AppUser.Role.ADMIN,
        person=p_admin,
    )
    partner_a_u = create_app_user(
        username="partner_a_val",
        password="password123",
        role=AppUser.Role.EFFORT_PARTNER,
        person=p_a,
    )
    partner_b_u = create_app_user(
        username="partner_b_val",
        password="password123",
        role=AppUser.Role.EFFORT_PARTNER,
        person=p_b,
    )

    create_company(
        name="API Parent",
        founded_on=date(2024, 1, 1),
        company_type=Company.CompanyType.PARENT,
        actor=admin_u.user,
    )
    sub_a = create_company(
        name="Sub A",
        founded_on=date(2024, 1, 1),
        company_type=Company.CompanyType.SUBSIDIARY,
        actor=admin_u.user,
    )
    sub_b = create_company(
        name="Sub B",
        founded_on=date(2024, 1, 1),
        company_type=Company.CompanyType.SUBSIDIARY,
        actor=admin_u.user,
    )
    part_a = create_participation(
        person=p_a,
        kind=Participation.Kind.EFFORT_ONLY,
        started_on=date(2024, 1, 1),
        actor=admin_u.user,
    )
    part_b = create_participation(
        person=p_b,
        kind=Participation.Kind.EFFORT_ONLY,
        started_on=date(2024, 1, 1),
        actor=admin_u.user,
    )
    rebalance_effort_assignments(
        subsidiary=sub_a,
        effective_from=date(2024, 1, 1),
        assignments=[(part_a, Decimal("1.00"))],
        decision_ref="DEC-A",
        actor=admin_u.user,
    )
    rebalance_effort_assignments(
        subsidiary=sub_b,
        effective_from=date(2024, 1, 1),
        assignments=[(part_b, Decimal("1.00"))],
        decision_ref="DEC-B",
        actor=admin_u.user,
    )
    fy_2026 = create_fiscal_year(year=2026, created_by=admin_u.user)
    fy_2027 = create_fiscal_year(year=2027, created_by=admin_u.user)

    return {
        "admin": admin_u.user,
        "partner_a": partner_a_u.user,
        "partner_b": partner_b_u.user,
        "sub_a": sub_a,
        "sub_b": sub_b,
        "fy_2026": fy_2026,
        "fy_2027": fy_2027,
    }


@pytest.mark.django_db
def test_api_create_market_value_asset_and_list_with_fiscal_year_filter(
    api_auth_setup: dict[str, object],
) -> None:
    """POST creates market_value asset without useful_life_years; GET supports fiscal_year filter."""
    from rest_framework.test import APIClient

    client = APIClient()
    client.force_authenticate(user=api_auth_setup["admin"])  # type: ignore[arg-type]
    sub_a: Company = api_auth_setup["sub_a"]  # type: ignore[assignment]

    res = client.post(
        "/api/assets/",
        {
            "subsidiary_id": sub_a.pk,
            "category": "العتاد والتجهيزات",
            "name": "CNC جديد",
            "original_value": "1320000.00",
            "acquired_on": "2022-01-01",
            "valuation_method": "market_value",
        },
        format="json",
    )
    assert res.status_code == 201
    asset_id = res.data["id"]

    list_res = client.get("/api/assets/?fiscal_year=2026")
    assert list_res.status_code == 200
    row = next(r for r in list_res.data if r["id"] == asset_id)
    assert row["valuation_method"] == "market_value"
    assert row["useful_life_years"] is None
    assert row["needs_valuation"] is True
    assert row["year_depreciation"] == "0.00"
    assert row["net_value"] == "1320000.00"
    assert row["fiscal_year_label"] == "2026"
    assert row["valuations"] == []


@pytest.mark.django_db
def test_api_patch_asset_life_and_valuation_method_permissions(
    api_auth_setup: dict[str, object],
) -> None:
    """Admin can edit approved assets; effort partner can only edit own draft assets."""
    from rest_framework.test import APIClient

    admin_client = APIClient()
    admin_client.force_authenticate(user=api_auth_setup["admin"])  # type: ignore[arg-type]
    partner_a_client = APIClient()
    partner_a_client.force_authenticate(user=api_auth_setup["partner_a"])  # type: ignore[arg-type]
    partner_b_client = APIClient()
    partner_b_client.force_authenticate(user=api_auth_setup["partner_b"])  # type: ignore[arg-type]

    sub_a: Company = api_auth_setup["sub_a"]  # type: ignore[assignment]

    # Partner A creates a draft asset in Sub A
    create_res = partner_a_client.post(
        "/api/assets/",
        {
            "subsidiary_id": sub_a.pk,
            "category": "العتاد والتجهيزات",
            "name": "Mixeur",
            "original_value": "27000.00",
            "acquired_on": "2024-06-01",
            "useful_life_years": 10,
        },
        format="json",
    )
    assert create_res.status_code == 201
    asset_id = create_res.data["id"]

    # Partner B cannot edit Partner A's draft asset
    assert (
        partner_b_client.patch(
            f"/api/assets/{asset_id}/",
            {"useful_life_years": 8},
            format="json",
        ).status_code
        == 403
    )

    # Partner A can edit own draft asset
    res_draft = partner_a_client.patch(
        f"/api/assets/{asset_id}/",
        {"useful_life_years": 8},
        format="json",
    )
    assert res_draft.status_code == 200
    assert res_draft.data["useful_life_years"] == 8

    # Admin approves the asset
    assert admin_client.post(f"/api/assets/{asset_id}/approve/", {}, format="json").status_code == 200

    # Partner A can no longer edit approved asset's years
    assert (
        partner_a_client.patch(
            f"/api/assets/{asset_id}/",
            {"useful_life_years": 5},
            format="json",
        ).status_code
        == 403
    )

    # Admin edits approved asset's years -> 5 and checks updated 2026 depreciation (5,400.00)
    res_admin = admin_client.patch(
        f"/api/assets/{asset_id}/",
        {"useful_life_years": 5},
        format="json",
    )
    assert res_admin.status_code == 200
    list_res = admin_client.get("/api/assets/?fiscal_year=2026")
    row = next(r for r in list_res.data if r["id"] == asset_id)
    assert row["useful_life_years"] == 5
    assert row["year_depreciation"] == "5400.00"


@pytest.mark.django_db
def test_api_put_market_valuation_permissions_and_lock(
    api_auth_setup: dict[str, object],
) -> None:
    """Admin and owning effort partner can set market valuation on open years (incl. 0.00); locked years return 400."""
    from rest_framework.test import APIClient

    admin_client = APIClient()
    admin_client.force_authenticate(user=api_auth_setup["admin"])  # type: ignore[arg-type]
    partner_a_client = APIClient()
    partner_a_client.force_authenticate(user=api_auth_setup["partner_a"])  # type: ignore[arg-type]
    partner_b_client = APIClient()
    partner_b_client.force_authenticate(user=api_auth_setup["partner_b"])  # type: ignore[arg-type]

    sub_a: Company = api_auth_setup["sub_a"]  # type: ignore[assignment]
    fy_2026 = api_auth_setup["fy_2026"]

    create_res = admin_client.post(
        "/api/assets/",
        {
            "subsidiary_id": sub_a.pk,
            "category": "العتاد والتجهيزات",
            "name": "Press",
            "original_value": "1196000.00",
            "acquired_on": "2024-11-09",
            "valuation_method": "market_value",
        },
        format="json",
    )
    asset_id = create_res.data["id"]

    # Partner B forbidden
    assert (
        partner_b_client.put(
            f"/api/assets/{asset_id}/valuations/{fy_2026.pk}/",  # type: ignore[attr-defined]
            {"market_value": "1000000.00"},
            format="json",
        ).status_code
        == 403
    )

    # Partner A allowed on open year
    put_res = partner_a_client.put(
        f"/api/assets/{asset_id}/valuations/{fy_2026.pk}/",  # type: ignore[attr-defined]
        {"market_value": "1100000.00", "note": "تقدير السوق"},
        format="json",
    )
    assert put_res.status_code == 200
    assert put_res.data["market_value"] == "1100000.00"

    list_res = admin_client.get(f"/api/assets/?fiscal_year_id={fy_2026.pk}")  # type: ignore[attr-defined]
    row = next(r for r in list_res.data if r["id"] == asset_id)
    assert row["needs_valuation"] is False
    assert row["net_value"] == "1100000.00"
    assert row["current_valuation_note"] == "تقدير السوق"
    assert len(row["valuations"]) == 1

    # 0.00 accepted
    zero_res = admin_client.put(
        f"/api/assets/{asset_id}/valuations/{fy_2026.pk}/",  # type: ignore[attr-defined]
        {"market_value": "0.00", "note": "بلا قيمة"},
        format="json",
    )
    assert zero_res.status_code == 200
    assert zero_res.data["market_value"] == "0.00"

    # Lock 2026 via DepreciationEntry -> PUT now returns 400
    generate_depreciation_entries_for_year(
        subsidiary=sub_a,
        fiscal_year=fy_2026,  # type: ignore[arg-type]
        budget_id=2026,
        actor=api_auth_setup["admin"],
    )
    locked_res = admin_client.put(
        f"/api/assets/{asset_id}/valuations/{fy_2026.pk}/",  # type: ignore[attr-defined]
        {"market_value": "900000.00"},
        format="json",
    )
    assert locked_res.status_code == 400


@pytest.mark.django_db
def test_fix_locked_market_value_switched_to_depreciation_uses_carrying_basis(
    asset_edit_setup: dict[str, object],
) -> None:
    """Finding #1: Switching a locked market_value asset to depreciation amortizes from locked net_after to 0.00."""
    sub: Company = asset_edit_setup["sub"]  # type: ignore[assignment]
    admin = asset_edit_setup["admin_user"]
    fys = asset_edit_setup["fys"]

    asset = create_asset(
        subsidiary=sub,
        category="العتاد والتجهيزات",
        name="CNC محوّل",
        original_value=Decimal("1320000.00"),
        acquired_on=date(2022, 1, 1),
        valuation_method=Asset.ValuationMethod.MARKET_VALUE,
        entered_by=admin,
    )
    approve_asset(asset=asset, approved_by=admin)
    set_asset_market_valuation(
        asset=asset,
        fiscal_year=fys[2026],
        market_value=Decimal("1100000.00"),
        actor=admin,
    )
    generate_depreciation_entries_for_year(
        subsidiary=sub,
        fiscal_year=fys[2026],
        budget_id=2026,
        actor=admin,
    )

    # Switch to 10-year linear depreciation (2022..2031 -> 5 remaining years 2027..2031 = 220,000/yr)
    update_asset(
        asset=asset,
        actor=admin,
        valuation_method=Asset.ValuationMethod.DEPRECIATION,
        useful_life_years=10,
    )
    s_2027 = compute_asset_state_for_year(asset=asset, fiscal_year=fys[2027])
    assert s_2027.amount == Decimal("220000.00")
    assert s_2027.net_after == Decimal("880000.00")

    s_2031 = compute_asset_state_for_year(asset=asset, fiscal_year=fys[2031])
    assert s_2031.amount == Decimal("220000.00")
    assert s_2031.net_after == Decimal("0.00")

    # Also verify 0.00 locked market_value does not resurrect back to original_value
    zero_asset = create_asset(
        subsidiary=sub,
        category="العتاد والتجهيزات",
        name="آلة صفرية",
        original_value=Decimal("500000.00"),
        acquired_on=date(2024, 1, 1),
        valuation_method=Asset.ValuationMethod.MARKET_VALUE,
        entered_by=admin,
    )
    approve_asset(asset=zero_asset, approved_by=admin)
    set_asset_market_valuation(
        asset=zero_asset,
        fiscal_year=fys[2026],
        market_value=Decimal("0.00"),
        actor=admin,
    )
    generate_depreciation_entries_for_year(
        subsidiary=sub,
        fiscal_year=fys[2026],
        budget_id=2026,
        actor=admin,
    )
    update_asset(
        asset=zero_asset,
        actor=admin,
        valuation_method=Asset.ValuationMethod.DEPRECIATION,
        useful_life_years=10,
    )
    s_zero_2027 = compute_asset_state_for_year(asset=zero_asset, fiscal_year=fys[2027])
    assert s_zero_2027.amount == Decimal("0.00")
    assert s_zero_2027.net_after == Decimal("0.00")


@pytest.mark.django_db
def test_fix_api_invalid_fiscal_year_id_and_locked_needs_valuation(
    api_auth_setup: dict[str, object],
) -> None:
    """Findings #2 & #3: Invalid fiscal_year_id does not 500; locked year sets needs_valuation=False."""
    from rest_framework.test import APIClient

    client = APIClient()
    client.force_authenticate(user=api_auth_setup["admin"])  # type: ignore[arg-type]
    sub_a: Company = api_auth_setup["sub_a"]  # type: ignore[assignment]
    fy_2026 = api_auth_setup["fy_2026"]

    # Finding #2: Non-numeric fiscal_year_id falls back gracefully (200, not 500)
    res_bad = client.get("/api/assets/?fiscal_year_id=abc")
    assert res_bad.status_code == 200

    # Finding #3: Unvalued market asset locked in 2026 must report needs_valuation=False
    create_res = client.post(
        "/api/assets/",
        {
            "subsidiary_id": sub_a.pk,
            "category": "العتاد والتجهيزات",
            "name": "آلة مقفلة",
            "original_value": "400000.00",
            "acquired_on": "2024-01-01",
            "valuation_method": "market_value",
        },
        format="json",
    )
    asset_id = create_res.data["id"]
    generate_depreciation_entries_for_year(
        subsidiary=sub_a,
        fiscal_year=fy_2026,  # type: ignore[arg-type]
        budget_id=2026,
        actor=api_auth_setup["admin"],
    )
    list_res = client.get(f"/api/assets/?fiscal_year_id={fy_2026.pk}")  # type: ignore[attr-defined]
    row = next(r for r in list_res.data if r["id"] == asset_id)
    assert row["is_year_locked"] is True
    assert row["needs_valuation"] is False
