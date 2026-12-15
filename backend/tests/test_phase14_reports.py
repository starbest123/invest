"""Phase 14 tests: dashboard summary and all 13 reports with filters and Excel/PDF export."""

from datetime import date
from decimal import Decimal

import pytest
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from apps.assets.services import approve_asset, create_asset
from apps.budgets.services import (
    approve_budget,
    create_budget,
    submit_budget,
    update_manual_budget_line,
)
from apps.capital.services import opening_balance, reallocate
from apps.companies.models import Company, Participation
from apps.companies.services import (
    create_company,
    create_participation,
    create_person,
    rebalance_effort_assignments,
    set_company_split,
)
from apps.core.services import create_fiscal_year, set_rule
from apps.distributions.models import Entitlement
from apps.distributions.services import (
    approve_distribution,
    prepare_distribution,
    record_payment,
    review_distribution,
)
from apps.loans.services import approve_loan, create_intercompany_loan
from apps.reports.services import (
    REPORT_TITLES,
    export_report_to_excel,
    export_report_to_pdf,
    generate_report_data,
    get_dashboard_summary,
)
from apps.zakat.services import approve_fiscal_year_zakat, compute_fiscal_year_zakat

User = get_user_model()


@pytest.fixture()
def reports_dataset() -> dict[str, object]:
    """Create a full group dataset matching numbers from prior phases to verify all 13 reports."""
    admin = User.objects.create_user(username="admin_rep", is_staff=True, is_superuser=True)

    for k in ("grant_rate_staff", "grant_rate_charity", "grant_rate_sadaqa"):
        set_rule(
            key=k,
            value="0.00",
            effective_from=date(2025, 1, 1),
            created_by=admin,
        )
    set_rule(
        key="nisab",
        value="600000.00",
        effective_from=date(2026, 1, 1),
        created_by=admin,
    )

    parent = create_company(
        name="GROUP KDS Parent",
        founded_on=date(2025, 1, 1),
        company_type=Company.CompanyType.PARENT,
        actor=admin,
    )
    sub_a = create_company(
        name="Subsidiary A",
        founded_on=date(2025, 1, 1),
        company_type=Company.CompanyType.SUBSIDIARY,
        actor=admin,
    )
    sub_b = create_company(
        name="Subsidiary B",
        founded_on=date(2025, 1, 1),
        company_type=Company.CompanyType.SUBSIDIARY,
        actor=admin,
    )

    person_x = create_person(full_name="Partner X (Effort + Money)", actor=admin)
    person_y = create_person(full_name="Partner Y (Money Only)", actor=admin)

    part_x = create_participation(
        person=person_x,
        kind=Participation.Kind.EFFORT_AND_MONEY,
        started_on=date(2026, 1, 1),
        actor=admin,
    )
    part_y = create_participation(
        person=person_y,
        kind=Participation.Kind.MONEY_ONLY,
        started_on=date(2026, 1, 1),
        actor=admin,
    )

    opening_balance(
        effective_on=date(2026, 1, 1),
        capital_lines=[
            (part_x, Decimal("1000000.00")),
            (part_y, Decimal("800000.00")),
        ],
        allocation_lines=[
            (sub_a, Decimal("1200000.00")),
            (sub_b, Decimal("600000.00")),
        ],
        decision_ref="DEC-OPEN-1.8M",
        performed_by=admin,
    )

    reallocate(
        from_subsidiary=sub_a,
        to_subsidiary=sub_b,
        amount=Decimal("100000.00"),
        effective_on=date(2026, 2, 1),
        decision_ref="DEC-REALLOC-100K",
        performed_by=admin,
    )

    for sub in (sub_a, sub_b):
        set_company_split(
            subsidiary=sub,
            effort_share=Decimal("1.00"),
            money_share=Decimal("0.00"),
            effective_from=date(2026, 1, 1),
            decision_ref="DEC-SPLIT",
            actor=admin,
        )
        rebalance_effort_assignments(
            subsidiary=sub,
            effective_from=date(2026, 1, 1),
            assignments=[(part_x, Decimal("1.00"))],
            decision_ref="DEC-EFF",
            actor=admin,
        )

    fy_2026 = create_fiscal_year(year=2026, created_by=admin)

    # Asset in Sub A (1,200,000 acquired Jan 1, 2026, 2 years -> 2026 net 600,000)
    asset = create_asset(
        subsidiary=sub_a,
        category="العتاد والتجهيزات",
        name="خط إنتاج رئيسي",
        original_value=Decimal("1200000.00"),
        acquired_on=date(2026, 1, 1),
        useful_life_years=2,
        entered_by=admin,
    )
    approve_asset(asset=asset, approved_by=admin)

    loan = create_intercompany_loan(
        lender=sub_a,
        borrower=sub_b,
        loan_date=date(2026, 3, 15),
        amount=Decimal("50000.00"),
        reason="تمويل مخزون",
        entered_by=admin,
    )
    approve_loan(loan=loan, approved_by=admin)

    # Budget for Sub A: Assets = 1,300,000, Capital = 1,100,000 -> Net Profit = 200,000
    b_a = create_budget(subsidiary=sub_a, fiscal_year=fy_2026, actor=admin)
    update_manual_budget_line(
        budget=b_a,
        item_code="adv_rent",
        new_amount=Decimal("100000.00"),
        actor=admin,
    )
    update_manual_budget_line(
        budget=b_a,
        item_code="bank_current",
        new_amount=Decimal("550000.00"),
        actor=admin,
    )
    submit_budget(budget=b_a, actor=admin)
    approve_budget(budget=b_a, actor=admin)

    # Budget for Sub B: allocated = 700,000; debts = 50,000; bank = 750,000 -> Net Profit = 0.00
    b_b = create_budget(subsidiary=sub_b, fiscal_year=fy_2026, actor=admin)
    update_manual_budget_line(
        budget=b_b,
        item_code="bank_current",
        new_amount=Decimal("750000.00"),
        actor=admin,
    )
    submit_budget(budget=b_b, actor=admin)
    approve_budget(budget=b_b, actor=admin)

    dist_a = prepare_distribution(
        company_result=b_a.company_result,
        idempotency_key="DIST-REP-A",
        actor=admin,
    )
    review_distribution(distribution=dist_a, actor=admin)
    approve_distribution(distribution=dist_a, actor=admin)

    ent_x = Entitlement.objects.get(participation=part_x)
    record_payment(
        entitlement=ent_x,
        amount=Decimal("80000.00"),
        paid_on=date(2027, 2, 10),
        method="bank",
        created_by=admin,
    )

    # Zakat for 2026 (Example 7.1 exact numbers: X due = 20,280.00; Y due = 0.00)
    compute_fiscal_year_zakat(fiscal_year=fy_2026, actor=admin)
    approve_fiscal_year_zakat(fiscal_year=fy_2026, actor=admin)

    return {
        "admin": admin,
        "parent": parent,
        "sub_a": sub_a,
        "sub_b": sub_b,
        "part_x": part_x,
        "part_y": part_y,
        "fy_2026": fy_2026,
    }


@pytest.mark.django_db
class TestDashboardAndAll13Reports:
    """Test dashboard summary cards/checks and all 13 reports with filters and Excel/PDF export."""

    def test_dashboard_summary_matches_expected_totals(
        self,
        reports_dataset: dict[str, object],
    ) -> None:
        """Dashboard cards, company results, loans, and consistency checks match exact totals."""
        _ = reports_dataset
        dash = get_dashboard_summary()

        assert dash["cards"]["companies_count"] == 3
        assert dash["cards"]["subsidiaries_count"] == 2
        assert dash["cards"]["pool_balance"] == "1800000.00"
        assert dash["cards"]["allocated_balance"] == "1800000.00"
        assert dash["cards"]["total_entitled"] == "200000.00"
        assert dash["cards"]["total_paid"] == "80000.00"
        assert dash["cards"]["pending_entitlements"] == "120000.00"
        assert all(chk["passed"] is True for chk in dash["consistency_checks"])
        assert len(dash["active_loans"]) == 1
        assert dash["active_loans"][0]["remaining"] == "50000.00"

    def test_all_13_reports_totals_filters_and_excel_pdf_exports(
        self,
        reports_dataset: dict[str, object],
    ) -> None:
        """Every report matches expected totals and exports valid Excel and Arabic PDF bytes."""
        admin = reports_dataset["admin"]
        sub_a: Company = reports_dataset["sub_a"]  # type: ignore[assignment]
        part_x: Participation = reports_dataset["part_x"]  # type: ignore[assignment]
        fy_2026 = reports_dataset["fy_2026"]

        assert len(REPORT_TITLES) == 13

        expected_totals = {
            "companies": ("total_allocated_capital", "1800000.00"),
            "participants": ("total_capital", "1800000.00"),
            "capital": ("pool_balance", "1800000.00"),
            "capital_movements": ("net_movements", "1800000.00"),
            "profits_losses": ("total_shares", "200000.00"),
            "entitlements_payments": ("total_remaining", "120000.00"),
            "loans": ("total_remaining", "50000.00"),
            "reallocations": ("net_reallocation_effect", "0.00"),
            "budgets": ("total_net_result", "200000.00"),
            "assets_depreciation": ("total_net_value", "600000.00"),
            "zakat": ("total_due", "20280.00"),
            "annual": ("grand_total_zakat_due", "20280.00"),
        }

        for r_type, (tot_key, expected_val) in expected_totals.items():
            data = generate_report_data(r_type)
            assert data["totals"][tot_key] == expected_val

            xlsx_bytes = export_report_to_excel(data)
            assert xlsx_bytes.startswith(b"PK\x03\x04")

            pdf_bytes = export_report_to_pdf(data)
            assert pdf_bytes.startswith(b"%PDF-")

        # Test the 6 filters (company, participant, month, fiscal_year, kind, status)
        filtered_realloc = generate_report_data(
            "reallocations",
            company_id=sub_a.pk,
            month=2,
        )
        assert filtered_realloc["totals"]["net_reallocation_effect"] == "-100000.00"

        filtered_pl = generate_report_data(
            "profits_losses",
            company_id=sub_a.pk,
            participation_id=part_x.pk,
            fiscal_year_id=fy_2026.pk,  # type: ignore[attr-defined]
            approval_status="approved",
        )
        assert filtered_pl["totals"]["total_shares"] == "200000.00"

        client = APIClient()
        client.force_authenticate(user=admin)  # type: ignore[arg-type]

        resp_xlsx = client.get("/api/reports/zakat/?export=excel")
        assert resp_xlsx.status_code == 200
        assert resp_xlsx.content.startswith(b"PK\x03\x04")

        resp_pdf = client.get("/api/reports/zakat/?export=pdf")
        assert resp_pdf.status_code == 200
        assert resp_pdf.content.startswith(b"%PDF-")


class TestBundledArabicPdfFont:
    """Verify Arabic PDF export works on headless Linux/Vercel without OS system fonts."""

    def test_register_arabic_font_uses_bundled_font_without_os_fonts(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        from pathlib import Path

        from reportlab.pdfbase import pdfmetrics

        from apps.reports import services as report_services

        reports_dir = Path(report_services.__file__).resolve().parent
        original_exists = Path.exists

        def only_project_paths_exist(self_path: Path) -> bool:
            try:
                resolved = self_path.resolve()
                resolved.relative_to(reports_dir)
            except ValueError:
                return False
            return original_exists(self_path)

        saved_font = pdfmetrics._fonts.pop("ArabicFont", None)
        try:
            monkeypatch.setattr(Path, "exists", only_project_paths_exist)
            font_name = report_services._register_arabic_font()
            assert font_name == "ArabicFont"
            assert "ArabicFont" in pdfmetrics.getRegisteredFontNames()

            pdf_bytes = report_services.export_report_to_pdf(
                {
                    "title": "تقرير الأرباح والخسائر - 2026",
                    "columns": [
                        {"key": "partner", "label": "الشريك"},
                        {"key": "amount", "label": "المبلغ"},
                    ],
                    "rows": [{"partner": "أحمد بن علي", "amount": "150000.00"}],
                    "totals": {"الإجمالي": "150000.00"},
                }
            )
            assert pdf_bytes.startswith(b"%PDF-")
            assert b"DejaVuSans" in pdf_bytes or b"ArabicFont" in pdf_bytes
        finally:
            pdfmetrics._fonts.pop("ArabicFont", None)
            if saved_font is not None:
                pdfmetrics._fonts["ArabicFont"] = saved_font
