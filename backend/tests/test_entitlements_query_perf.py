"""Regression tests for O(1) SQL queries & exact parity in entitlements list & report."""

from datetime import date, datetime
from decimal import Decimal

import pytest
from django.contrib.auth import get_user_model
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework.test import APIRequestFactory, force_authenticate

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
from apps.distributions.models import Entitlement
from apps.distributions.services import (
    approve_distribution,
    compute_withdraw_deadline_for_entitlement,
    get_entitlement_paid_total,
    get_entitlement_reinvested_total,
    get_entitlement_remaining_balance,
    prepare_distribution,
    record_entitlement_choice,
    record_payment,
    reverse_payment,
    review_distribution,
)
from apps.reports.services import generate_report_data

User = get_user_model()


@pytest.mark.django_db
def test_entitlements_and_report_cover_reversed_payments_reinvestment_and_o1_queries() -> None:
    admin_user = User.objects.create_user(
        username="admin_ent_perf",
        is_staff=True,
        is_superuser=True,
    )
    partner_user = User.objects.create_user(username="partner_ent_perf")

    for k in ("grant_rate_staff", "grant_rate_charity", "grant_rate_sadaqa"):
        set_rule(
            key=k,
            value="0.00",
            effective_from=date(2025, 1, 1),
            created_by=admin_user,
        )
    # Two versions of withdraw_deadline to verify date-scoped rule resolution
    set_rule(
        key="withdraw_deadline",
        value={"month": 8, "day": 1},
        effective_from=date(2025, 1, 1),
        created_by=admin_user,
    )
    set_rule(
        key="withdraw_deadline",
        value={"month": 9, "day": 15},
        effective_from=date(2028, 1, 1),
        created_by=admin_user,
    )
    set_rule(
        key="withdraw_grace_days",
        value=30,
        effective_from=date(2025, 1, 1),
        created_by=admin_user,
    )

    create_company(
        name="Parent Ent Perf",
        founded_on=date(2025, 1, 1),
        company_type=Company.CompanyType.PARENT,
    )
    sub = create_company(
        name="Sub Ent Perf",
        founded_on=date(2026, 1, 1),
        company_type=Company.CompanyType.SUBSIDIARY,
    )

    p_effort = create_participation(
        person=create_person(full_name="Effort Partner"),
        kind=Participation.Kind.EFFORT_ONLY,
        started_on=date(2026, 1, 1),
    )
    inv_a = create_participation(
        person=create_person(full_name="Investor A"),
        kind=Participation.Kind.MONEY_ONLY,
        started_on=date(2026, 1, 1),
    )
    inv_b = create_participation(
        person=create_person(full_name="Investor B"),
        kind=Participation.Kind.MONEY_ONLY,
        started_on=date(2026, 1, 1),
    )

    opening_balance(
        effective_on=date(2026, 1, 1),
        capital_lines=[
            (inv_a, Decimal("600000.00")),
            (inv_b, Decimal("400000.00")),
        ],
        allocation_lines=[(sub, Decimal("1000000.00"))],
        decision_ref="OPEN-2026-ENT",
    )
    set_company_split(
        subsidiary=sub,
        effort_share=Decimal("0.50000000"),
        money_share=Decimal("0.50000000"),
        effective_from=date(2026, 1, 1),
        decision_ref="SPLIT-2026-ENT",
    )
    rebalance_effort_assignments(
        subsidiary=sub,
        effective_from=date(2026, 1, 1),
        assignments=[(p_effort, Decimal("1.00000000"))],
        decision_ref="EFF-2026-ENT",
    )

    fy_2026 = create_fiscal_year(year=2026)
    fy_2027 = create_fiscal_year(year=2027)

    budget = create_budget(subsidiary=sub, fiscal_year=fy_2026, actor=partner_user)
    update_manual_budget_line(
        budget=budget,
        item_code="bank_current",
        new_amount=Decimal("1100000.00"),
        actor=partner_user,
    )
    submit_budget(budget=budget, actor=partner_user)
    approve_budget(budget=budget, actor=admin_user)

    dist = prepare_distribution(
        company_result=budget.company_result,
        idempotency_key="DIST-ENT-PERF-2026",
        actor=admin_user,
    )
    review_distribution(distribution=dist, actor=admin_user)
    approve_distribution(
        distribution=dist,
        actor=admin_user,
        approved_at=timezone.make_aware(datetime(2027, 3, 1, 10, 0, 0)),
    )

    ent_a = Entitlement.objects.get(distribution_line__distribution=dist, participation=inv_a)
    ent_b = Entitlement.objects.get(distribution_line__distribution=dist, participation=inv_b)

    # Investor A: partial reinvestment (10,000) + payment (12,000) REVERSED + new active payment (8,000)
    record_entitlement_choice(
        entitlement=ent_a,
        withdraw_amount=Decimal("20000.00"),
        reinvest_amount=Decimal("10000.00"),
        decided_by=admin_user,
    )
    pay_reversed = record_payment(
        entitlement=ent_a,
        amount=Decimal("12000.00"),
        paid_on=date(2027, 4, 1),
        method="bank_transfer",
        created_by=admin_user,
    )
    pay_reversal_row = reverse_payment(
        payment=pay_reversed,
        paid_on=date(2027, 4, 2),
        reason="خطأ في رقم الحساب",
        created_by=admin_user,
    )
    pay_active = record_payment(
        entitlement=ent_a,
        amount=Decimal("8000.00"),
        paid_on=date(2027, 4, 5),
        method="bank_transfer",
        created_by=admin_user,
    )

    # Investor B: full reinvestment (20,000)
    record_entitlement_choice(
        entitlement=ent_b,
        withdraw_amount=Decimal("0.00"),
        reinvest_amount=Decimal("20000.00"),
        decided_by=admin_user,
    )

    # Standalone entitlement without distribution_line (negative diff in 2027 -> uses 2028 deadline rule)
    ent_neg = Entitlement.objects.create(
        distribution_line=None,
        participation=p_effort,
        fiscal_year=fy_2027,
        kind=Entitlement.Kind.CORRECTION_DIFF,
        amount=Decimal("-500.00"),
    )

    factory = APIRequestFactory()
    req_list = factory.get("/api/entitlements/")
    force_authenticate(req_list, user=admin_user)

    with CaptureQueriesContext(connection) as ctx_list:
        resp_list = api.entitlements_list_view(req_list)
        resp_list.render()

    assert resp_list.status_code == 200
    assert len(ctx_list.captured_queries) <= 4, (
        f"Expected <= 4 queries for /api/entitlements/, got {len(ctx_list.captured_queries)}"
    )

    list_by_id = {row["id"]: row for row in resp_list.data}
    assert set(list_by_id.keys()) == set(Entitlement.objects.values_list("id", flat=True))

    # Verify exact parity against canonical service helpers for every entitlement
    for ent in Entitlement.objects.select_related("fiscal_year", "distribution_line__distribution"):
        row = list_by_id[ent.pk]
        assert row["paid"] == str(get_entitlement_paid_total(ent))
        assert row["reinvested"] == str(get_entitlement_reinvested_total(ent))
        assert row["remaining"] == str(get_entitlement_remaining_balance(ent))
        assert row["deadline"] == compute_withdraw_deadline_for_entitlement(ent).isoformat()

    # Explicitly verify Investor A's reversed payment, reversal row, active payment, and reinvestment
    row_a = list_by_id[ent_a.pk]
    assert row_a["amount"] == "30000.00"
    assert row_a["reinvested"] == "10000.00"
    assert row_a["paid"] == "8000.00"
    assert row_a["remaining"] == "12000.00"
    assert [p["id"] for p in row_a["payments"]] == [
        pay_active.pk,
        pay_reversal_row.pk,
        pay_reversed.pk,
    ]
    payments_by_id = {p["id"]: p for p in row_a["payments"]}
    assert payments_by_id[pay_active.pk]["is_reversed"] is False
    assert payments_by_id[pay_reversed.pk]["is_reversed"] is True
    assert payments_by_id[pay_reversal_row.pk]["is_reversed"] is True
    assert payments_by_id[pay_reversal_row.pk]["reverses_id"] == pay_reversed.pk

    # Explicitly verify Investor B full reinvestment & negative standalone entitlement
    assert list_by_id[ent_b.pk]["reinvested"] == "20000.00"
    assert list_by_id[ent_b.pk]["remaining"] == "0.00"
    assert list_by_id[ent_neg.pk]["distribution_id"] is None
    assert list_by_id[ent_neg.pk]["remaining"] == "0.00"
    assert list_by_id[ent_neg.pk]["deadline"] == "2028-09-15"

    # Now verify /api/reports/entitlements_payments/ with O(1) queries & exact parity
    with CaptureQueriesContext(connection) as ctx_rep:
        report = generate_report_data("entitlements_payments")

    assert len(ctx_rep.captured_queries) <= 4, (
        f"Expected <= 4 queries for entitlements_payments report, got {len(ctx_rep.captured_queries)}"
    )
    rep_by_id = {r["id"]: r for r in report["rows"]}
    for ent in Entitlement.objects.select_related("fiscal_year", "distribution_line__distribution"):
        r = rep_by_id[ent.pk]
        assert r["paid"] == str(get_entitlement_paid_total(ent))
        assert r["reinvested"] == str(get_entitlement_reinvested_total(ent))
        assert r["remaining"] == str(get_entitlement_remaining_balance(ent))
        assert r["deadline"] == compute_withdraw_deadline_for_entitlement(ent).isoformat()

    assert rep_by_id[ent_a.pk]["paid"] == "8000.00"
    assert rep_by_id[ent_a.pk]["reinvested"] == "10000.00"
    assert rep_by_id[ent_a.pk]["remaining"] == "12000.00"
    assert rep_by_id[ent_neg.pk]["deadline"] == "2028-09-15"
