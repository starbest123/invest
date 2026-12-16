"""Regression tests for negative entitlement netting (correction_diff & zakat_advance_settlement).

Verifies:
1. Netting strictly within (same participation, same subsidiary, same fiscal_year).
2. No cross-company netting and no cross-year netting.
3. total_entitled = sum(positive + negative) and never shrinks after payments/reinvestments.
4. remaining (payable_remaining) and partner_debt are tracked separately.
5. Payment/choice limits, auto-reinvest (and dry-run), debts_misc_derived,
   check_entitlement_limits, dashboard, Report 6, Partner Statement, and /api/entitlements/.
"""

from datetime import date
from decimal import Decimal
from io import StringIO

import pytest
from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.core.management.base import CommandError
from rest_framework.test import APIRequestFactory, force_authenticate

from apps.budgets.models import Budget
from apps.budgets.services import (
    approve_budget,
    create_budget,
    submit_budget,
    update_manual_budget_line,
)
from apps.capital.services import opening_balance
from apps.companies.models import Company, Participation
from apps.companies.services import (
    create_company,
    create_participation,
    create_person,
    rebalance_effort_assignments,
    set_company_split,
)
from apps.core import api
from apps.core.services import create_fiscal_year, set_rule
from apps.distributions.exceptions import EntitlementLimitViolationError
from apps.distributions.models import Distribution, Entitlement, EntitlementChoice, Payment
from apps.distributions.services import (
    approve_distribution,
    compute_unpaid_entitlements_for_budget,
    get_entitlement_remaining_balance,
    prepare_distribution,
    preview_withdraw_deadlines,
    process_withdraw_deadlines,
    record_entitlement_choice,
    record_payment,
    review_distribution,
)
from apps.reports.services import (
    generate_report_data,
    get_dashboard_summary,
    get_partner_statement_data,
)
from apps.zakat.services import (
    approve_fiscal_year_zakat,
    compute_fiscal_year_zakat,
    record_zakat_advance,
)

User = get_user_model()


def _setup_two_sub_group() -> dict[str, object]:
    """Set up parent, two subsidiaries (Sub1, Sub2), and two partners (A, B)."""
    admin_user = User.objects.create_user(username="admin_net", is_staff=True, is_superuser=True)
    partner_user = User.objects.create_user(username="partner_net")

    for k in ("grant_rate_staff", "grant_rate_charity", "grant_rate_sadaqa"):
        set_rule(key=k, value="0.00", effective_from=date(2025, 1, 1), created_by=admin_user)
    set_rule(
        key="withdraw_deadline",
        value={"month": 8, "day": 1},
        effective_from=date(2025, 1, 1),
        created_by=admin_user,
    )
    set_rule(
        key="withdraw_grace_days",
        value=30,
        effective_from=date(2025, 1, 1),
        created_by=admin_user,
    )
    set_rule(key="nisab", value="100000.00", effective_from=date(2025, 1, 1), created_by=admin_user)

    parent = create_company(
        name="GROUP NET Parent",
        founded_on=date(2025, 1, 1),
        company_type=Company.CompanyType.PARENT,
    )
    sub1 = create_company(
        name="SUB_ONE",
        founded_on=date(2024, 12, 31),
        company_type=Company.CompanyType.SUBSIDIARY,
    )
    sub2 = create_company(
        name="SUB_TWO",
        founded_on=date(2024, 12, 31),
        company_type=Company.CompanyType.SUBSIDIARY,
    )

    person_a = create_person(full_name="الشريك أ")
    person_b = create_person(full_name="الشريك ب")

    part_a = create_participation(
        person=person_a,
        kind=Participation.Kind.EFFORT_AND_MONEY,
        started_on=date(2024, 12, 31),
    )
    part_b = create_participation(
        person=person_b,
        kind=Participation.Kind.EFFORT_AND_MONEY,
        started_on=date(2024, 12, 31),
    )

    opening_balance(
        effective_on=date(2025, 1, 1),
        capital_lines=[
            (part_a, Decimal("500000.00")),
            (part_b, Decimal("500000.00")),
        ],
        allocation_lines=[
            (sub1, Decimal("500000.00")),
            (sub2, Decimal("500000.00")),
        ],
        decision_ref="DEC-OPEN-NET",
    )

    # Sub1: 50% effort / 50% money, effort initially 60% A / 40% B
    set_company_split(
        subsidiary=sub1,
        effort_share=Decimal("0.50"),
        money_share=Decimal("0.50"),
        effective_from=date(2025, 1, 1),
        decision_ref="DEC-SPLIT-S1",
    )
    rebalance_effort_assignments(
        subsidiary=sub1,
        effective_from=date(2024, 12, 31),
        assignments=[(part_a, Decimal("0.60")), (part_b, Decimal("0.40"))],
        decision_ref="DEC-EFF-S1-V1",
    )

    # Sub2: 0% effort / 100% money
    set_company_split(
        subsidiary=sub2,
        effort_share=Decimal("0.00"),
        money_share=Decimal("1.00"),
        effective_from=date(2025, 1, 1),
        decision_ref="DEC-SPLIT-S2",
    )
    rebalance_effort_assignments(
        subsidiary=sub2,
        effective_from=date(2025, 1, 1),
        assignments=[(part_a, Decimal("1.00"))],
        decision_ref="DEC-EFF-S2",
    )

    fy_2025 = create_fiscal_year(year=2025)
    fy_2026 = create_fiscal_year(year=2026)

    return {
        "admin_user": admin_user,
        "partner_user": partner_user,
        "parent": parent,
        "sub1": sub1,
        "sub2": sub2,
        "person_a": person_a,
        "person_b": person_b,
        "part_a": part_a,
        "part_b": part_b,
        "fy_2025": fy_2025,
        "fy_2026": fy_2026,
    }


def _approve_profit_budget_and_dist(
    *,
    sub: Company,
    fy: object,
    cash_amount: Decimal,
    partner_user: object,
    admin_user: object,
    idem_key: str,
) -> tuple[Budget, Distribution]:
    b = create_budget(subsidiary=sub, fiscal_year=fy, actor=partner_user)  # type: ignore[arg-type]
    update_manual_budget_line(
        budget=b,
        item_code="cash_treasury",
        new_amount=cash_amount,
        actor=partner_user,
    )
    submit_budget(budget=b, actor=partner_user)
    approve_budget(budget=b, actor=admin_user)
    dist = prepare_distribution(
        company_result=b.company_result,
        idempotency_key=idem_key,
        actor=admin_user,
    )
    review_distribution(distribution=dist, actor=admin_user)
    approve_distribution(distribution=dist, actor=admin_user)
    return b, dist


@pytest.mark.django_db
class TestNegativeEntitlementsNetting:
    def test_same_company_correction_diff_nets_and_enforces_limits(
        self,
    ) -> None:
        """Effort shift in Sub1 v2 moves 20,000 from A to B (zero-sum correction):
        - Net entitled remains 100,000 (never inflated to 120,000).
        - Partner A's max payable in Sub1 drops from 55,000 to 35,000.
        - Partial payment does NOT decrease total_entitled.
        """
        ctx = _setup_two_sub_group()
        sub1: Company = ctx["sub1"]  # type: ignore[assignment]
        part_a: Participation = ctx["part_a"]  # type: ignore[assignment]
        part_b: Participation = ctx["part_b"]  # type: ignore[assignment]
        fy_2025 = ctx["fy_2025"]
        admin_user = ctx["admin_user"]
        partner_user = ctx["partner_user"]

        # Sub1 capital = 500,000; cash = 600,000 => net profit = 100,000
        # Effort pool = 50,000 (A=30,000, B=20,000); Money pool = 50,000 (A=25,000, B=25,000)
        # => A = 55,000, B = 45,000
        b1, _ = _approve_profit_budget_and_dist(
            sub=sub1,
            fy=fy_2025,
            cash_amount=Decimal("600000.00"),
            partner_user=partner_user,
            admin_user=admin_user,
            idem_key="DIST-S1-2025-V1",
        )

        # Shift effort to 20% A / 80% B => A effort 10,000 (-20,000), B effort 40,000 (+20,000)
        # => A net = 35,000, B net = 65,000
        rebalance_effort_assignments(
            subsidiary=sub1,
            effective_from=date(2025, 1, 1),
            assignments=[(part_a, Decimal("0.20")), (part_b, Decimal("0.80"))],
            decision_ref="DEC-EFF-S1-V2",
        )
        b1_corr = create_budget(
            subsidiary=sub1,
            fiscal_year=fy_2025,  # type: ignore[arg-type]
            kind=Budget.Kind.CORRECTION,
            supersedes=b1,
            correction_reason="تصحيح نسب الجهد",
            actor=admin_user,
        )
        submit_budget(budget=b1_corr, actor=partner_user)
        approve_budget(budget=b1_corr, actor=admin_user)

        # 1. Dashboard totals must match 100,000 (NOT 120,000)
        dash = get_dashboard_summary(fiscal_year_label="2025", company_id=sub1.pk)
        assert dash["cards"]["total_entitled"] == "100000.00"
        assert dash["cards"]["pending_entitlements"] == "100000.00"
        assert dash["cards"]["partner_debts"] == "0.00"

        # 2. Report 6 totals must match 100,000 for both total_entitled & total_remaining
        rep6 = generate_report_data("entitlements_payments", fiscal_year_id=fy_2025.pk)  # type: ignore[attr-defined]
        assert rep6["totals"]["total_entitled"] == "100000.00"
        assert rep6["totals"]["total_remaining"] == "100000.00"
        assert rep6["totals"]["total_partner_debts"] == "0.00"

        # 3. Partner A statement: net entitled = 35,000, remaining = 35,000, debt = 0
        stmt_a = get_partner_statement_data(participation_id=part_a.pk, fiscal_year_label="2025")
        assert stmt_a["payments_summary"]["total_entitled"] == "35000.00"
        assert stmt_a["payments_summary"]["remaining_entitlement"] == "35000.00"
        assert stmt_a["payments_summary"]["partner_debt"] == "0.00"

        # 4. Payment & choice limits block paying Partner A more than 35,000 total in Sub1
        ent_a_effort = Entitlement.objects.get(
            participation=part_a,
            kind=Entitlement.Kind.NORMAL,
            distribution_line__component="effort",
        )
        ent_a_money = Entitlement.objects.get(
            participation=part_a,
            kind=Entitlement.Kind.NORMAL,
            distribution_line__component="money",
        )
        # Pay 25,000 on money row -> leaves only 10,000 payable in Sub1 bucket
        record_payment(
            entitlement=ent_a_money,
            amount=Decimal("25000.00"),
            paid_on=date(2026, 2, 1),
            created_by=admin_user,
        )
        # Attempting to pay 15,000 on effort row (raw 30,000) exceeds net bucket -> MUST FAIL
        with pytest.raises(EntitlementLimitViolationError):
            record_payment(
                entitlement=ent_a_effort,
                amount=Decimal("15000.00"),
                paid_on=date(2026, 2, 2),
                created_by=admin_user,
            )
        # Attempting choice of 15,000 MUST ALSO FAIL
        with pytest.raises(EntitlementLimitViolationError):
            record_entitlement_choice(
                entitlement=ent_a_effort,
                withdraw_amount=Decimal("15000.00"),
                reinvest_amount=Decimal("0.00"),
                decided_by=admin_user,
            )

        # 5. total_entitled NEVER shrinks after the 25,000 payment
        dash_after = get_dashboard_summary(fiscal_year_label="2025", company_id=sub1.pk)
        assert dash_after["cards"]["total_entitled"] == "100000.00"
        assert dash_after["cards"]["total_paid"] == "25000.00"
        assert dash_after["cards"]["pending_entitlements"] == "75000.00"
        assert dash_after["cards"]["partner_debts"] == "0.00"

        stmt_a_after = get_partner_statement_data(
            participation_id=part_a.pk,
            fiscal_year_label="2025",
        )
        assert stmt_a_after["payments_summary"]["total_entitled"] == "35000.00"
        assert stmt_a_after["payments_summary"]["total_payments"] == "25000.00"
        assert stmt_a_after["payments_summary"]["remaining_entitlement"] == "10000.00"
        assert stmt_a_after["payments_summary"]["partner_debt"] == "0.00"

        # 6. Exact remaining payment of 10,000 succeeds and settles bucket cleanly
        record_payment(
            entitlement=ent_a_effort,
            amount=Decimal("10000.00"),
            paid_on=date(2026, 2, 3),
            created_by=admin_user,
        )
        assert get_entitlement_remaining_balance(ent_a_effort) == Decimal("0.00")
        call_command("check_entitlement_limits", stdout=StringIO())

    def test_zakat_advance_settlement_nets_only_in_payer_subsidiary_and_resolves_company_in_api(
        self,
    ) -> None:
        """Zakat advance paid by Sub1 settles against Sub1 entitlements only,
        is visible under Sub1 filter in /api/entitlements/ and Dashboard."""
        ctx = _setup_two_sub_group()
        sub1: Company = ctx["sub1"]  # type: ignore[assignment]
        sub2: Company = ctx["sub2"]  # type: ignore[assignment]
        part_a: Participation = ctx["part_a"]  # type: ignore[assignment]
        fy_2025 = ctx["fy_2025"]
        admin_user = ctx["admin_user"]
        partner_user = ctx["partner_user"]

        _approve_profit_budget_and_dist(
            sub=sub1,
            fy=fy_2025,
            cash_amount=Decimal("600000.00"),  # profit 100,000 (A=55,000, B=45,000)
            partner_user=partner_user,
            admin_user=admin_user,
            idem_key="DIST-Z-S1-2025",
        )
        _approve_profit_budget_and_dist(
            sub=sub2,
            fy=fy_2025,
            cash_amount=Decimal("600000.00"),  # profit 100,000 (A=50,000, B=50,000)
            partner_user=partner_user,
            admin_user=admin_user,
            idem_key="DIST-Z-S2-2025",
        )

        # Record 20,000 zakat advance paid by Sub1
        record_zakat_advance(
            fiscal_year=fy_2025,  # type: ignore[arg-type]
            payer_subsidiary=sub1,
            amount=Decimal("20000.00"),
            paid_on=date(2025, 6, 1),
            actor=admin_user,
        )
        compute_fiscal_year_zakat(fiscal_year=fy_2025, actor=admin_user)  # type: ignore[arg-type]
        approve_fiscal_year_zakat(fiscal_year=fy_2025, actor=admin_user)  # type: ignore[arg-type]

        # Dashboard filtered to Sub1 must reflect 100,000 - 20,000 = 80,000
        dash_s1 = get_dashboard_summary(fiscal_year_label="2025", company_id=sub1.pk)
        assert dash_s1["cards"]["total_entitled"] == "80000.00"
        assert dash_s1["cards"]["pending_entitlements"] == "80000.00"
        assert dash_s1["cards"]["partner_debts"] == "0.00"

        # Dashboard filtered to Sub2 is untouched (100,000)
        dash_s2 = get_dashboard_summary(fiscal_year_label="2025", company_id=sub2.pk)
        assert dash_s2["cards"]["total_entitled"] == "100000.00"
        assert dash_s2["cards"]["pending_entitlements"] == "100000.00"

        # /api/entitlements/?company_id=sub1 includes zakat_advance_settlement with SUB_ONE
        factory = APIRequestFactory()
        req = factory.get(f"/api/entitlements/?fiscal_year=2025&company_id={sub1.pk}")
        force_authenticate(req, user=admin_user)
        resp = api.entitlements_list_view(req)
        zakat_rows = [r for r in resp.data if r["kind"] == "zakat_advance_settlement"]
        assert len(zakat_rows) == 2
        for zr in zakat_rows:
            assert zr["subsidiary_id"] == sub1.pk
            assert zr["subsidiary_name"] == "SUB_ONE"
            assert zr["remaining"] == "0.00"
        assert sum((Decimal(r["remaining"]) for r in resp.data), Decimal("0.00")) == Decimal(
            "80000.00"
        )

        # Partner A cannot withdraw full 50,000 from Sub2? YES they CAN (no cross-company netting!)
        ent_a_s2 = Entitlement.objects.get(
            participation=part_a,
            distribution_line__distribution__company_result__budget__subsidiary=sub2,
        )
        assert get_entitlement_remaining_balance(ent_a_s2) == Decimal("50000.00")

    def test_no_cross_company_and_no_cross_year_netting_debt_shown_independently(self) -> None:
        """Condition 3:
        - Sub1 (2025): A withdraws 55,000, then correction -20,000 => debt 20,000 in Sub1 (2025).
        - Sub2 (2025): A has +50,000 => MUST stay 50,000 payable (no cross-company netting).
        - Sub1 (2026): A earns +35,000 => MUST stay 35,000 payable (no cross-year netting).
        """
        ctx = _setup_two_sub_group()
        sub1: Company = ctx["sub1"]  # type: ignore[assignment]
        sub2: Company = ctx["sub2"]  # type: ignore[assignment]
        part_a: Participation = ctx["part_a"]  # type: ignore[assignment]
        part_b: Participation = ctx["part_b"]  # type: ignore[assignment]
        fy_2025 = ctx["fy_2025"]
        fy_2026 = ctx["fy_2026"]
        admin_user = ctx["admin_user"]
        partner_user = ctx["partner_user"]

        b1, _ = _approve_profit_budget_and_dist(
            sub=sub1,
            fy=fy_2025,
            cash_amount=Decimal("600000.00"),  # A = 55,000, B = 45,000
            partner_user=partner_user,
            admin_user=admin_user,
            idem_key="DIST-NC-S1-2025",
        )
        _approve_profit_budget_and_dist(
            sub=sub2,
            fy=fy_2025,
            cash_amount=Decimal("600000.00"),  # A = 50,000, B = 50,000
            partner_user=partner_user,
            admin_user=admin_user,
            idem_key="DIST-NC-S2-2025",
        )

        # Partner A withdraws full 55,000 from Sub1 (2025) BEFORE correction
        for ent in Entitlement.objects.filter(
            participation=part_a,
            distribution_line__distribution__company_result__budget__subsidiary=sub1,
        ):
            record_payment(
                entitlement=ent,
                amount=ent.amount,
                paid_on=date(2026, 1, 15),
                created_by=admin_user,
            )

        # Downward effort correction on Sub1 (2025): -20,000 on A, +20,000 on B
        rebalance_effort_assignments(
            subsidiary=sub1,
            effective_from=date(2025, 1, 1),
            assignments=[(part_a, Decimal("0.20")), (part_b, Decimal("0.80"))],
            decision_ref="DEC-NC-CORR",
        )
        b1_corr = create_budget(
            subsidiary=sub1,
            fiscal_year=fy_2025,  # type: ignore[arg-type]
            kind=Budget.Kind.CORRECTION,
            supersedes=b1,
            correction_reason="تصحيح جهد بعد السحب",
            actor=admin_user,
        )
        submit_budget(budget=b1_corr, actor=partner_user)
        approve_budget(budget=b1_corr, actor=admin_user)

        # Verify 2025 Dashboard (group-wide):
        # total_entitled = 100,000 (Sub1) + 100,000 (Sub2) = 200,000 (invariance!)
        # total_paid = 55,000
        # Sub1: A debt=20,000 (payable=0), B payable=65,000
        # Sub2: A payable=50,000, B payable=50,000
        # => pending_entitlements = 65,000 + 50,000 + 50,000 = 165,000
        # => partner_debts = 20,000
        # Check identity: total_entitled(200k) - paid(55k) = 145k == pending(165k) - debts(20k)
        dash_2025 = get_dashboard_summary(fiscal_year_label="2025")
        assert dash_2025["cards"]["total_entitled"] == "200000.00"
        assert dash_2025["cards"]["total_paid"] == "55000.00"
        assert dash_2025["cards"]["pending_entitlements"] == "165000.00"
        assert dash_2025["cards"]["partner_debts"] == "20000.00"

        # Verify Partner A statement (2025):
        # total_entitled = 35,000 (Sub1) + 50,000 (Sub2) = 85,000
        # remaining_entitlement = 50,000 (Sub2 untouched!)
        # partner_debt = 20,000 (Sub1 independent!)
        stmt_a = get_partner_statement_data(participation_id=part_a.pk, fiscal_year_label="2025")
        assert stmt_a["payments_summary"]["total_entitled"] == "85000.00"
        assert stmt_a["payments_summary"]["total_payments"] == "55000.00"
        assert stmt_a["payments_summary"]["remaining_entitlement"] == "50000.00"
        assert stmt_a["payments_summary"]["partner_debt"] == "20000.00"
        assert len(stmt_a["payments_summary"]["subsidiary_debts"]) == 1
        assert stmt_a["payments_summary"]["subsidiary_debts"][0]["subsidiary_name"] == "SUB_ONE"
        assert stmt_a["payments_summary"]["subsidiary_debts"][0]["amount"] == "20000.00"

        # Partner A can STILL withdraw full 50,000 from Sub2 (no cross-company netting!)
        ent_a_s2 = Entitlement.objects.get(
            participation=part_a,
            distribution_line__distribution__company_result__budget__subsidiary=sub2,
        )
        record_payment(
            entitlement=ent_a_s2,
            amount=Decimal("50000.00"),
            paid_on=date(2026, 2, 1),
            created_by=admin_user,
        )

        # Create 2026 profit in Sub1 (A = 35,000, B = 65,000) -> 2025 debt MUST NOT reduce 2026!
        # Note: b2026 derived debts_misc_derived = 65,000 (B's unpaid 2025 balance in Sub1)
        assert compute_unpaid_entitlements_for_budget(sub1, fy_2026) == Decimal("65000.00")  # type: ignore[arg-type]
        _approve_profit_budget_and_dist(
            sub=sub1,
            fy=fy_2026,
            cash_amount=Decimal("665000.00"),  # capital 500k + debts_misc_derived 65k + profit 100k
            partner_user=partner_user,
            admin_user=admin_user,
            idem_key="DIST-NC-S1-2026",
        )
        stmt_a_2026 = get_partner_statement_data(
            participation_id=part_a.pk,
            fiscal_year_label="2026",
        )
        assert stmt_a_2026["payments_summary"]["total_entitled"] == "35000.00"
        assert stmt_a_2026["payments_summary"]["remaining_entitlement"] == "35000.00"
        assert stmt_a_2026["payments_summary"]["partner_debt"] == "0.00"

        # Pre-correction withdrawal that became debt must NOT fail check_entitlement_limits
        call_command("check_entitlement_limits", stdout=StringIO())

    def test_preview_and_process_withdraw_deadlines_respect_netted_buckets_and_correction_diffs(
        self,
    ) -> None:
        """Auto-reinvest dry-run writes nothing; live run includes correction_diff
        and caps at netted payable_remaining (never reinvests gross positive)."""
        ctx = _setup_two_sub_group()
        sub1: Company = ctx["sub1"]  # type: ignore[assignment]
        part_a: Participation = ctx["part_a"]  # type: ignore[assignment]
        part_b: Participation = ctx["part_b"]  # type: ignore[assignment]
        fy_2025 = ctx["fy_2025"]
        admin_user = ctx["admin_user"]
        partner_user = ctx["partner_user"]

        b1, _ = _approve_profit_budget_and_dist(
            sub=sub1,
            fy=fy_2025,
            cash_amount=Decimal("600000.00"),  # A = 55,000, B = 45,000
            partner_user=partner_user,
            admin_user=admin_user,
            idem_key="DIST-DL-S1-2025",
        )
        rebalance_effort_assignments(
            subsidiary=sub1,
            effective_from=date(2025, 1, 1),
            assignments=[(part_a, Decimal("0.20")), (part_b, Decimal("0.80"))],
            decision_ref="DEC-DL-CORR",
        )
        b1_corr = create_budget(
            subsidiary=sub1,
            fiscal_year=fy_2025,  # type: ignore[arg-type]
            kind=Budget.Kind.CORRECTION,
            supersedes=b1,
            correction_reason="تصحيح قبل الموعد",
            actor=admin_user,
        )
        submit_budget(budget=b1_corr, actor=partner_user)
        approve_budget(budget=b1_corr, actor=admin_user)

        far_future = date(2028, 1, 1)
        # Dry run writes ZERO rows
        preview = preview_withdraw_deadlines(as_of=far_future)
        assert EntitlementChoice.objects.count() == 0
        total_preview = sum((Decimal(r["reinvest_amount"]) for r in preview), Decimal("0.00"))
        assert total_preview == Decimal("100000.00")
        a_preview = sum(
            (Decimal(r["reinvest_amount"]) for r in preview if r["participation_id"] == part_a.pk),
            Decimal("0.00"),
        )
        b_preview = sum(
            (Decimal(r["reinvest_amount"]) for r in preview if r["participation_id"] == part_b.pk),
            Decimal("0.00"),
        )
        assert a_preview == Decimal("35000.00")
        assert b_preview == Decimal("65000.00")

        # Management command --dry-run writes nothing
        out = StringIO()
        call_command("process_withdraw_deadlines", "--as-of=2028-01-01", "--dry-run", stdout=out)
        assert "DRY RUN" in out.getvalue()
        assert EntitlementChoice.objects.count() == 0

        # Actual run reinvests exact netted amounts (35,000 for A, 65,000 for B) and is idempotent
        ops = process_withdraw_deadlines(as_of=far_future)
        assert len(ops) > 0
        dash = get_dashboard_summary(fiscal_year_label="2025", company_id=sub1.pk)
        assert dash["cards"]["total_entitled"] == "100000.00"
        assert dash["cards"]["total_reinvested"] == "100000.00"
        assert dash["cards"]["pending_entitlements"] == "0.00"
        assert dash["cards"]["partner_debts"] == "0.00"
        assert process_withdraw_deadlines(as_of=far_future) == []
        call_command("check_entitlement_limits", stdout=StringIO())

    def test_check_entitlement_limits_detects_post_negative_overpayment(self) -> None:
        """If a payment is created directly AFTER a negative adjustment exceeding the netted
        bucket balance, check_entitlement_limits MUST fail."""
        ctx = _setup_two_sub_group()
        sub1: Company = ctx["sub1"]  # type: ignore[assignment]
        part_a: Participation = ctx["part_a"]  # type: ignore[assignment]
        part_b: Participation = ctx["part_b"]  # type: ignore[assignment]
        fy_2025 = ctx["fy_2025"]
        admin_user = ctx["admin_user"]
        partner_user = ctx["partner_user"]

        b1, _ = _approve_profit_budget_and_dist(
            sub=sub1,
            fy=fy_2025,
            cash_amount=Decimal("600000.00"),  # A = 55,000
            partner_user=partner_user,
            admin_user=admin_user,
            idem_key="DIST-CHK-S1-2025",
        )
        rebalance_effort_assignments(
            subsidiary=sub1,
            effective_from=date(2025, 1, 1),
            assignments=[(part_a, Decimal("0.20")), (part_b, Decimal("0.80"))],
            decision_ref="DEC-CHK-CORR",
        )
        b1_corr = create_budget(
            subsidiary=sub1,
            fiscal_year=fy_2025,  # type: ignore[arg-type]
            kind=Budget.Kind.CORRECTION,
            supersedes=b1,
            correction_reason="تصحيح",
            actor=admin_user,
        )
        submit_budget(budget=b1_corr, actor=partner_user)
        approve_budget(budget=b1_corr, actor=admin_user)

        # Simulate bypassing service validation after the negative correction already existed
        ent_a_effort = Entitlement.objects.get(
            participation=part_a,
            kind=Entitlement.Kind.NORMAL,
            distribution_line__component="effort",
        )
        ent_a_money = Entitlement.objects.get(
            participation=part_a,
            kind=Entitlement.Kind.NORMAL,
            distribution_line__component="money",
        )
        Payment.objects.create(
            entitlement=ent_a_effort,
            amount=Decimal("30000.00"),
            paid_on=date(2026, 2, 1),
            created_by=admin_user,
        )
        Payment.objects.create(
            entitlement=ent_a_money,
            amount=Decimal("10000.00"),  # 40,000 > 35,000 netted limit!
            paid_on=date(2026, 2, 1),
            created_by=admin_user,
        )

        with pytest.raises(CommandError, match="فشل فحص حدود الاستحقاقات"):
            call_command("check_entitlement_limits", stdout=StringIO())
