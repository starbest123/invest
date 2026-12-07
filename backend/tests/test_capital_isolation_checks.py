from datetime import date
from decimal import Decimal

import pytest
from django.contrib.auth import get_user_model

from apps.capital.exceptions import CapitalValidationError
from apps.capital.services import add_capital, allocate_capital, withdraw_capital
from apps.companies.models import Company, Participation, Person
from apps.companies.services import create_participation
from apps.core.models import AppUser, FiscalYear
from apps.core.services import set_rule


def _setup_two_investors():
    user_model = get_user_model()
    admin = user_model.objects.create_user(username="iso_admin", password="StrongPass123!")
    AppUser.objects.create(user=admin, role=AppUser.Role.ADMIN)

    FiscalYear.objects.create(
        label="2026",
        start_date=date(2026, 1, 1),
        end_date=date(2026, 12, 31),
        days_count=365,
    )
    set_rule(key="reconciliation_diff_threshold", value="0.20", effective_from=date(2026, 1, 1))

    Company.objects.create(
        name="الأم عزل",
        type=Company.CompanyType.PARENT,
        founded_on=date(2020, 1, 1),
    )
    sub = Company.objects.create(
        name="فرعية عزل",
        type=Company.CompanyType.SUBSIDIARY,
        founded_on=date(2020, 1, 1),
    )

    p_a = Person.objects.create(full_name="مستثمر أ")
    p_b = Person.objects.create(full_name="مستثمر ب")
    part_a = create_participation(
        person=p_a,
        kind=Participation.Kind.MONEY_ONLY,
        started_on=date(2026, 1, 1),
    )
    part_b = create_participation(
        person=p_b,
        kind=Participation.Kind.MONEY_ONLY,
        started_on=date(2026, 1, 1),
    )
    return admin, sub, part_a, part_b


@pytest.mark.django_db
def test_investor_b_cannot_withdraw_or_allocate_from_investor_a_unallocated_pool() -> None:
    admin, sub, part_a, part_b = _setup_two_investors()

    add_capital(
        participation=part_a,
        amount=Decimal("500000.00"),
        effective_on=date(2026, 1, 1),
        allocations=[],
        decision_ref="dep-a",
        performed_by=admin,
    )

    # Investor B withdraws from unallocated pool (same/later date and earlier date)
    for dt in (date(2026, 2, 1), date(2025, 12, 15)):
        with pytest.raises(CapitalValidationError):
            withdraw_capital(
                participation=part_b,
                amount=Decimal("100000.00"),
                from_subsidiary=None,
                effective_on=dt,
                decision_ref=f"wd-b-{dt}",
                performed_by=admin,
            )

    # Investor B allocates from unallocated pool (same/later date and earlier date)
    for dt in (date(2026, 2, 1), date(2025, 12, 15)):
        with pytest.raises(CapitalValidationError):
            allocate_capital(
                participation=part_b,
                allocations=[(sub, Decimal("100000.00"))],
                effective_on=dt,
                decision_ref=f"alloc-b-{dt}",
                performed_by=admin,
            )


@pytest.mark.django_db
def test_unlinked_allocation_before_investor_deposit_is_rejected_even_when_pool_has_others_money() -> None:
    admin, sub, part_a, part_b = _setup_two_investors()

    # Investor A deposits 500,000 unallocated on 2026-01-01 (pool has funds on 2026-02-01)
    add_capital(
        participation=part_a,
        amount=Decimal("500000.00"),
        effective_on=date(2026, 1, 1),
        allocations=[],
        decision_ref="dep-a-jan",
        performed_by=admin,
    )

    # Investor B deposits 300,000 unallocated on 2026-03-01
    add_capital(
        participation=part_b,
        amount=Decimal("300000.00"),
        effective_on=date(2026, 3, 1),
        allocations=[],
        decision_ref="dep-b-mar",
        performed_by=admin,
    )

    # Attempt unlinked allocation (source_capital_movement=None) for Investor B on 2026-02-01
    # (after A's deposit, BEFORE B's deposit)
    with pytest.raises(CapitalValidationError):
        allocate_capital(
            participation=part_b,
            allocations=[(sub, Decimal("100000.00"))],
            effective_on=date(2026, 2, 1),
            decision_ref="alloc-b-feb-backdated",
            source_capital_movement=None,
            performed_by=admin,
        )
