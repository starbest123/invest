"""Phase 9 tests: zakat_calculation, zakat_component, zakat_advance, allocation, and carryover."""

from datetime import date
from decimal import Decimal

import pytest
from django.contrib.auth import get_user_model
from django.db import DatabaseError, connection, transaction

from apps.assets.services import approve_asset, create_asset
from apps.budgets.models import BudgetLine
from apps.budgets.services import (
    approve_budget,
    compute_budget_totals,
    create_budget,
    submit_budget,
    update_manual_budget_line,
)
from apps.capital.services import opening_balance
from apps.companies.models import Company, Participation
from apps.companies.services import (
    archive_company,
    create_company,
    create_participation,
    create_person,
    rebalance_effort_assignments,
    set_company_split,
)
from apps.core.exceptions import AppendOnlyViolationError
from apps.core.services import create_fiscal_year, set_rule
from apps.distributions.models import Entitlement
from apps.distributions.services import (
    approve_distribution,
    prepare_distribution,
    record_payment,
    review_distribution,
)
from apps.zakat.exceptions import ZakatApprovalError
from apps.zakat.models import (
    ZakatAdvanceAllocation,
    ZakatCalculation,
    ZakatCarryover,
    ZakatComponent,
)
from apps.zakat.services import (
    _gather_group_zakat_inputs,
    approve_fiscal_year_zakat,
    compute_fiscal_year_zakat,
    record_zakat_advance,
)

User = get_user_model()


@pytest.fixture()
def zakat_setup() -> dict[str, object]:
    """Set up parent, subsidiary, X (own_funds 1,200,000) and Y (own_funds 800,000)."""
    admin_user = User.objects.create_user(username="admin_zakat", is_staff=True, is_superuser=True)
    partner_user = User.objects.create_user(username="partner_zakat")

    for k in ("grant_rate_staff", "grant_rate_charity", "grant_rate_sadaqa"):
        set_rule(
            key=k,
            value="0.00",
            effective_from=date(2025, 1, 1),
            created_by=admin_user,
        )

    parent = create_company(
        name="GROUP KDS Parent",
        founded_on=date(2025, 1, 1),
        company_type=Company.CompanyType.PARENT,
    )
    sub = create_company(
        name="KDS Subsidiary",
        founded_on=date(2025, 1, 1),
        company_type=Company.CompanyType.SUBSIDIARY,
    )

    person_x = create_person(full_name="Partner X (Effort + Money)")
    person_y = create_person(full_name="Partner Y (Money Only)")

    part_x = create_participation(
        person=person_x,
        kind=Participation.Kind.EFFORT_AND_MONEY,
        started_on=date(2026, 1, 1),
    )
    part_y = create_participation(
        person=person_y,
        kind=Participation.Kind.MONEY_ONLY,
        started_on=date(2026, 1, 1),
    )

    opening_balance(
        effective_on=date(2026, 1, 1),
        capital_lines=[
            (part_x, Decimal("1000000.00")),
            (part_y, Decimal("800000.00")),
        ],
        allocation_lines=[(sub, Decimal("1800000.00"))],
        decision_ref="DEC-OPEN-1.8M",
    )

    set_company_split(
        subsidiary=sub,
        effort_share=Decimal("1.00"),
        money_share=Decimal("0.00"),
        effective_from=date(2026, 1, 1),
        decision_ref="DEC-SPLIT-ZAKAT",
    )
    rebalance_effort_assignments(
        subsidiary=sub,
        effective_from=date(2026, 1, 1),
        assignments=[(part_x, Decimal("1.00"))],
        decision_ref="DEC-EFF-ZAKAT",
    )

    fy_2026 = create_fiscal_year(year=2026)
    fy_2027 = create_fiscal_year(year=2027)

    # Asset yielding net 600,000.00 at end of 2026 (acquired Jan 1, 2026, 2 years)
    asset = create_asset(
        subsidiary=sub,
        category="العتاد والتجهيزات",
        name="معدات إنتاج",
        original_value=Decimal("1200000.00"),
        acquired_on=date(2026, 1, 1),
        useful_life_years=2,
        entered_by=partner_user,
    )
    approve_asset(asset=asset, approved_by=admin_user)

    return {
        "admin_user": admin_user,
        "partner_user": partner_user,
        "parent": parent,
        "sub": sub,
        "person_x": person_x,
        "person_y": person_y,
        "part_x": part_x,
        "part_y": part_y,
        "fy_2026": fy_2026,
        "fy_2027": fy_2027,
    }


def _setup_budget_and_distribution_example_7_1(
    zakat_setup: dict[str, object],
) -> object:
    """Create and approve 2026 budget (inv=600k, rent=100k, profit=200k) and distribution."""
    sub: Company = zakat_setup["sub"]  # type: ignore[assignment]
    fy_2026 = zakat_setup["fy_2026"]
    partner_user = zakat_setup["partner_user"]
    admin_user = zakat_setup["admin_user"]

    budget = create_budget(
        subsidiary=sub,
        fiscal_year=fy_2026,  # type: ignore[arg-type]
        actor=partner_user,
    )
    update_manual_budget_line(
        budget=budget,
        item_code="adv_rent",
        new_amount=Decimal("100000.00"),
        actor=partner_user,
    )
    update_manual_budget_line(
        budget=budget,
        item_code="bank_current",
        new_amount=Decimal("1300000.00"),
        actor=partner_user,
    )
    submit_budget(budget=budget, actor=partner_user)
    approve_budget(budget=budget, actor=admin_user)

    dist = prepare_distribution(
        company_result=budget.company_result,
        idempotency_key="DIST-ZAKAT-2026",
        actor=admin_user,
    )
    review_distribution(distribution=dist, actor=admin_user)
    approve_distribution(distribution=dist, actor=admin_user)
    return budget


@pytest.mark.django_db
class TestZakatModule:
    """Test T12, T13, T13b, T14, draft_incomplete state, settlement entitlements, and carryover."""

    def test_draft_incomplete_when_nisab_missing_or_budget_unapproved(
        self,
        zakat_setup: dict[str, object],
    ) -> None:
        """Missing nisab or unapproved budget produces draft_incomplete and blocks approval."""
        sub: Company = zakat_setup["sub"]  # type: ignore[assignment]
        fy_2026 = zakat_setup["fy_2026"]
        partner_user = zakat_setup["partner_user"]
        admin_user = zakat_setup["admin_user"]

        create_budget(
            subsidiary=sub,
            fiscal_year=fy_2026,  # type: ignore[arg-type]
            actor=partner_user,
        )

        calcs = compute_fiscal_year_zakat(
            fiscal_year=fy_2026,  # type: ignore[arg-type]
            actor=admin_user,
        )
        assert len(calcs) == 2
        assert all(c.status == ZakatCalculation.Status.DRAFT_INCOMPLETE for c in calcs)

        with pytest.raises(ZakatApprovalError):
            approve_fiscal_year_zakat(
                fiscal_year=fy_2026,  # type: ignore[arg-type]
                actor=admin_user,
            )

    def test_t12_t13_t13b_examples_7_1_7_2_7_4_zakat_advance_and_settlement(
        self,
        zakat_setup: dict[str, object],
    ) -> None:
        """T12, T13, T13b (Examples 7.1, 7.2, 7.4): X due 20,280, advance 10,000 -> rem 10,280."""
        sub: Company = zakat_setup["sub"]  # type: ignore[assignment]
        person_x = zakat_setup["person_x"]
        person_y = zakat_setup["person_y"]
        part_x: Participation = zakat_setup["part_x"]  # type: ignore[assignment]
        fy_2026 = zakat_setup["fy_2026"]
        admin_user = zakat_setup["admin_user"]

        _setup_budget_and_distribution_example_7_1(zakat_setup)

        set_rule(
            key="nisab",
            value="600000.00",
            effective_from=date(2026, 1, 1),
            created_by=admin_user,
        )

        record_zakat_advance(
            fiscal_year=fy_2026,  # type: ignore[arg-type]
            payer_subsidiary=sub,
            amount=Decimal("10000.00"),
            paid_on=date(2026, 6, 15),
            actor=admin_user,
        )

        calcs = compute_fiscal_year_zakat(
            fiscal_year=fy_2026,  # type: ignore[arg-type]
            actor=admin_user,
        )
        by_person = {c.person_id: c for c in calcs}
        calc_x = by_person[person_x.pk]  # type: ignore[attr-defined]
        calc_y = by_person[person_y.pk]  # type: ignore[attr-defined]

        assert calc_x.status == ZakatCalculation.Status.DRAFT
        assert calc_x.own_funds == Decimal("1200000.00")
        assert calc_x.non_zakat_share == Decimal("420000.00")
        assert calc_x.base == Decimal("780000.00")
        assert calc_x.due == Decimal("20280.00")
        assert calc_x.advances_share == Decimal("10000.00")
        assert calc_x.remaining == Decimal("10280.00")
        assert calc_x.carried_out == Decimal("0.00")

        assert calc_y.status == ZakatCalculation.Status.DRAFT
        assert calc_y.own_funds == Decimal("800000.00")
        assert calc_y.non_zakat_share == Decimal("280000.00")
        assert calc_y.base == Decimal("520000.00")
        assert calc_y.due == Decimal("0.00")
        assert calc_y.advances_share == Decimal("0.00")
        assert calc_y.remaining == Decimal("0.00")

        comps_x = {
            comp.kind: comp.amount
            for comp in ZakatComponent.objects.filter(calculation=calc_x)
        }
        assert comps_x[ZakatComponent.Kind.CAPITAL_END_OF_YEAR] == Decimal("1000000.00")
        assert comps_x[ZakatComponent.Kind.RESULT_SHARE] == Decimal("200000.00")
        assert comps_x[ZakatComponent.Kind.GROUP_INVESTMENTS] == Decimal("600000.00")
        assert comps_x[ZakatComponent.Kind.GROUP_RENT_ADVANCES] == Decimal("100000.00")
        assert comps_x[ZakatComponent.Kind.NON_ZAKAT_SHARE] == Decimal("420000.00")

        approve_fiscal_year_zakat(
            fiscal_year=fy_2026,  # type: ignore[arg-type]
            actor=admin_user,
        )
        calc_x.refresh_from_db()
        assert calc_x.status == ZakatCalculation.Status.APPROVED

        settlement_ent = Entitlement.objects.get(
            participation=part_x,
            kind=Entitlement.Kind.ZAKAT_ADVANCE_SETTLEMENT,
        )
        assert settlement_ent.amount == Decimal("-10000.00")

        comp_row = ZakatComponent.objects.filter(calculation=calc_x).first()
        alloc_row = ZakatAdvanceAllocation.objects.filter(calculation=calc_x).first()
        assert comp_row is not None and alloc_row is not None

        comp_row.amount = Decimal("0.00")
        with pytest.raises(AppendOnlyViolationError):
            comp_row.save()

        with pytest.raises(DatabaseError, match="append-only"):
            with transaction.atomic(), connection.cursor() as cursor:
                cursor.execute(
                    "UPDATE zakat_zakat_advance_allocation SET amount = 0 WHERE id = %s;",
                    [alloc_row.pk],
                )

    def test_t14_example_7_3_surplus_carryover_and_fallback_to_partner_advances(
        self,
        zakat_setup: dict[str, object],
    ) -> None:
        """T14 (Example 7.3): Advance 25,000 -> carried_out 4,720; fallback to adv_partners."""
        sub: Company = zakat_setup["sub"]  # type: ignore[assignment]
        person_x = zakat_setup["person_x"]
        fy_2026 = zakat_setup["fy_2026"]
        fy_2027 = zakat_setup["fy_2027"]
        partner_user = zakat_setup["partner_user"]
        admin_user = zakat_setup["admin_user"]

        budget_2026 = _setup_budget_and_distribution_example_7_1(zakat_setup)

        set_rule(
            key="nisab",
            value="600000.00",
            effective_from=date(2026, 1, 1),
            created_by=admin_user,
        )

        record_zakat_advance(
            fiscal_year=fy_2026,  # type: ignore[arg-type]
            payer_subsidiary=sub,
            amount=Decimal("25000.00"),
            paid_on=date(2026, 7, 1),
            actor=admin_user,
        )

        # Pay out X's positive entitlement so X has 0 upcoming entitlement balance
        ent_x = Entitlement.objects.get(
            fiscal_year=fy_2026,  # type: ignore[arg-type]
            kind=Entitlement.Kind.NORMAL,
        )
        record_payment(
            entitlement=ent_x,
            amount=Decimal("200000.00"),
            paid_on=date(2026, 12, 31),
            created_by=admin_user,
        )

        # Create draft 2027 budget for sub to verify fallback transfer into 'adv_partners'
        b_2027 = create_budget(
            subsidiary=sub,
            fiscal_year=fy_2027,  # type: ignore[arg-type]
            actor=partner_user,
        )

        compute_fiscal_year_zakat(
            fiscal_year=fy_2026,  # type: ignore[arg-type]
            actor=admin_user,
        )
        approve_fiscal_year_zakat(
            fiscal_year=fy_2026,  # type: ignore[arg-type]
            actor=admin_user,
        )

        calc_x = ZakatCalculation.objects.get(
            person=person_x,  # type: ignore[arg-type]
            fiscal_year=fy_2026,  # type: ignore[arg-type]
        )
        assert calc_x.due == Decimal("20280.00")
        assert calc_x.advances_share == Decimal("25000.00")
        assert calc_x.remaining == Decimal("0.00")
        assert calc_x.carried_out == Decimal("4720.00")

        carryover = ZakatCarryover.objects.get(
            person=person_x,  # type: ignore[arg-type]
            from_year=fy_2026,  # type: ignore[arg-type]
            to_year=fy_2027,  # type: ignore[arg-type]
        )
        assert carryover.amount == Decimal("4720.00")

        adv_partners_line = BudgetLine.objects.get(budget=b_2027, item_id="adv_partners")
        assert adv_partners_line.amount == Decimal("25000.00")

        inputs, *_ = _gather_group_zakat_inputs(fy_2027)  # type: ignore[arg-type]
        assert next(i for i in inputs if i.person_id == person_x.pk).carried_in == Decimal(
            "4720.00"
        )
        _ = budget_2026

    def test_archived_subsidiary_does_not_block_zakat_completion(
        self,
        zakat_setup: dict[str, object],
    ) -> None:
        """Owner ruling: an archived subsidiary is excluded from zakat completeness."""
        admin_user = zakat_setup["admin_user"]
        fy_2026 = zakat_setup["fy_2026"]

        _setup_budget_and_distribution_example_7_1(zakat_setup)
        set_rule(
            key="nisab",
            value="600000.00",
            effective_from=date(2026, 1, 1),
            created_by=admin_user,
        )

        archived_sub = create_company(
            name="KDS Archived Subsidiary",
            founded_on=date(2025, 1, 1),
            company_type=Company.CompanyType.SUBSIDIARY,
        )
        archive_company(
            company=archived_sub,
            actor=admin_user,
            decision_ref="DEC-ARCHIVE-ZAKAT",
        )

        _, _, _, all_budgets_approved, _ = _gather_group_zakat_inputs(fy_2026)  # type: ignore[arg-type]
        assert all_budgets_approved is True

        calcs = compute_fiscal_year_zakat(
            fiscal_year=fy_2026,  # type: ignore[arg-type]
            actor=admin_user,
        )
        assert len(calcs) == 2
        assert all(c.status == ZakatCalculation.Status.DRAFT for c in calcs)

    def test_approve_2026_zakat_does_not_erode_2027_adv_zakat(
        self,
        zakat_setup: dict[str, object],
    ) -> None:
        """Approving 2026 zakat must not deduct 2026's advance from 2027's own adv_zakat line."""
        sub: Company = zakat_setup["sub"]  # type: ignore[assignment]
        fy_2026 = zakat_setup["fy_2026"]
        fy_2027 = zakat_setup["fy_2027"]
        partner_user = zakat_setup["partner_user"]
        admin_user = zakat_setup["admin_user"]

        _setup_budget_and_distribution_example_7_1(zakat_setup)
        set_rule(
            key="nisab",
            value="600000.00",
            effective_from=date(2026, 1, 1),
            created_by=admin_user,
        )

        # 1) 2026 zakat advance of 10,000 DZD
        record_zakat_advance(
            fiscal_year=fy_2026,  # type: ignore[arg-type]
            payer_subsidiary=sub,
            amount=Decimal("10000.00"),
            paid_on=date(2026, 6, 15),
            actor=admin_user,
        )

        # 2) Early 2027: open 2027 draft budget and pay a NEW 2027 zakat advance of 15,000 DZD
        b_2027 = create_budget(
            subsidiary=sub,
            fiscal_year=fy_2027,  # type: ignore[arg-type]
            actor=partner_user,
        )
        record_zakat_advance(
            fiscal_year=fy_2027,  # type: ignore[arg-type]
            payer_subsidiary=sub,
            amount=Decimal("15000.00"),
            paid_on=date(2027, 2, 15),
            actor=admin_user,
        )
        assert BudgetLine.objects.get(budget=b_2027, item_id="adv_zakat").amount == Decimal(
            "15000.00"
        )

        # 3) Compute and approve 2026 zakat
        compute_fiscal_year_zakat(
            fiscal_year=fy_2026,  # type: ignore[arg-type]
            actor=admin_user,
        )
        approve_fiscal_year_zakat(
            fiscal_year=fy_2026,  # type: ignore[arg-type]
            actor=admin_user,
        )

        # 2027's own adv_zakat (15,000) must remain intact and NOT be reduced by 2026's 10,000
        adv_zakat_2027 = BudgetLine.objects.get(budget=b_2027, item_id="adv_zakat")
        assert adv_zakat_2027.amount == Decimal("15000.00")

    def test_approve_2026_zakat_without_2027_advance_adds_only_uncovered_to_adv_partners(
        self,
        zakat_setup: dict[str, object],
    ) -> None:
        """No 2027 advance: 2027 adv_zakat stays 0, adv_partners gets uncovered portion only."""
        sub: Company = zakat_setup["sub"]  # type: ignore[assignment]
        fy_2026 = zakat_setup["fy_2026"]
        fy_2027 = zakat_setup["fy_2027"]
        partner_user = zakat_setup["partner_user"]
        admin_user = zakat_setup["admin_user"]

        _setup_budget_and_distribution_example_7_1(zakat_setup)
        set_rule(
            key="nisab",
            value="600000.00",
            effective_from=date(2026, 1, 1),
            created_by=admin_user,
        )

        # 2026 advance = 25,000; X has 200,000 entitlement, pays out 190,000 -> 10,000 remaining
        # Uncovered portion = 25,000 - 10,000 = 15,000
        record_zakat_advance(
            fiscal_year=fy_2026,  # type: ignore[arg-type]
            payer_subsidiary=sub,
            amount=Decimal("25000.00"),
            paid_on=date(2026, 7, 1),
            actor=admin_user,
        )
        ent_x = Entitlement.objects.get(
            fiscal_year=fy_2026,  # type: ignore[arg-type]
            kind=Entitlement.Kind.NORMAL,
        )
        record_payment(
            entitlement=ent_x,
            amount=Decimal("190000.00"),
            paid_on=date(2026, 12, 31),
            created_by=admin_user,
        )

        # 2027 draft budget with NO 2027 zakat advance
        b_2027 = create_budget(
            subsidiary=sub,
            fiscal_year=fy_2027,  # type: ignore[arg-type]
            actor=partner_user,
        )
        assets_before = compute_budget_totals(budget=b_2027).total_assets

        compute_fiscal_year_zakat(
            fiscal_year=fy_2026,  # type: ignore[arg-type]
            actor=admin_user,
        )
        approve_fiscal_year_zakat(
            fiscal_year=fy_2026,  # type: ignore[arg-type]
            actor=admin_user,
        )

        adv_zakat_2027 = BudgetLine.objects.get(budget=b_2027, item_id="adv_zakat")
        adv_partners_2027 = BudgetLine.objects.get(budget=b_2027, item_id="adv_partners")
        assets_after = compute_budget_totals(budget=b_2027).total_assets

        assert adv_zakat_2027.amount == Decimal("0.00")
        assert adv_partners_2027.amount == Decimal("15000.00")
        assert assets_after == assets_before + Decimal("15000.00")

    def test_approve_2026_zakat_fully_covered_by_entitlements_leaves_2027_budget_untouched(
        self,
        zakat_setup: dict[str, object],
    ) -> None:
        """When positive entitlements cover the full advance, 2027 adv_partners/adv_zakat stay 0."""
        sub: Company = zakat_setup["sub"]  # type: ignore[assignment]
        part_x: Participation = zakat_setup["part_x"]  # type: ignore[assignment]
        fy_2026 = zakat_setup["fy_2026"]
        fy_2027 = zakat_setup["fy_2027"]
        partner_user = zakat_setup["partner_user"]
        admin_user = zakat_setup["admin_user"]

        _setup_budget_and_distribution_example_7_1(zakat_setup)
        set_rule(
            key="nisab",
            value="600000.00",
            effective_from=date(2026, 1, 1),
            created_by=admin_user,
        )

        # 2026 advance = 10,000; X has 200,000 unpaid normal entitlement (fully covers 10,000)
        record_zakat_advance(
            fiscal_year=fy_2026,  # type: ignore[arg-type]
            payer_subsidiary=sub,
            amount=Decimal("10000.00"),
            paid_on=date(2026, 6, 15),
            actor=admin_user,
        )
        b_2027 = create_budget(
            subsidiary=sub,
            fiscal_year=fy_2027,  # type: ignore[arg-type]
            actor=partner_user,
        )
        assets_before = compute_budget_totals(budget=b_2027).total_assets

        compute_fiscal_year_zakat(
            fiscal_year=fy_2026,  # type: ignore[arg-type]
            actor=admin_user,
        )
        approve_fiscal_year_zakat(
            fiscal_year=fy_2026,  # type: ignore[arg-type]
            actor=admin_user,
        )

        settlement_ent = Entitlement.objects.get(
            participation=part_x,
            kind=Entitlement.Kind.ZAKAT_ADVANCE_SETTLEMENT,
        )
        assert settlement_ent.amount == Decimal("-10000.00")
        assert BudgetLine.objects.get(budget=b_2027, item_id="adv_partners").amount == Decimal(
            "0.00"
        )
        assert BudgetLine.objects.get(budget=b_2027, item_id="adv_zakat").amount == Decimal("0.00")
        assert compute_budget_totals(budget=b_2027).total_assets == assets_before
