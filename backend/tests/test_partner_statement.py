"""Tests for the simplified partner account statement service and API endpoint."""

from datetime import date
from decimal import Decimal

import pytest
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from apps.budgets.services import (
    approve_budget,
    create_budget,
    submit_budget,
    update_manual_budget_line,
)
from apps.capital.services import (
    add_capital,
    opening_balance,
    reallocate,
    withdraw_capital,
)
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
    record_entitlement_choice,
    record_payment,
    reverse_payment,
    review_distribution,
)
from apps.reports.services import get_partner_statement_data
from apps.zakat.services import approve_fiscal_year_zakat, compute_fiscal_year_zakat

User = get_user_model()


@pytest.fixture()
def statement_env() -> dict[str, object]:
    """Build a group with two subsidiaries, an effort+money partner, a money-only investor, and an effort-only partner."""
    admin = User.objects.create_user(username="admin_stmt", is_staff=True, is_superuser=True)
    for k in ("grant_rate_staff", "grant_rate_charity", "grant_rate_sadaqa"):
        set_rule(key=k, value="0.00", effective_from=date(2025, 1, 1), created_by=admin)
    set_rule(key="nisab", value="600000.00", effective_from=date(2026, 1, 1), created_by=admin)

    parent = create_company(
        name="شركة جروب كادياس الأم",
        founded_on=date(2025, 1, 1),
        company_type=Company.CompanyType.PARENT,
        actor=admin,
    )
    sub_a = create_company(
        name="فرعية أ",
        founded_on=date(2025, 1, 1),
        company_type=Company.CompanyType.SUBSIDIARY,
        actor=admin,
    )
    sub_b = create_company(
        name="فرعية ب",
        founded_on=date(2025, 1, 1),
        company_type=Company.CompanyType.SUBSIDIARY,
        actor=admin,
    )

    p_em = create_participation(
        person=create_person(full_name="أحمد بن علي", actor=admin),
        kind=Participation.Kind.EFFORT_AND_MONEY,
        started_on=date(2026, 1, 1),
        actor=admin,
    )
    p_m = create_participation(
        person=create_person(full_name="خالد منصور", actor=admin),
        kind=Participation.Kind.MONEY_ONLY,
        started_on=date(2026, 1, 1),
        actor=admin,
    )
    p_e = create_participation(
        person=create_person(full_name="سعيد جهد", actor=admin),
        kind=Participation.Kind.EFFORT_ONLY,
        started_on=date(2026, 1, 1),
        actor=admin,
    )

    # Opening balance on 2026-01-01: p_em = 1,000,000, p_m = 500,000
    opening_balance(
        effective_on=date(2026, 1, 1),
        capital_lines=[
            (p_em, Decimal("1000000.00")),
            (p_m, Decimal("500000.00")),
        ],
        allocation_lines=[
            (sub_a, Decimal("1000000.00")),
            (sub_b, Decimal("500000.00")),
        ],
        decision_ref="DEC-OPEN-2026",
        performed_by=admin,
    )

    # Reallocation between sub_a and sub_b should NOT count as mid-year addition or withdrawal
    reallocate(
        from_subsidiary=sub_a,
        to_subsidiary=sub_b,
        amount=Decimal("100000.00"),
        effective_on=date(2026, 2, 1),
        decision_ref="DEC-REALLOC",
        performed_by=admin,
    )

    # p_m adds 200,000 on 2026-07-01 (184 days active in 2026) and withdraws 50,000 on 2026-10-01 (92 days)
    add_capital(
        participation=p_m,
        amount=Decimal("200000.00"),
        effective_on=date(2026, 7, 1),
        allocations=[(sub_a, Decimal("200000.00"))],
        decision_ref="DEC-ADD-PM",
        performed_by=admin,
    )
    withdraw_capital(
        participation=p_m,
        amount=Decimal("50000.00"),
        from_subsidiary=sub_a,
        effective_on=date(2026, 10, 1),
        decision_ref="DEC-WD-PM",
        performed_by=admin,
    )

    # Splits: 40% effort / 60% money
    for sub in (sub_a, sub_b):
        set_company_split(
            subsidiary=sub,
            effort_share=Decimal("0.40"),
            money_share=Decimal("0.60"),
            effective_from=date(2026, 1, 1),
            decision_ref="DEC-SPLIT",
            actor=admin,
        )
        rebalance_effort_assignments(
            subsidiary=sub,
            effective_from=date(2026, 1, 1),
            assignments=[
                (p_em, Decimal("0.70")),
                (p_e, Decimal("0.30")),
            ],
            decision_ref="DEC-EFF",
            actor=admin,
        )

    fy_2026 = create_fiscal_year(year=2026, created_by=admin)

    # Sub A allocated = 1,000,000 - 100,000 + 200,000 - 50,000 = 1,050,000 -> bank 1,350,000 -> net profit 300,000
    b_a = create_budget(subsidiary=sub_a, fiscal_year=fy_2026, actor=admin)
    update_manual_budget_line(
        budget=b_a,
        item_code="bank_current",
        new_amount=Decimal("1350000.00"),
        actor=admin,
    )
    submit_budget(budget=b_a, actor=admin)
    approve_budget(budget=b_a, actor=admin)

    # Sub B allocated = 500,000 + 100,000 = 600,000 -> bank 600,000 -> net profit 0
    b_b = create_budget(subsidiary=sub_b, fiscal_year=fy_2026, actor=admin)
    update_manual_budget_line(
        budget=b_b,
        item_code="bank_current",
        new_amount=Decimal("600000.00"),
        actor=admin,
    )
    submit_budget(budget=b_b, actor=admin)
    approve_budget(budget=b_b, actor=admin)

    dist_a = prepare_distribution(
        company_result=b_a.company_result,
        idempotency_key="DIST-STMT-A",
        actor=admin,
    )
    review_distribution(distribution=dist_a, actor=admin)
    approve_distribution(distribution=dist_a, actor=admin)

    # Payments for p_em: one valid payment (60,000) and one reversed payment (10,000 + -10,000)
    ent_em = Entitlement.objects.filter(participation=p_em, fiscal_year=fy_2026).first()
    assert ent_em is not None
    record_payment(
        entitlement=ent_em,
        amount=Decimal("60000.00"),
        paid_on=date(2027, 2, 5),
        method="bank",
        note="دفعة أولى",
        created_by=admin,
    )
    p_rev = record_payment(
        entitlement=ent_em,
        amount=Decimal("10000.00"),
        paid_on=date(2027, 2, 10),
        method="cash",
        note="دفعة خطأ",
        created_by=admin,
    )
    reverse_payment(
        payment=p_rev,
        paid_on=date(2027, 2, 11),
        reason="تصحيح خطأ إدخال",
        created_by=admin,
    )

    compute_fiscal_year_zakat(fiscal_year=fy_2026, actor=admin)
    approve_fiscal_year_zakat(fiscal_year=fy_2026, actor=admin)

    return {
        "admin": admin,
        "parent": parent,
        "sub_a": sub_a,
        "sub_b": sub_b,
        "p_em": p_em,
        "p_m": p_m,
        "p_e": p_e,
        "fy_2026": fy_2026,
    }


@pytest.mark.django_db
class TestPartnerStatement:
    """Verify exact Decimal calculations and API contract for partner statements."""

    def test_effort_and_money_partner_no_midyear_movements(
        self,
        statement_env: dict[str, object],
    ) -> None:
        """Reallocation does not trigger mid-year additions/withdrawals; effort+money sums and new_capital reconcile."""
        p_em: Participation = statement_env["p_em"]  # type: ignore[assignment]
        fy_2026 = statement_env["fy_2026"]

        stmt = get_partner_statement_data(
            participation_id=p_em.pk,
            fiscal_year_id=fy_2026.pk,  # type: ignore[attr-defined]
        )

        assert stmt["fiscal_year"]["label"] == "2026"
        assert stmt["participant"]["full_name"] == "أحمد بن علي"
        assert stmt["participant"]["has_effort"] is True
        assert stmt["participant"]["has_money"] is True

        # Reallocation nets to 0 -> no midyear additions or withdrawals
        assert stmt["capital"]["opening_capital"] == "1000000.00"
        assert stmt["capital"]["midyear_additions"] == "0.00"
        assert stmt["capital"]["midyear_withdrawals"] == "0.00"
        assert stmt["capital"]["invested_capital"] == "1000000.00"
        assert stmt["capital"]["weighted_capital"] == "1000000.00"
        assert stmt["capital"]["has_midyear_movements"] is False

        # Effort profit = 300,000 * 0.40 * 0.70 = 84,000.00
        assert stmt["profits"]["effort_profit"] == "84000.00"
        money_profit = Decimal(stmt["profits"]["money_profit"])
        assert money_profit > Decimal("0.00")
        assert Decimal(stmt["profits"]["total_result"]) == money_profit + Decimal("84000.00")

        # Financial return = money_profit / 1,000,000 * 100
        expected_ret = ((money_profit * Decimal("100")) / Decimal("1000000.00")).quantize(
            Decimal("0.01")
        )
        assert Decimal(stmt["profits"]["financial_return_pct"]) == expected_ret

        # Grand total = invested_capital + total_result == Zakat own_funds
        expected_grand = Decimal("1000000.00") + Decimal(stmt["profits"]["total_result"])
        assert Decimal(stmt["grand_total"]) == expected_grand
        assert stmt["zakat"] is not None
        assert Decimal(stmt["zakat"]["own_funds"]) == expected_grand
        assert Decimal(stmt["zakat"]["due"]) > Decimal("0.00")

        # Payments: 60,000 + 10,000 - 10,000 = 60,000; Arabic method localized
        assert stmt["payments_summary"]["total_payments"] == "60000.00"
        assert len(stmt["payments"]) == 3
        assert stmt["payments"][0]["method"] == "تحويل بنكي"

        # New capital = grand_total - total_payments (Zakat NOT subtracted)
        assert Decimal(stmt["new_capital"]) == expected_grand - Decimal("60000.00")

    def test_money_only_partner_with_midyear_addition_and_withdrawal(
        self,
        statement_env: dict[str, object],
    ) -> None:
        """Mid-year addition and withdrawal compute exact weighted capital and ROI against weighted capital."""
        p_m: Participation = statement_env["p_m"]  # type: ignore[assignment]
        fy_2026 = statement_env["fy_2026"]

        stmt = get_partner_statement_data(
            participation_id=p_m.pk,
            fiscal_year_id=fy_2026.pk,  # type: ignore[attr-defined]
        )

        assert stmt["participant"]["has_effort"] is False
        assert stmt["capital"]["opening_capital"] == "500000.00"
        assert stmt["capital"]["midyear_additions"] == "200000.00"
        assert stmt["capital"]["midyear_withdrawals"] == "50000.00"
        assert stmt["capital"]["invested_capital"] == "650000.00"
        assert stmt["capital"]["has_midyear_movements"] is True

        # Exact dinar-days in 2026 (365 days):
        # 500,000 * 365 + 200,000 * 184 - 50,000 * 92 = 182,500,000 + 36,800,000 - 4,600,000 = 214,700,000
        # 214,700,000 / 365 = 588,219.178082... -> 588,219.18
        assert stmt["capital"]["weighted_capital"] == "588219.18"
        assert stmt["profits"]["effort_profit"] == "0.00"

        money_profit = Decimal(stmt["profits"]["money_profit"])
        weighted_exact = Decimal("214700000") / Decimal("365")
        expected_roi = ((money_profit * Decimal("100")) / weighted_exact).quantize(Decimal("0.01"))
        assert Decimal(stmt["profits"]["financial_return_pct"]) == expected_roi

        # Grand total uses invested_capital (650,000) + money_profit
        expected_grand = Decimal("650000.00") + money_profit
        assert Decimal(stmt["grand_total"]) == expected_grand
        assert Decimal(stmt["new_capital"]) == expected_grand
        assert stmt["payments"] == []

    def test_effort_only_partner_and_api_endpoint(
        self,
        statement_env: dict[str, object],
    ) -> None:
        """Effort-only partner works without division by zero, and API endpoint enforces validation."""
        admin = statement_env["admin"]
        p_e: Participation = statement_env["p_e"]  # type: ignore[assignment]
        fy_2026 = statement_env["fy_2026"]

        client = APIClient()
        client.force_authenticate(user=admin)  # type: ignore[arg-type]

        bad_resp = client.get("/api/partner-statement/")
        assert bad_resp.status_code == 400

        resp = client.get(
            f"/api/partner-statement/?participation_id={p_e.pk}&fiscal_year_id={fy_2026.pk}"  # type: ignore[attr-defined]
        )
        assert resp.status_code == 200
        body = resp.json()

        assert body["participant"]["has_effort"] is True
        assert body["participant"]["has_money"] is False
        assert body["capital"]["opening_capital"] == "0.00"
        assert body["capital"]["invested_capital"] == "0.00"
        assert body["profits"]["money_profit"] == "0.00"
        assert body["profits"]["financial_return_pct"] == "0.00"
        # 300,000 * 0.40 * 0.30 = 36,000.00
        assert body["profits"]["effort_profit"] == "36000.00"
        assert body["profits"]["total_result"] == "36000.00"
        assert body["grand_total"] == "36000.00"
        assert body["new_capital"] == "36000.00"

    def test_loss_scenario_reduces_grand_total_and_new_capital(self) -> None:
        """A subsidiary loss reduces money_profit, grand_total, and new_capital accurately."""
        admin = User.objects.create_user(username="admin_stmt_loss", is_staff=True, is_superuser=True)
        for k in ("grant_rate_staff", "grant_rate_charity", "grant_rate_sadaqa"):
            set_rule(key=k, value="0.00", effective_from=date(2025, 1, 1), created_by=admin)
        create_company(
            name="الأم",
            founded_on=date(2025, 1, 1),
            company_type=Company.CompanyType.PARENT,
            actor=admin,
        )
        sub = create_company(
            name="فرعية خسارة",
            founded_on=date(2025, 1, 1),
            company_type=Company.CompanyType.SUBSIDIARY,
            actor=admin,
        )
        part = create_participation(
            person=create_person(full_name="مستثمر خسارة", actor=admin),
            kind=Participation.Kind.EFFORT_AND_MONEY,
            started_on=date(2026, 1, 1),
            actor=admin,
        )
        opening_balance(
            effective_on=date(2026, 1, 1),
            capital_lines=[(part, Decimal("500000.00"))],
            allocation_lines=[(sub, Decimal("500000.00"))],
            decision_ref="DEC-LOSS-OPEN",
            performed_by=admin,
        )
        set_company_split(
            subsidiary=sub,
            effort_share=Decimal("0.50"),
            money_share=Decimal("0.50"),
            effective_from=date(2026, 1, 1),
            decision_ref="DEC-LOSS-SPLIT",
            actor=admin,
        )
        rebalance_effort_assignments(
            subsidiary=sub,
            effective_from=date(2026, 1, 1),
            assignments=[(part, Decimal("1.00"))],
            decision_ref="DEC-LOSS-EFF",
            actor=admin,
        )
        fy = create_fiscal_year(year=2026, created_by=admin)
        b = create_budget(subsidiary=sub, fiscal_year=fy, actor=admin)
        # Assets 450,000 vs Capital 500,000 => Net loss -50,000
        update_manual_budget_line(
            budget=b,
            item_code="bank_current",
            new_amount=Decimal("450000.00"),
            actor=admin,
        )
        submit_budget(budget=b, actor=admin)
        approve_budget(budget=b, actor=admin)
        dist = prepare_distribution(
            company_result=b.company_result,
            idempotency_key="DIST-LOSS-STMT",
            actor=admin,
        )
        review_distribution(distribution=dist, actor=admin)
        approve_distribution(distribution=dist, actor=admin)

        stmt = get_partner_statement_data(participation_id=part.pk, fiscal_year_id=fy.pk)
        assert stmt["capital"]["opening_capital"] == "500000.00"
        assert stmt["capital"]["invested_capital"] == "500000.00"
        assert stmt["profits"]["money_profit"] == "-50000.00"
        assert stmt["profits"]["financial_return_pct"] == "-10.00"
        assert stmt["profits"]["effort_profit"] == "0.00"
        assert stmt["profits"]["total_result"] == "-50000.00"
        assert stmt["grand_total"] == "450000.00"
        assert stmt["new_capital"] == "450000.00"

    def test_programmed_payments_deducted_from_new_capital_before_full_payout(
        self,
        statement_env: dict[str, object],
    ) -> None:
        """When a partner schedules withdrawals over several months, new_capital deducts full programmed amount."""
        admin = statement_env["admin"]
        p_m: Participation = statement_env["p_m"]  # type: ignore[assignment]
        fy_2026 = statement_env["fy_2026"]

        ent_m = Entitlement.objects.get(participation=p_m, fiscal_year=fy_2026)
        # Program 40,000 for multi-month withdrawal; pay only 10,000 so far (month 1)
        record_entitlement_choice(
            entitlement=ent_m,
            withdraw_amount=Decimal("40000.00"),
            reinvest_amount=Decimal("0.00"),
            decided_by=admin,
        )
        record_payment(
            entitlement=ent_m,
            amount=Decimal("10000.00"),
            paid_on=date(2027, 2, 1),
            method="bank",
            note="قسط الشهر الأول",
            created_by=admin,
        )

        stmt = get_partner_statement_data(
            participation_id=p_m.pk,
            fiscal_year_id=fy_2026.pk,  # type: ignore[attr-defined]
        )
        grand = Decimal(stmt["grand_total"])
        assert stmt["payments_summary"]["total_programmed_payments"] == "40000.00"
        assert stmt["payments_summary"]["total_payments"] == "10000.00"
        assert stmt["payments_summary"]["remaining_programmed_payments"] == "30000.00"
        assert Decimal(stmt["new_capital"]) == grand - Decimal("40000.00")
