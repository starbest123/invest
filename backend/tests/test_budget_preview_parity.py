from datetime import date
from decimal import Decimal

import pytest
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from apps.budgets.models import BudgetLine, BudgetLineEdit
from apps.budgets.services import create_budget
from apps.capital.services import add_capital
from apps.companies.models import Company, Participation, Person
from apps.companies.services import create_participation, set_company_split
from apps.core.models import AppUser, FiscalYear
from apps.core.services import set_rule


@pytest.mark.django_db
def test_budget_preview_is_read_only_and_matches_saved_profit_and_loss() -> None:
    user_model = get_user_model()
    admin = user_model.objects.create_user(username="prev_admin", password="StrongPass123!")
    AppUser.objects.create(user=admin, role=AppUser.Role.ADMIN)

    fy = FiscalYear.objects.create(
        label="2026",
        start_date=date(2026, 1, 1),
        end_date=date(2026, 12, 31),
        days_count=365,
    )
    set_rule(key="grant_rate_staff", value="0.01", effective_from=date(2026, 1, 1))
    set_rule(key="grant_rate_charity", value="0.01", effective_from=date(2026, 1, 1))
    set_rule(key="grant_rate_sadaqa", value="0.005", effective_from=date(2026, 1, 1))

    Company.objects.create(name="الأم", type=Company.CompanyType.PARENT, founded_on=date(2020, 1, 1))
    sub = Company.objects.create(
        name="فرعية معاينة",
        type=Company.CompanyType.SUBSIDIARY,
        founded_on=date(2020, 1, 1),
    )
    set_company_split(
        subsidiary=sub,
        effort_share=Decimal("0.50"),
        money_share=Decimal("0.50"),
        effective_from=date(2026, 1, 1),
        decision_ref="split-prev",
        actor=admin,
    )
    person = Person.objects.create(full_name="شريك المعاينة")
    part = create_participation(
        person=person,
        kind=Participation.Kind.EFFORT_AND_MONEY,
        started_on=date(2026, 1, 1),
    )
    add_capital(
        participation=part,
        amount=Decimal("200000.00"),
        effective_on=date(2026, 1, 1),
        allocations=[(sub, Decimal("200000.00"))],
        decision_ref="cap-prev",
        performed_by=admin,
    )

    budget = create_budget(subsidiary=sub, fiscal_year=fy, actor=admin)
    client = APIClient()
    client.force_authenticate(user=admin)

    for case_name, payload_lines in [
        (
            "profit",
            [
                {"item_code": "cash_treasury", "amount": "350000.00"},
                {"item_code": "debts_suppliers", "amount": "50000.00"},
            ],
        ),
        (
            "loss",
            [
                {"item_code": "cash_treasury", "amount": "80000.00"},
                {"item_code": "debts_suppliers", "amount": "40000.00"},
            ],
        ),
    ]:
        edits_before = BudgetLineEdit.objects.count()
        cash_before = BudgetLine.objects.get(budget=budget, item_id="cash_treasury").amount

        prev_resp = client.post(
            f"/api/budgets/{budget.pk}/preview/",
            {"lines": payload_lines},
            format="json",
        )
        assert prev_resp.status_code == 200, f"{case_name} preview failed: {prev_resp.data}"

        # Preview must perform ZERO DB writes
        assert BudgetLineEdit.objects.count() == edits_before
        assert BudgetLine.objects.get(budget=budget, item_id="cash_treasury").amount == cash_before

        # Now actually save via PATCH and compare every total & derived line
        patch_resp = client.patch(
            f"/api/budgets/{budget.pk}/",
            {"lines": payload_lines},
            format="json",
        )
        assert patch_resp.status_code == 200

        detail_resp = client.get(f"/api/budgets/{budget.pk}/")
        assert detail_resp.status_code == 200

        for k in (
            "total_assets",
            "total_capital",
            "total_debts",
            "result_before_grants",
            "grants_total",
            "net_result",
        ):
            assert prev_resp.data["totals"][k] == detail_resp.data["totals"][k], (
                f"{case_name} mismatch on totals[{k}]"
            )

        saved_derived = {
            line["code"]: line["amount"]
            for line in detail_resp.data["lines"]
            if line["is_derived"]
        }
        for code, amt in saved_derived.items():
            assert prev_resp.data["derived_lines"][code] == amt, (
                f"{case_name} mismatch on derived line {code}"
            )
