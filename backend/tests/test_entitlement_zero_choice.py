from datetime import date
from decimal import Decimal

import pytest
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from apps.budgets.services import approve_budget, create_budget, submit_budget, update_manual_budget_line
from apps.capital.services import add_capital
from apps.companies.models import Company, Participation, Person
from apps.companies.services import create_participation, rebalance_effort_assignments, set_company_split
from apps.core.models import AppUser, FiscalYear
from apps.core.services import set_rule
from apps.distributions.exceptions import DistributionValidationError
from apps.distributions.services import approve_distribution, prepare_distribution, record_entitlement_choice, review_distribution


@pytest.mark.django_db
def test_entitlement_choice_rejects_zero_withdraw_and_zero_reinvest() -> None:
    user_model = get_user_model()
    admin = user_model.objects.create_user(username="zero_admin", password="StrongPass123!")
    AppUser.objects.create(user=admin, role=AppUser.Role.ADMIN)

    fy = FiscalYear.objects.create(
        label="2026",
        start_date=date(2026, 1, 1),
        end_date=date(2026, 12, 31),
        days_count=365,
    )
    set_rule(key="grant_rate_staff", value="0.01", effective_from=date(2026, 1, 1))
    set_rule(key="grant_rate_charity", value="0.01", effective_from=date(2026, 1, 1))
    set_rule(key="grant_rate_sadaqa", value="0.00", effective_from=date(2026, 1, 1))
    set_rule(key="withdraw_deadline", value={"month": 8, "day": 1}, effective_from=date(2026, 1, 1))

    Company.objects.create(name="الأم", type=Company.CompanyType.PARENT, founded_on=date(2020, 1, 1))
    sub = Company.objects.create(name="فرعية صفر", type=Company.CompanyType.SUBSIDIARY, founded_on=date(2020, 1, 1))
    set_company_split(
        subsidiary=sub,
        effort_share=Decimal("0.50"),
        money_share=Decimal("0.50"),
        effective_from=date(2026, 1, 1),
        decision_ref="split-0",
        actor=admin,
    )
    person = Person.objects.create(full_name="شريك صفر")
    part = create_participation(person=person, kind=Participation.Kind.EFFORT_AND_MONEY, started_on=date(2026, 1, 1))
    rebalance_effort_assignments(
        subsidiary=sub,
        assignments=[(part, Decimal("1.00000000"))],
        effective_from=date(2026, 1, 1),
        decision_ref="eff-0",
        actor=admin,
    )
    add_capital(
        participation=part,
        amount=Decimal("100000.00"),
        effective_on=date(2026, 1, 1),
        allocations=[(sub, Decimal("100000.00"))],
        decision_ref="cap-0",
        performed_by=admin,
    )

    budget = create_budget(subsidiary=sub, fiscal_year=fy, actor=admin)
    update_manual_budget_line(budget=budget, item_code="cash_treasury", new_amount=Decimal("200000.00"), actor=admin)
    submit_budget(budget=budget, actor=admin)
    approve_budget(budget=budget, actor=admin)
    budget.refresh_from_db()
    dist = prepare_distribution(company_result=budget.company_result, idempotency_key="zero-dist-1", actor=admin)
    dist = review_distribution(distribution=dist, actor=admin)
    dist = approve_distribution(distribution=dist, actor=admin)
    ent = dist.lines.filter(entitlements__isnull=False).first().entitlements.first()

    with pytest.raises(DistributionValidationError, match="أكبر من الصفر"):
        record_entitlement_choice(
            entitlement=ent,
            withdraw_amount=Decimal("0.00"),
            reinvest_amount=Decimal("0.00"),
            decided_by=admin,
        )

    client = APIClient()
    client.force_authenticate(user=admin)
    resp = client.post(
        f"/api/entitlements/{ent.pk}/choice/",
        {"withdraw_amount": "0.00", "reinvest_amount": "0.00"},
        format="json",
    )
    assert resp.status_code == 400
    assert "أكبر من الصفر" in str(resp.data)
