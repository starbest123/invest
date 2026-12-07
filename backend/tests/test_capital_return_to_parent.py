from datetime import date
from decimal import Decimal

import pytest
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from apps.budgets.models import Budget
from apps.capital.exceptions import CapitalValidationError
from apps.capital.models import AllocationMovement, CapitalOperation, allow_capital_writes
from apps.capital.services import (
    add_capital,
    get_participant_subsidiary_balance,
    get_participant_unallocated_balance,
    get_pool_balance,
    get_pool_weights_for_year,
    get_subsidiary_allocation_balance,
    get_total_allocated_balance,
    return_subsidiary_capital_to_parent,
    verify_capital_balance,
)
from apps.companies.models import Company, Participation, Person
from apps.companies.services import archive_company, create_participation
from apps.core.models import AppUser, AuditLog, FiscalYear
from apps.core.services import set_rule


def _setup_group():
    user_model = get_user_model()
    admin = user_model.objects.create_user(username="rtp_admin", password="StrongPass123!")
    AppUser.objects.create(user=admin, role=AppUser.Role.ADMIN)

    effort_user = user_model.objects.create_user(username="rtp_effort", password="StrongPass123!")
    effort_person = Person.objects.create(full_name="شريك جهد")
    AppUser.objects.create(user=effort_user, role=AppUser.Role.EFFORT_PARTNER, person=effort_person)

    fy = FiscalYear.objects.create(
        label="2026",
        start_date=date(2026, 1, 1),
        end_date=date(2026, 12, 31),
        days_count=365,
    )
    set_rule(key="reconciliation_diff_threshold", value="0.20", effective_from=date(2026, 1, 1))

    Company.objects.create(
        name="الشركة الأم",
        type=Company.CompanyType.PARENT,
        founded_on=date(2020, 1, 1),
    )
    sub_stop = Company.objects.create(
        name="فرعية متوقفة",
        type=Company.CompanyType.SUBSIDIARY,
        founded_on=date(2020, 1, 1),
    )
    sub_active = Company.objects.create(
        name="فرعية مستمرة",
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
    return admin, effort_user, fy, sub_stop, sub_active, part_a, part_b


@pytest.mark.django_db
def test_return_to_parent_atomic_multi_investor_and_archive() -> None:
    admin, _, _, sub_stop, sub_active, part_a, part_b = _setup_group()

    add_capital(
        participation=part_a,
        amount=Decimal("600000.00"),
        effective_on=date(2026, 1, 1),
        allocations=[(sub_stop, Decimal("400000.00")), (sub_active, Decimal("200000.00"))],
        decision_ref="dep-a",
        performed_by=admin,
    )
    add_capital(
        participation=part_b,
        amount=Decimal("400000.00"),
        effective_on=date(2026, 1, 1),
        allocations=[(sub_stop, Decimal("250000.00")), (sub_active, Decimal("150000.00"))],
        decision_ref="dep-b",
        performed_by=admin,
    )

    op = return_subsidiary_capital_to_parent(
        subsidiary=sub_stop,
        effective_on=date(2026, 6, 30),
        decision_ref="rtp-2026-01",
        performed_by=admin,
        note="توقف الفرعية وإرجاع رأس المال إلى الأم",
    )

    assert op.kind == CapitalOperation.Kind.RETURN_TO_PARENT
    assert op.capital_movements.count() == 0
    alloc_rows = list(op.allocation_movements.order_by("participation_id"))
    assert len(alloc_rows) == 2
    assert alloc_rows[0].participation_id == part_a.pk
    assert alloc_rows[0].amount == Decimal("-400000.00")
    assert alloc_rows[1].participation_id == part_b.pk
    assert alloc_rows[1].amount == Decimal("-250000.00")

    assert get_subsidiary_allocation_balance(sub_stop) == Decimal("0.00")
    assert get_participant_subsidiary_balance(part_a, sub_stop) == Decimal("0.00")
    assert get_participant_subsidiary_balance(part_b, sub_stop) == Decimal("0.00")
    assert get_participant_unallocated_balance(part_a) == Decimal("400000.00")
    assert get_participant_unallocated_balance(part_b) == Decimal("250000.00")
    assert get_pool_balance() == Decimal("1000000.00")
    assert get_total_allocated_balance() == Decimal("350000.00")
    verify_capital_balance(operation=op)

    assert AuditLog.objects.filter(
        action=f"capital_{CapitalOperation.Kind.RETURN_TO_PARENT}",
        decision_ref="rtp-2026-01",
    ).exists()

    archived = archive_company(
        company=sub_stop,
        actor=admin,
        reason="إغلاق نهائي بعد إرجاع رأس المال",
        decision_ref="arch-2026-01",
    )
    assert archived.is_active is False
    assert archived.archived_at is not None


@pytest.mark.django_db
def test_return_to_parent_blocked_when_fiscal_year_has_approved_budget() -> None:
    admin, _, fy, sub_stop, sub_active, part_a, _ = _setup_group()

    add_capital(
        participation=part_a,
        amount=Decimal("300000.00"),
        effective_on=date(2026, 1, 1),
        allocations=[(sub_stop, Decimal("100000.00")), (sub_active, Decimal("200000.00"))],
        decision_ref="dep-1",
        performed_by=admin,
    )

    Budget.objects.create(
        subsidiary=sub_active,
        fiscal_year=fy,
        version=1,
        kind=Budget.Kind.ORIGINAL,
        status=Budget.Status.APPROVED,
        submitted_by=admin,
        approved_by=admin,
    )

    with pytest.raises(CapitalValidationError, match="السنة التجارية المعتمدة"):
        return_subsidiary_capital_to_parent(
            subsidiary=sub_stop,
            effective_on=date(2026, 6, 30),
            decision_ref="rtp-blocked",
            performed_by=admin,
        )

    assert get_subsidiary_allocation_balance(sub_stop) == Decimal("100000.00")


@pytest.mark.django_db
def test_return_to_parent_mid_year_before_approval_preserves_distribution_weights() -> None:
    admin, _, _, sub_stop, sub_active, part_a, part_b = _setup_group()

    # Both investors start with 100,000 in sub_active (365 days) + A has 100,000 in sub_stop (180 days: Jan 1 .. Jun 29)
    add_capital(
        participation=part_a,
        amount=Decimal("200000.00"),
        effective_on=date(2026, 1, 1),
        allocations=[(sub_active, Decimal("100000.00")), (sub_stop, Decimal("100000.00"))],
        decision_ref="dep-a",
        performed_by=admin,
    )
    add_capital(
        participation=part_b,
        amount=Decimal("100000.00"),
        effective_on=date(2026, 1, 1),
        allocations=[(sub_active, Decimal("100000.00"))],
        decision_ref="dep-b",
        performed_by=admin,
    )

    # Effective on 2026-06-30: Jun 30 is NOT counted for the returned 100,000 (Jan 1..Jun 29 = 180 days)
    return_subsidiary_capital_to_parent(
        subsidiary=sub_stop,
        effective_on=date(2026, 6, 30),
        decision_ref="rtp-mid",
        performed_by=admin,
    )

    weights = get_pool_weights_for_year(year_start=date(2026, 1, 1), year_end=date(2026, 12, 31))
    # Weighted capital: A = 100,000*365 + 100,000*180 = 54,500,000; B = 100,000*365 = 36,500,000
    assert weights.weighted_amounts[part_a.pk] == Decimal("54500000.00")
    assert weights.weighted_amounts[part_b.pk] == Decimal("36500000.00")
    assert weights.total_weighted == Decimal("91000000.00")
    verify_capital_balance()


@pytest.mark.django_db
def test_return_to_parent_rejects_zero_balance_and_untracked_balance() -> None:
    admin, _, _, sub_stop, sub_active, part_a, _ = _setup_group()

    with pytest.raises(CapitalValidationError, match="لا يوجد رأس مال مخصّص"):
        return_subsidiary_capital_to_parent(
            subsidiary=sub_stop,
            effective_on=date(2026, 6, 30),
            decision_ref="rtp-empty",
            performed_by=admin,
        )

    add_capital(
        participation=part_a,
        amount=Decimal("100000.00"),
        effective_on=date(2026, 1, 1),
        allocations=[],
        decision_ref="dep-unalloc",
        performed_by=admin,
    )
    with allow_capital_writes():
        op = CapitalOperation.objects.create(
            kind=CapitalOperation.Kind.ALLOCATION,
            effective_on=date(2026, 1, 1),
            decision_ref="legacy-untracked",
            performed_by=admin,
        )
        AllocationMovement.objects.create(
            operation=op,
            subsidiary=sub_active,
            participation=None,
            amount=Decimal("50000.00"),
            effective_on=date(2026, 1, 1),
        )

    with pytest.raises(CapitalValidationError, match="غير متتبّع"):
        return_subsidiary_capital_to_parent(
            subsidiary=sub_active,
            effective_on=date(2026, 6, 30),
            decision_ref="rtp-untracked",
            performed_by=admin,
        )


@pytest.mark.django_db
def test_return_to_parent_api_admin_only_and_success() -> None:
    admin, effort_user, _, sub_stop, _, part_a, _ = _setup_group()
    add_capital(
        participation=part_a,
        amount=Decimal("150000.00"),
        effective_on=date(2026, 1, 1),
        allocations=[(sub_stop, Decimal("150000.00"))],
        decision_ref="dep-api",
        performed_by=admin,
    )

    client = APIClient()
    client.force_authenticate(user=effort_user)
    forbidden = client.post(
        "/api/capital/return-to-parent/",
        {
            "subsidiary_id": sub_stop.pk,
            "effective_on": "2026-07-01",
            "decision_ref": "rtp-api-1",
        },
        format="json",
    )
    assert forbidden.status_code == 403

    client.force_authenticate(user=admin)
    resp = client.post(
        "/api/capital/return-to-parent/",
        {
            "subsidiary_id": sub_stop.pk,
            "effective_on": "2026-07-01",
            "decision_ref": "rtp-api-1",
            "note": "توقف عبر API",
        },
        format="json",
    )
    assert resp.status_code == 201
    assert "operation_id" in resp.json()
    assert get_subsidiary_allocation_balance(sub_stop) == Decimal("0.00")
