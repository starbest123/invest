"""Baseline pinning tests for core financial calculations.

These tests pin exact calculation outputs on fixed inputs so that UX/validation
refactorings never alter any financial formula, rounding, or date weighting.
"""

from datetime import date
from decimal import Decimal

from calc.daily_split import (
    DailyEffortRatioSegment,
    DailySplitSegment,
    InvestorWeight,
    compute_daily_profit_distribution,
)
from calc.depreciation import compute_asset_depreciation_for_year
from calc.results import compute_company_result
from calc.time_weight import CapitalMovementItem, compute_pool_weights
from calc.zakat import PartnerZakatInput, compute_group_zakat


def test_pin_al_nour_2026_profit_distribution() -> None:
    """Pin exact 2026 profit distribution for 60/40 effort-money split and 3 time-weighted investors."""
    movements = [
        CapitalMovementItem(participation_id=1, amount=Decimal("1000000.00"), effective_on=date(2026, 1, 1)),
        CapitalMovementItem(participation_id=3, amount=Decimal("500000.00"), effective_on=date(2026, 1, 1)),
        CapitalMovementItem(participation_id=6, amount=Decimal("500000.00"), effective_on=date(2026, 3, 1)),
    ]
    pool_res = compute_pool_weights(
        movements=movements,
        year_start=date(2026, 1, 1),
        year_end=date(2026, 12, 31),
    )
    investor_weights = [
        InvestorWeight(
            participation_id=pid,
            weighted_capital=wc,
        )
        for pid, wc in sorted(pool_res.weighted_amounts.items())
    ]

    split_segments = [
        DailySplitSegment(
            effective_from=date(2026, 1, 1),
            effort_share=Decimal("0.60"),
            money_share=Decimal("0.40"),
        )
    ]
    effort_segments = [
        DailyEffortRatioSegment(
            participation_id=2,
            effort_ratio=Decimal("0.60"),
            effective_from=date(2026, 1, 1),
            effective_to=date(2026, 12, 31),
        ),
        DailyEffortRatioSegment(
            participation_id=4,
            effort_ratio=Decimal("0.40"),
            effective_from=date(2026, 1, 1),
            effective_to=date(2026, 12, 31),
        ),
    ]

    dist = compute_daily_profit_distribution(
        net_result=Decimal("110000.00"),
        activity_start=date(2026, 1, 1),
        activity_end=date(2026, 12, 31),
        company_splits=split_segments,
        effort_segments=effort_segments,
        investor_weights=investor_weights,
    )

    assert dist.effort_shares[2] == Decimal("39600.00")
    assert dist.effort_shares[4] == Decimal("26400.00")
    assert dist.money_shares[1] == Decimal("22926.48")
    assert dist.money_shares[3] == Decimal("11463.24")
    assert dist.money_shares[6] == Decimal("9610.28")
    assert (
        sum(dist.effort_shares.values()) + sum(dist.money_shares.values())
        == Decimal("110000.00")
    )


def test_pin_asset_depreciation_with_leap_year() -> None:
    """Pin exact 2026 depreciation for 120,000.00 over 4 years (exact annual 30,000.00)."""
    dep = compute_asset_depreciation_for_year(
        original_value=Decimal("120000.00"),
        acquired_on=date(2026, 1, 1),
        useful_life_years=4,
        year_label=2026,
        year_start=date(2026, 1, 1),
        year_end=date(2026, 12, 31),
    )
    assert dep.amount == Decimal("30000.00")
    assert dep.net_after == Decimal("90000.00")
    assert dep.days_counted == 365


def test_pin_zakat_calculation_2026() -> None:
    """Pin exact zakat calculation for 1,150,002.92 own funds with group non-zakat deductions."""
    res = compute_group_zakat(
        partners=[
            PartnerZakatInput(
                person_id=1,
                capital_end_of_year=Decimal("1000000.00"),
                result_share=Decimal("150002.92"),
                carried_in=Decimal("0.00"),
            ),
            PartnerZakatInput(
                person_id=2,
                capital_end_of_year=Decimal("500000.00"),
                result_share=Decimal("40001.46"),
                carried_in=Decimal("0.00"),
            ),
        ],
        group_investments_net=Decimal("50000.00"),
        group_rent_advances=Decimal("10000.00"),
        nisab=Decimal("600000.00"),
        zakat_rate=Decimal("0.02600000"),
        total_zakat_advances=Decimal("0.00"),
    )
    assert len(res.by_person) == 2
    p1 = res.by_person[1]
    assert p1.own_funds == Decimal("1150002.92")
    assert p1.base == Decimal("1109174.52")
    assert p1.due == Decimal("28838.54")
    assert p1.remaining == Decimal("28838.54")


def test_pin_company_result_without_grants() -> None:
    """Pin company result equation: total_assets - total_capital - total_debts."""
    res = compute_company_result(
        total_assets=Decimal("610000.00"),
        total_capital=Decimal("400000.00"),
        total_debts=Decimal("100000.00"),
        grant_rates={},
    )
    assert res.result_before_grants == Decimal("110000.00")
    assert res.grants_total == Decimal("0.00")
    assert res.net_result == Decimal("110000.00")
