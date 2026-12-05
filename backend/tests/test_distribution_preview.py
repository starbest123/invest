"""Tests for read-only distribution preview (Phase 0 / B6)."""

from datetime import date
from decimal import Decimal

import pytest
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from apps.budgets.services import approve_budget, create_budget, submit_budget, update_manual_budget_line
from apps.capital.services import add_capital
from apps.companies.models import Company, Participation, Person
from apps.companies.services import create_participation, rebalance_effort_assignments, set_company_split
from apps.core.models import AppUser, AuditLog, FiscalYear
from apps.core.services import set_rule
from apps.distributions.models import Distribution, DistributionLine, Entitlement


@pytest.mark.django_db
def test_distribution_preview_matches_actual_approval_line_by_line_and_writes_nothing() -> None:
    user_model = get_user_model()
    admin_user = user_model.objects.create_user(username="prev_admin", password="StrongPass123!")
    AppUser.objects.create(user=admin_user, role=AppUser.Role.ADMIN)

    fy = FiscalYear.objects.create(
        label="2026",
        start_date=date(2026, 1, 1),
        end_date=date(2026, 12, 31),
        days_count=365,
    )
    set_rule(key="grant_rate_staff", value="0.01", effective_from=date(2026, 1, 1))
    set_rule(key="grant_rate_charity", value="0.01", effective_from=date(2026, 1, 1))
    set_rule(key="grant_rate_sadaqa", value="0.00", effective_from=date(2026, 1, 1))
    set_rule(key="reconciliation_diff_threshold", value="0.20", effective_from=date(2026, 1, 1))
    set_rule(key="withdraw_deadline", value="08-01", effective_from=date(2026, 1, 1))
    set_rule(key="withdraw_grace_days", value=30, effective_from=date(2026, 1, 1))

    parent = Company.objects.create(
        name="الأم اختبار",
        type=Company.CompanyType.PARENT,
        founded_on=date(2020, 1, 1),
    )
    sub = Company.objects.create(
        name="فرعية اختبار المعاينة",
        type=Company.CompanyType.SUBSIDIARY,
        founded_on=date(2020, 1, 1),
    )
    set_company_split(
        subsidiary=sub,
        effort_share=Decimal("0.60000000"),
        money_share=Decimal("0.40000000"),
        effective_from=date(2026, 1, 1),
        decision_ref="split-test",
        actor=admin_user,
    )

    p1 = Person.objects.create(full_name="شريك أول")
    p2 = Person.objects.create(full_name="شريك ثان")
    part1 = create_participation(
        person=p1,
        kind=Participation.Kind.EFFORT_AND_MONEY,
        started_on=date(2026, 1, 1),
    )
    part2 = create_participation(
        person=p2,
        kind=Participation.Kind.MONEY_ONLY,
        started_on=date(2026, 1, 1),
    )
    rebalance_effort_assignments(
        subsidiary=sub,
        assignments=[(part1, Decimal("1.00000000"))],
        effective_from=date(2026, 1, 1),
        decision_ref="eff-test",
        actor=admin_user,
    )
    add_capital(
        participation=part1,
        amount=Decimal("600000.00"),
        effective_on=date(2026, 1, 1),
        allocations=[(sub, Decimal("600000.00"))],
        decision_ref="cap-1",
        performed_by=admin_user,
    )
    add_capital(
        participation=part2,
        amount=Decimal("400000.00"),
        effective_on=date(2026, 1, 1),
        allocations=[(sub, Decimal("400000.00"))],
        decision_ref="cap-2",
        performed_by=admin_user,
    )

    budget = create_budget(subsidiary=sub, fiscal_year=fy, actor=admin_user)
    update_manual_budget_line(
        budget=budget,
        item_code="cash_treasury",
        new_amount=Decimal("1200000.00"),
        actor=admin_user,
    )
    submit_budget(budget=budget, actor=admin_user)
    approve_budget(budget=budget, actor=admin_user)

    client = APIClient()
    client.force_authenticate(user=admin_user)

    dist_before = Distribution.objects.count()
    line_before = DistributionLine.objects.count()
    ent_before = Entitlement.objects.count()
    audit_before = AuditLog.objects.count()

    preview_resp = client.post("/api/distributions/preview/", {"budget_id": budget.pk}, format="json")
    assert preview_resp.status_code == 200
    preview_data = preview_resp.json()

    # Must NOT write any DB records
    assert Distribution.objects.count() == dist_before
    assert DistributionLine.objects.count() == line_before
    assert Entitlement.objects.count() == ent_before
    assert AuditLog.objects.count() == audit_before

    # Now approve for real and compare line-by-line
    approve_resp = client.post(
        "/api/distributions/approve/",
        {"budget_id": budget.pk, "idempotency_key": f"TEST-PREV-{budget.pk}"},
        format="json",
    )
    assert approve_resp.status_code == 200
    dist_id = approve_resp.json()["distribution_id"]

    actual_lines = list(
        DistributionLine.objects.filter(distribution_id=dist_id)
        .order_by("id")
        .values("participation_id", "component", "share_amount")
    )
    expected_lines = [
        {
            "participation_id": row["participation_id"],
            "component": row["component"],
            "share_amount": Decimal(row["share_amount"]),
        }
        for row in preview_data["lines"]
    ]
    assert actual_lines == expected_lines
