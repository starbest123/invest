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


def _make_multi_sheet_xlsx(sheets_spec: list[tuple[str, list[str], list[list[object]]]]) -> BytesIO:
    wb = Workbook()
    first = True
    for title, headers, rows in sheets_spec:
        ws = wb.active if first else wb.create_sheet()
        first = False
        assert ws is not None
        ws.title = title
        if headers:
            ws.append(headers)
        for row in rows:
            ws.append(row)
    buf = BytesIO()
    wb.save(buf)
    buf.seek(0)
    buf.name = "multi_import.xlsx"
    return buf


@pytest.mark.django_db
def test_excel_parse_multi_sheet_ignores_reference_and_empty_sheets():
    admin = _make_admin("admin_multi_parse")
    xlsx = _make_multi_sheet_xlsx(
        [
            ("الشركات", ["اسم الشركة", "النوع (أم/فرعية)", "تاريخ التأسيس", "القطاع", "حصة الجهد", "حصة المال"], [["Tirget", "فرعية", "2024-01-01", "تسويق", "65%", "35%"]]),
            ("المشاركون", ["الاسم الكامل", "نوع المشاركة", "تاريخ البدء", "الهاتف"], [["سالم عمر", "جهد ومال", "2025-01-01", "0550000001"]]),
            ("ورقة_فارغة", [], []),
            ("نسب الجهد", ["الشركة الفرعية", "المشارك", "نسبة الجهد", "تاريخ السريان"], []),
            ("المرجع_الحالي", ["النوع", "المعرف", "الاسم"], [["شركة", 1, "KDS"]]),
        ]
    )

    client = APIClient()
    client.force_authenticate(user=admin)
    resp = client.post("/api/imports/excel/parse/", {"file": xlsx}, format="multipart")
    assert resp.status_code == 200
    data = resp.json()

    parsed_names = [s["sheet_name"] for s in data["parsed_sheets"]]
    assert "المرجع_الحالي" not in parsed_names
    assert "ورقة_فارغة" not in parsed_names
    assert parsed_names == ["الشركات", "المشاركون", "نسب الجهد"]

    by_name = {s["sheet_name"]: s for s in data["parsed_sheets"]}
    assert by_name["الشركات"]["detected_target_type"] == "companies"
    assert by_name["الشركات"]["has_data"] is True
    assert len(by_name["الشركات"]["row_suggestions"]) == 1
    assert by_name["المشاركون"]["detected_target_type"] == "participants"
    assert by_name["المشاركون"]["has_data"] is True
    assert by_name["نسب الجهد"]["detected_target_type"] == "effort_assignments"
    assert by_name["نسب الجهد"]["has_data"] is False


@pytest.mark.django_db
def test_excel_commit_multi_sheet_4_sheets_atomic_and_cross_sheet_linking():
    admin = _make_admin("admin_multi_commit")
    create_fiscal_year(year=2026, created_by=admin)
    create_company(
        name="KDS الأم",
        founded_on=date(2020, 1, 1),
        company_type=Company.CompanyType.PARENT,
        actor=admin,
    )

    client = APIClient()
    client.force_authenticate(user=admin)

    # Intentionally pass sheets out of logical order (capital_opening first, companies last)
    # to verify backend sorts and executes: companies -> participants -> effort_assignments -> capital_opening
    payload = {
        "decision_ref": "DEC-MULTI-2026",
        "file_name": "full_4_sheets.xlsx",
        "sheets": [
            {
                "sheet_name": "رأس المال والتخصيص",
                "target_type": "capital_opening",
                "column_mapping": {
                    "participant": "المشارك",
                    "subsidiary": "الشركة الفرعية",
                    "amount": "المبلغ",
                    "effective_on": "تاريخ السريان",
                    "decision_ref": "",
                },
                "row_mappings": [
                    {
                        "row_index": 2,
                        "action": "link",
                        "target_id": "temp:المشاركون:2",
                        "subsidiary_id": "temp:الشركات:2",
                    },
                    {
                        "row_index": 3,
                        "action": "link",
                        "target_id": "temp:المشاركون:3",
                        "subsidiary_id": None,
                    },
                ],
                "rows": [
                    {
                        "row_index": 2,
                        "raw": {
                            "المشارك": "شريك جهد ومال",
                            "الشركة الفرعية": "Phonist",
                            "المبلغ": "600000.00",
                            "تاريخ السريان": "2026-01-01",
                        },
                    },
                    {
                        "row_index": 3,
                        "raw": {
                            "المشارك": "مستثمر مالي",
                            "الشركة الفرعية": "غير مخصّص",
                            "المبلغ": "400000.00",
                            "تاريخ السريان": "2026-01-01",
                        },
                    },
                ],
            },
            {
                "sheet_name": "نسب الجهد",
                "target_type": "effort_assignments",
                "column_mapping": {
                    "subsidiary": "الشركة الفرعية",
                    "participant": "المشارك",
                    "effort_ratio": "نسبة الجهد",
                    "effective_from": "تاريخ السريان",
                    "decision_ref": "",
                },
                "row_mappings": [
                    {
                        "row_index": 2,
                        "action": "create_new",
                        "target_id": None,
                        "subsidiary_id": "temp:الشركات:2",
                        "participation_id": "temp:المشاركون:2",
                    }
                ],
                "rows": [
                    {
                        "row_index": 2,
                        "raw": {
                            "الشركة الفرعية": "Phonist",
                            "المشارك": "شريك جهد ومال",
                            "نسبة الجهد": "100%",
                            "تاريخ السريان": "2026-01-01",
                        },
                    }
                ],
            },
            {
                "sheet_name": "المشاركون",
                "target_type": "participants",
                "column_mapping": {
                    "full_name": "الاسم الكامل",
                    "kind": "نوع المشاركة",
                    "started_on": "تاريخ البدء",
                    "phone": "الهاتف",
                },
                "row_mappings": [
                    {"row_index": 2, "action": "create_new", "target_id": None},
                    {"row_index": 3, "action": "create_new", "target_id": None},
                ],
                "rows": [
                    {
                        "row_index": 2,
                        "raw": {
                            "الاسم الكامل": "شريك جهد ومال",
                            "نوع المشاركة": "جهد ومال",
                            "تاريخ البدء": "2026-01-01",
                            "الهاتف": "0551112233",
                        },
                    },
                    {
                        "row_index": 3,
                        "raw": {
                            "الاسم الكامل": "مستثمر مالي",
                            "نوع المشاركة": "مال فقط",
                            "تاريخ البدء": "2026-01-01",
                            "الهاتف": "",
                        },
                    },
                ],
            },
            {
                "sheet_name": "الشركات",
                "target_type": "companies",
                "column_mapping": {
                    "name": "اسم الشركة",
                    "company_type": "النوع",
                    "founded_on": "تاريخ التأسيس",
                    "sector": "القطاع",
                    "effort_share": "حصة الجهد",
                    "money_share": "حصة المال",
                },
                "row_mappings": [{"row_index": 2, "action": "create_new", "target_id": None}],
                "rows": [
                    {
                        "row_index": 2,
                        "raw": {
                            "اسم الشركة": "Phonist",
                            "النوع": "فرعية",
                            "تاريخ التأسيس": "2023-01-01",
                            "القطاع": "تجارة",
                            "حصة الجهد": "65%",
                            "حصة المال": "35%",
                        },
                    }
                ],
            },
        ],
    }

    resp = client.post("/api/imports/excel/commit/", payload, format="json")
    assert resp.status_code == 201
    res = resp.json()
    assert res["target_type"] == "multi"
    assert res["created_count"] == 4  # 1 company + 2 participants + 1 effort assignment
    assert res["linked_count"] == 2   # 2 capital_opening rows linked to temp participants

    phonist = Company.objects.get(name="Phonist")
    assert CompanySplit.objects.filter(subsidiary=phonist, effort_share=Decimal("0.65000000")).exists()
    assert EffortAssignment.objects.filter(subsidiary=phonist, effort_ratio=Decimal("1.00000000")).count() == 1
    assert get_pool_balance() == Decimal("1000000.00")
    verify_capital_balance()
    assert AuditLog.objects.filter(action="excel_import_commit", decision_ref="DEC-MULTI-2026").exists()


@pytest.mark.django_db
def test_excel_commit_multi_sheet_atomic_rollback_on_last_capital_row_failure():
    admin = _make_admin("admin_multi_rb")
    create_fiscal_year(year=2026, created_by=admin)
    create_company(
        name="KDS الأم",
        founded_on=date(2020, 1, 1),
        company_type=Company.CompanyType.PARENT,
        actor=admin,
    )

    client = APIClient()
    client.force_authenticate(user=admin)

    # 4 sheets where the LAST row in capital_opening fails (invalid subsidiary)
    payload = {
        "decision_ref": "DEC-RB-2026",
        "sheets": [
            {
                "sheet_name": "الشركات",
                "target_type": "companies",
                "column_mapping": {
                    "name": "اسم الشركة",
                    "company_type": "النوع",
                    "founded_on": "تاريخ التأسيس",
                },
                "row_mappings": [{"row_index": 2, "action": "create_new", "target_id": None}],
                "rows": [
                    {
                        "row_index": 2,
                        "raw": {"اسم الشركة": "شركة لن تحفظ", "النوع": "فرعية", "تاريخ التأسيس": "2024-01-01"},
                    }
                ],
            },
            {
                "sheet_name": "المشاركون",
                "target_type": "participants",
                "column_mapping": {
                    "full_name": "الاسم الكامل",
                    "kind": "نوع المشاركة",
                    "started_on": "تاريخ البدء",
                },
                "row_mappings": [{"row_index": 2, "action": "create_new", "target_id": None}],
                "rows": [
                    {
                        "row_index": 2,
                        "raw": {"الاسم الكامل": "مشارك لن يحفظ", "نوع المشاركة": "جهد ومال", "تاريخ البدء": "2026-01-01"},
                    }
                ],
            },
            {
                "sheet_name": "نسب الجهد",
                "target_type": "effort_assignments",
                "column_mapping": {
                    "subsidiary": "الشركة الفرعية",
                    "participant": "المشارك",
                    "effort_ratio": "نسبة الجهد",
                    "effective_from": "تاريخ السريان",
                },
                "row_mappings": [
                    {
                        "row_index": 2,
                        "action": "create_new",
                        "target_id": None,
                        "subsidiary_id": "temp:الشركات:2",
                        "participation_id": "temp:المشاركون:2",
                    }
                ],
                "rows": [
                    {
                        "row_index": 2,
                        "raw": {
                            "الشركة الفرعية": "شركة لن تحفظ",
                            "المشارك": "مشارك لن يحفظ",
                            "نسبة الجهد": "100%",
                            "تاريخ السريان": "2026-01-01",
                        },
                    }
                ],
            },
            {
                "sheet_name": "رأس المال والتخصيص",
                "target_type": "capital_opening",
                "column_mapping": {
                    "participant": "المشارك",
                    "subsidiary": "الشركة الفرعية",
                    "amount": "المبلغ",
                    "effective_on": "تاريخ السريان",
                },
                "row_mappings": [
                    {
                        "row_index": 2,
                        "action": "link",
                        "target_id": "temp:المشاركون:2",
                        "subsidiary_id": "temp:الشركات:2",
                    },
                    {
                        "row_index": 3,
                        "action": "link",
                        "target_id": "temp:المشاركون:2",
                        "subsidiary_id": None,
                    },
                ],
                "rows": [
                    {
                        "row_index": 2,
                        "raw": {
                            "المشارك": "مشارك لن يحفظ",
                            "الشركة الفرعية": "شركة لن تحفظ",
                            "المبلغ": "300000.00",
                            "تاريخ السريان": "2026-01-01",
                        },
                    },
                    {
                        "row_index": 3,
                        "raw": {
                            "المشارك": "مشارك لن يحفظ",
                            "الشركة الفرعية": "فرعية وهمية غير موجودة",
                            "المبلغ": "100000.00",
                            "تاريخ السريان": "2026-01-01",
                        },
                    },
                ],
            },
        ],
    }

    resp = client.post("/api/imports/excel/commit/", payload, format="json")
    assert resp.status_code == 400
    assert not Company.objects.filter(name="شركة لن تحفظ").exists()
    assert not Participation.objects.filter(person__full_name="مشارك لن يحفظ").exists()
    assert EffortAssignment.objects.count() == 0
    assert CapitalMovement.objects.count() == 0
    assert AllocationMovement.objects.count() == 0


def test_excel_smart_arabic_normalization_dates_and_numbers():
    from apps.imports.excel_services import (
        _normalize_text,
        _parse_date,
        _parse_decimal,
        _parse_ratio,
    )

    # Arabic normalization: tatweel, diacritics, hamza, ta marbuta, alif maqsura, Arabic/Persian digits
    assert _normalize_text("شَرِكـَةُ النَّجَاحِ ١٢") == "شركه النجاح 12"
    assert _normalize_text("أحمد مصطفى ۰۵") == "احمد مصطفي 05"

    # Dates: Excel serial number, Arabic digits, YYYY/MM/DD, DD/MM/YYYY
    assert _parse_date("45658", "تاريخ", 2) == date(2025, 1, 1)
    assert _parse_date(45658, "تاريخ", 2) == date(2025, 1, 1)
    assert _parse_date("٢٠٢٦/٠٣/٠٢", "تاريخ", 2) == date(2026, 3, 2)
    assert _parse_date("02/03/2026", "تاريخ", 2) == date(2026, 3, 2)

    # Decimals & Ratios: Arabic/Persian digits, thousands separators, non-breaking spaces
    assert _parse_decimal("١٬٢٥٠\u00a0٠٠٠.50", "المبلغ", 2) == Decimal("1250000.50")
    assert _parse_ratio("٦٥٪", "النسبة", 2) == Decimal("0.65000000")
    assert _parse_ratio("۰٫۳۵", "النسبة", 2) == Decimal("0.35000000")


@pytest.mark.django_db
def test_excel_template_contains_smart_data_validations():
    admin = _make_admin("admin_dv")
    create_company(
        name="KDS الأم",
        founded_on=date(2020, 1, 1),
        company_type=Company.CompanyType.PARENT,
        actor=admin,
    )
    create_company(
        name="5G",
        founded_on=date(2022, 1, 1),
        company_type=Company.CompanyType.SUBSIDIARY,
        actor=admin,
    )
    p = create_person(full_name="سارة محمد", actor=admin)
    create_participation(person=p, kind=Participation.Kind.EFFORT_ONLY, started_on=date(2025, 1, 1), actor=admin)

    client = APIClient()
    client.force_authenticate(user=admin)
    resp = client.get("/api/imports/excel/template/")
    assert resp.status_code == 200

    wb = load_workbook(BytesIO(resp.content))
    co_dvs = wb["الشركات"].data_validations.dataValidation
    assert any(dv.formula1 == '"أم,فرعية"' and dv.allow_blank and dv.showDropDown is False for dv in co_dvs)

    part_dvs = wb["المشاركون"].data_validations.dataValidation
    assert any(dv.formula1 == '"مال فقط,جهد فقط,جهد ومال"' and dv.allow_blank for dv in part_dvs)

    eff_dvs = wb["نسب الجهد"].data_validations.dataValidation
    assert any("المرجع_الحالي" in (dv.formula1 or "") and dv.errorStyle == "warning" for dv in eff_dvs)
    assert len(eff_dvs) >= 2

    cap_dvs = wb["رأس المال والتخصيص"].data_validations.dataValidation
    assert any("المرجع_الحالي" in (dv.formula1 or "") and dv.errorStyle == "warning" for dv in cap_dvs)
    assert len(cap_dvs) >= 2


@pytest.mark.django_db
def test_excel_commit_rejects_duplicates_and_parent_conflicts():
    admin = _make_admin("admin_dup")
    create_company(
        name="KDS الأم",
        founded_on=date(2020, 1, 1),
        company_type=Company.CompanyType.PARENT,
        actor=admin,
    )
    sub = create_company(
        name="5G",
        founded_on=date(2022, 1, 1),
        company_type=Company.CompanyType.SUBSIDIARY,
        actor=admin,
    )
    p = create_person(full_name="خالد عمر", actor=admin)
    part = create_participation(person=p, kind=Participation.Kind.EFFORT_ONLY, started_on=date(2025, 1, 1), actor=admin)

    client = APIClient()
    client.force_authenticate(user=admin)

    # 1. Duplicate company name (normalized Arabic)
    resp_dup_co = client.post(
        "/api/imports/excel/commit/",
        {
            "target_type": "companies",
            "column_mapping": {
                "name": "الاسم",
                "company_type": "النوع",
                "founded_on": "التاريخ",
            },
            "row_mappings": [
                {"row_index": 2, "action": "create_new", "target_id": None},
                {"row_index": 3, "action": "create_new", "target_id": None},
            ],
            "rows": [
                {"row_index": 2, "raw": {"الاسم": "شركة النجاح", "النوع": "فرعية", "التاريخ": "2025-01-01"}},
                {"row_index": 3, "raw": {"الاسم": "شركـة النجـاح", "النوع": "فرعية", "التاريخ": "2025-01-01"}},
            ],
        },
        format="json",
    )
    assert resp_dup_co.status_code == 400

    # 2. Creating a new parent when parent already exists in DB
    resp_parent = client.post(
        "/api/imports/excel/commit/",
        {
            "target_type": "companies",
            "column_mapping": {"name": "الاسم", "company_type": "النوع", "founded_on": "التاريخ"},
            "row_mappings": [{"row_index": 2, "action": "create_new", "target_id": None}],
            "rows": [{"row_index": 2, "raw": {"الاسم": "أم ثانية", "النوع": "أم", "التاريخ": "2025-01-01"}}],
        },
        format="json",
    )
    assert resp_parent.status_code == 400

    # 3. Duplicate (subsidiary, participant) in effort_assignments
    resp_dup_eff = client.post(
        "/api/imports/excel/commit/",
        {
            "target_type": "effort_assignments",
            "column_mapping": {
                "subsidiary": "الفرعية",
                "participant": "المشارك",
                "effort_ratio": "النسبة",
                "effective_from": "التاريخ",
            },
            "row_mappings": [
                {"row_index": 2, "action": "create_new", "target_id": None, "subsidiary_id": sub.pk, "participation_id": part.pk},
                {"row_index": 3, "action": "create_new", "target_id": None, "subsidiary_id": sub.pk, "participation_id": part.pk},
            ],
            "rows": [
                {"row_index": 2, "raw": {"الفرعية": "5G", "المشارك": "خالد عمر", "النسبة": "50%", "التاريخ": "2026-01-01"}},
                {"row_index": 3, "raw": {"الفرعية": "5G", "المشارك": "خالد عمر", "النسبة": "50%", "التاريخ": "2026-01-01"}},
            ],
        },
        format="json",
    )
    assert resp_dup_eff.status_code == 400


@pytest.mark.django_db
def test_excel_parse_rejects_file_larger_than_5mb():
    """POST /api/imports/excel/parse/ must reject uploads exceeding 5 MB."""
    from django.core.files.uploadedfile import SimpleUploadedFile

    admin = _make_admin("admin_big_xlsx")
    client = APIClient()
    client.force_authenticate(user=admin)

    oversized = SimpleUploadedFile(
        "huge.xlsx",
        b"0" * (5 * 1024 * 1024 + 1),
        content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )
    resp = client.post("/api/imports/excel/parse/", {"file": oversized}, format="multipart")
    assert resp.status_code == 400
    assert "5 ميغابايت" in resp.json().get("detail", "")
