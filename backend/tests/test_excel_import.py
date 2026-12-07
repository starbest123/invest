"""Tests for Excel (.xlsx) template, parse, and atomic commit endpoints (admin only)."""

from datetime import date
from decimal import Decimal
from io import BytesIO

import pytest
from django.contrib.auth import get_user_model
from openpyxl import Workbook, load_workbook
from rest_framework.test import APIClient

from apps.capital.models import AllocationMovement, CapitalMovement
from apps.capital.services import get_pool_balance, verify_capital_balance
from apps.companies.models import Company, CompanySplit, EffortAssignment, Participation
from apps.companies.services import (
    create_company,
    create_participation,
    create_person,
    rebalance_effort_assignments,
)
from apps.core.models import AppUser, AuditLog
from apps.core.services import create_app_user, create_fiscal_year

User = get_user_model()


def _make_xlsx_bytes(sheet_name: str, headers: list[str], rows: list[list[object]]) -> BytesIO:
    wb = Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = sheet_name
    ws.append(headers)
    for row in rows:
        ws.append(row)
    buf = BytesIO()
    wb.save(buf)
    buf.seek(0)
    buf.name = "external.xlsx"
    return buf


def _make_admin(username: str = "admin_u"):
    return create_app_user(username=username, password="p", role=AppUser.Role.ADMIN).user


def _make_partner(username: str = "partner_u"):
    return create_app_user(username=username, password="p", role=AppUser.Role.EFFORT_PARTNER).user


@pytest.mark.django_db
def test_excel_import_requires_admin_role():
    partner_user = _make_partner("partner1")
    client = APIClient()
    client.force_authenticate(user=partner_user)

    assert client.get("/api/imports/excel/template/").status_code == 403

    xlsx = _make_xlsx_bytes("الشركات", ["اسم الشركة"], [["KDS"]])
    assert client.post("/api/imports/excel/parse/", {"file": xlsx}, format="multipart").status_code == 403

    resp = client.post(
        "/api/imports/excel/commit/",
        {"target_type": "companies", "column_mapping": {}, "row_mappings": [], "rows": []},
        format="json",
    )
    assert resp.status_code == 403


@pytest.mark.django_db
def test_excel_template_download_contains_4_sheets_and_reference():
    admin = _make_admin("admin_tpl")
    create_company(
        name="KDS الأم",
        founded_on=date(2020, 1, 1),
        company_type=Company.CompanyType.PARENT,
        actor=admin,
    )
    p = create_person(full_name="أحمد علي", actor=admin)
    create_participation(person=p, kind=Participation.Kind.EFFORT_AND_MONEY, started_on=date(2025, 1, 1), actor=admin)

    client = APIClient()
    client.force_authenticate(user=admin)
    resp = client.get("/api/imports/excel/template/")
    assert resp.status_code == 200
    assert "spreadsheetml" in resp["Content-Type"]

    wb = load_workbook(BytesIO(resp.content))
    assert wb.sheetnames == ["الشركات", "المشاركون", "نسب الجهد", "رأس المال والتخصيص", "المرجع_الحالي"]
    for name in wb.sheetnames:
        assert wb[name].sheet_view.rightToLeft is True

    ref_rows = list(wb["المرجع_الحالي"].iter_rows(values_only=True))
    assert any(r[2] == "KDS الأم" for r in ref_rows)
    assert any(r[2] == "أحمد علي" for r in ref_rows)


@pytest.mark.django_db
def test_excel_parse_external_columns_and_row_suggestions_readonly():
    admin = _make_admin("admin_parse")
    existing = create_company(
        name="5G",
        founded_on=date(2022, 1, 1),
        company_type=Company.CompanyType.SUBSIDIARY,
        sector="اتصالات",
        actor=admin,
    )

    # External file with custom column headers
    xlsx = _make_xlsx_bytes(
        "ورقة_خارجية",
        ["الاسم التجاري", "التصنيف", "تاريخ التأسيس", "المجال", "جهد", "مال"],
        [
            ["5G", "فرعية", "2022-01-01", "تقنية", "65%", "35%"],
            ["Tirget", "فرعية", "2024-05-10", "تسويق", "60%", "40%"],
        ],
    )

    client = APIClient()
    client.force_authenticate(user=admin)
    resp = client.post(
        "/api/imports/excel/parse/",
        {"file": xlsx, "target_type": "companies"},
        format="multipart",
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["target_type"] == "companies"
    assert data["columns"] == ["الاسم التجاري", "التصنيف", "تاريخ التأسيس", "المجال", "جهد", "مال"]
    assert len(data["rows"]) == 2
    assert data["rows"][0]["suggested_action"] == "link"
    assert data["rows"][0]["suggested_target_id"] == existing.pk
    assert data["rows"][0]["match_status"] == "auto_matched"
    assert data["rows"][1]["suggested_action"] == "create_new"
    assert data["rows"][1]["match_status"] == "new"
    # Read-only check: Tirget was NOT created during parse
    assert not Company.objects.filter(name="Tirget").exists()


@pytest.mark.django_db
def test_excel_commit_companies_link_and_create_atomic():
    admin = _make_admin("admin_co")
    existing = create_company(
        name="5G",
        founded_on=date(2022, 1, 1),
        company_type=Company.CompanyType.SUBSIDIARY,
        sector="قديم",
        actor=admin,
    )

    client = APIClient()
    client.force_authenticate(user=admin)
    payload = {
        "target_type": "companies",
        "decision_ref": "DEC-CO-2026",
        "file_name": "companies.xlsx",
        "column_mapping": {
            "name": "الاسم التجاري",
            "company_type": "التصنيف",
            "founded_on": "تاريخ التأسيس",
            "sector": "المجال",
            "effort_share": "جهد",
            "money_share": "مال",
        },
        "row_mappings": [
            {"row_index": 2, "action": "link", "target_id": existing.pk},
            {"row_index": 3, "action": "create_new", "target_id": None},
        ],
        "rows": [
            {
                "row_index": 2,
                "raw": {
                    "الاسم التجاري": "5G",
                    "التصنيف": "فرعية",
                    "تاريخ التأسيس": "2022-01-01",
                    "المجال": "اتصالات حديثة",
                    "جهد": "65%",
                    "مال": "35%",
                },
            },
            {
                "row_index": 3,
                "raw": {
                    "الاسم التجاري": "Tirget",
                    "التصنيف": "فرعية",
                    "تاريخ التأسيس": "2024-05-10",
                    "المجال": "تسويق",
                    "جهد": "0.70",
                    "مال": "0.30",
                },
            },
        ],
    }
    resp = client.post("/api/imports/excel/commit/", payload, format="json")
    assert resp.status_code == 201
    res = resp.json()
    assert res["linked_count"] == 1
    assert res["created_count"] == 1

    existing.refresh_from_db()
    assert existing.sector == "اتصالات حديثة"
    tirget = Company.objects.get(name="Tirget")
    assert CompanySplit.objects.filter(subsidiary=tirget, effort_share=Decimal("0.70000000")).exists()
    assert AuditLog.objects.filter(action="excel_import_commit").exists()


@pytest.mark.django_db
def test_excel_commit_effort_assignments_rejects_imbalance_atomically():
    admin = _make_admin("admin_eff")
    sub = create_company(
        name="5G",
        founded_on=date(2022, 1, 1),
        company_type=Company.CompanyType.SUBSIDIARY,
        actor=admin,
    )
    p1 = create_person(full_name="شريك 1", actor=admin)
    p2 = create_person(full_name="شريك 2", actor=admin)
    part1 = create_participation(person=p1, kind=Participation.Kind.EFFORT_ONLY, started_on=date(2025, 1, 1), actor=admin)
    part2 = create_participation(person=p2, kind=Participation.Kind.EFFORT_AND_MONEY, started_on=date(2025, 1, 1), actor=admin)

    client = APIClient()
    client.force_authenticate(user=admin)
    # 60% + 30% = 90% != 100% -> must fail atomically
    payload = {
        "target_type": "effort_assignments",
        "column_mapping": {
            "subsidiary": "الشركة",
            "participant": "الشريك",
            "effort_ratio": "النسبة",
            "effective_from": "السريان",
            "decision_ref": "",
        },
        "row_mappings": [
            {"row_index": 2, "action": "create_new", "subsidiary_id": sub.pk, "participation_id": part1.pk},
            {"row_index": 3, "action": "create_new", "subsidiary_id": sub.pk, "participation_id": part2.pk},
        ],
        "rows": [
            {"row_index": 2, "raw": {"الشركة": "5G", "الشريك": "شريك 1", "النسبة": "60%", "السريان": "2026-01-01"}},
            {"row_index": 3, "raw": {"الشركة": "5G", "الشريك": "شريك 2", "النسبة": "30%", "السريان": "2026-01-01"}},
        ],
    }
    resp = client.post("/api/imports/excel/commit/", payload, format="json")
    assert resp.status_code == 400
    assert "100%" in resp.json()["detail"]
    assert EffortAssignment.objects.count() == 0

    # Fix to 60% + 40% = 100%
    payload["rows"][1]["raw"]["النسبة"] = "40%"
    ok_resp = client.post("/api/imports/excel/commit/", payload, format="json")
    assert ok_resp.status_code == 201
    assert EffortAssignment.objects.filter(subsidiary=sub).count() == 2


@pytest.mark.django_db
def test_excel_commit_capital_opening_atomic_and_rollback_on_error():
    admin = _make_admin("admin_cap")
    create_fiscal_year(year=2026, created_by=admin)
    create_company(
        name="الأم",
        founded_on=date(2020, 1, 1),
        company_type=Company.CompanyType.PARENT,
        actor=admin,
    )
    sub = create_company(
        name="KDS",
        founded_on=date(2021, 1, 1),
        company_type=Company.CompanyType.SUBSIDIARY,
        actor=admin,
    )
    p1 = create_person(full_name="مصباح كمال", actor=admin)
    part1 = create_participation(
        person=p1, kind=Participation.Kind.EFFORT_AND_MONEY, started_on=date(2025, 1, 1), actor=admin
    )
    rebalance_effort_assignments(
        subsidiary=sub,
        effective_from=date(2026, 1, 1),
        assignments=[(part1, Decimal("1.00000000"))],
        decision_ref="INIT",
        actor=admin,
    )

    client = APIClient()
    client.force_authenticate(user=admin)

    # First test rollback when second row has invalid subsidiary
    bad_payload = {
        "target_type": "capital_opening",
        "column_mapping": {
            "participant": "المشارك",
            "subsidiary": "الفرعية",
            "amount": "المبلغ",
            "effective_on": "التاريخ",
            "decision_ref": "",
        },
        "row_mappings": [
            {"row_index": 2, "action": "link", "target_id": part1.pk, "subsidiary_id": sub.pk},
            {"row_index": 3, "action": "create_new", "target_id": None},
        ],
        "rows": [
            {"row_index": 2, "raw": {"المشارك": "مصباح كمال", "الفرعية": "KDS", "المبلغ": "500000.00", "التاريخ": "2026-01-01"}},
            {"row_index": 3, "raw": {"المشارك": "مستثمر جديد", "الفرعية": "شركة غير موجودة", "المبلغ": "200000.00", "التاريخ": "2026-01-01"}},
        ],
    }
    bad_resp = client.post("/api/imports/excel/commit/", bad_payload, format="json")
    assert bad_resp.status_code == 400
    assert CapitalMovement.objects.count() == 0
    assert AllocationMovement.objects.count() == 0
    assert not Participation.objects.filter(person__full_name="مستثمر جديد").exists()

    # Now valid commit: 500000 allocated to KDS + 200000 unallocated for new investor
    good_payload = {
        **bad_payload,
        "rows": [
            {"row_index": 2, "raw": {"المشارك": "مصباح كمال", "الفرعية": "KDS", "المبلغ": "500000.00", "التاريخ": "2026-01-01"}},
            {"row_index": 3, "raw": {"المشارك": "مستثمر جديد", "الفرعية": "غير مخصّص", "المبلغ": "200000.00", "التاريخ": "2026-01-01"}},
        ],
    }
    good_resp = client.post("/api/imports/excel/commit/", good_payload, format="json")
    assert good_resp.status_code == 201
    assert get_pool_balance() == Decimal("700000.00")
    verify_capital_balance()
    assert Participation.objects.filter(person__full_name="مستثمر جديد").exists()
