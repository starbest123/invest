"""Phase 3 tests: pure calculation engine copying numbers from CALCULATIONS.md (T00-T15)."""

from datetime import date
from decimal import Decimal

from calc.corrections import compute_correction_diff
from calc.daily_split import (
    DailyEffortRatioSegment,
    DailySplitSegment,
    InvestorWeight,
    compute_daily_profit_distribution,
    compute_loss_distribution,
)
from calc.depreciation import (
    compute_asset_depreciation_for_year,
    compute_asset_schedule,
    compute_useful_life_end_date,
)
from calc.profitability import compute_profitability
from calc.results import compute_company_result
from calc.rounding import distribute_rounded
from calc.time_weight import (
    CapitalMovementItem,
    compute_movement_days_and_weight,
    compute_pool_weights,
    count_effective_days_in_period,
)
from calc.zakat import (
    PartnerZakatInput,
    compute_group_zakat,
)


class TestT00Rounding:
    """§0 T00: Distributed rounding with largest-share rule and smallest participation_id."""

    def test_t00_equal_split_three_ways(self) -> None:
        """T00: 100.00 split equally among 3 -> 33.34, 33.33, 33.33."""
        total = Decimal("100.00")
        unrounded = [
            Decimal("100") / Decimal("3"),
            Decimal("100") / Decimal("3"),
            Decimal("100") / Decimal("3"),
        ]
        res = distribute_rounded(total=total, raw_shares=unrounded, tiebreak_ids=[10, 20, 30])
        assert res == [Decimal("33.34"), Decimal("33.33"), Decimal("33.33")]
        assert sum(res) == Decimal("100.00")

    def test_t00_largest_share_absorbs_remainder(self) -> None:
        """When shares differ, the largest share absorbs the rounding difference."""
        total = Decimal("100.00")
        raw = [
            Decimal("100") * Decimal("1") / Decimal("6"),
            Decimal("100") * Decimal("1") / Decimal("6"),
            Decimal("100") * Decimal("4") / Decimal("6"),
        ]
        res = distribute_rounded(total=total, raw_shares=raw, tiebreak_ids=[1, 2, 99])
        assert res == [Decimal("16.67"), Decimal("16.67"), Decimal("66.66")]
        assert sum(res) == Decimal("100.00")


class TestT01AndT02TimeWeight:
    """§1 Time-weighting and pool ratios (T01, T02, Examples 1.1-1.3)."""

    def test_t01_example_1_1_time_weighted_ratios(self) -> None:
        """T01 (Example 1.1): 2026 (365d), A deposits 100 on Jan 1, B deposits 100 on Jul 1."""
        movements = [
            CapitalMovementItem(
                participation_id=1,
                amount=Decimal("100.00"),
                effective_on=date(2026, 1, 1),
            ),
            CapitalMovementItem(
                participation_id=2,
                amount=Decimal("100.00"),
                effective_on=date(2026, 7, 1),
            ),
        ]
        result = compute_pool_weights(
            movements=movements,
            year_start=date(2026, 1, 1),
            year_end=date(2026, 12, 31),
        )
        assert result.weighted_amounts[1] == Decimal("36500.00")
        assert result.weighted_amounts[2] == Decimal("18400.00")
        assert result.total_weighted == Decimal("54900.00")
        assert result.display_ratios[1] == Decimal("0.66484517")
        assert result.display_ratios[2] == Decimal("0.33515483")
        assert result.display_ratios[1] + result.display_ratios[2] == Decimal("1.00000000")

    def test_t02_example_1_2_withdrawal_day_not_counted(self) -> None:
        """T02 (Example 1.2): 100 deposited Jan 1 and withdrawn Mar 1 -> 59 days."""
        days = count_effective_days_in_period(
            deposit_date=date(2026, 1, 1),
            withdrawal_date=date(2026, 3, 1),
            period_start=date(2026, 1, 1),
            period_end=date(2026, 12, 31),
        )
        assert days == 59

        movements = [
            CapitalMovementItem(
                participation_id=1,
                amount=Decimal("100.00"),
                effective_on=date(2026, 1, 1),
            ),
            CapitalMovementItem(
                participation_id=1,
                amount=Decimal("-100.00"),
                effective_on=date(2026, 3, 1),
            ),
        ]
        res = compute_pool_weights(
            movements=movements,
            year_start=date(2026, 1, 1),
            year_end=date(2026, 12, 31),
        )
        assert res.weighted_amounts[1] == Decimal("5900.00")

    def test_example_1_3_reinvested_profit_weighted_from_effective_on(self) -> None:
        """Example 1.3: Profit reinvested on Mar 15, 2027 with effective_on Jan 1, 2027."""
        movements = [
            CapitalMovementItem(
                participation_id=1,
                amount=Decimal("10000.00"),
                effective_on=date(2027, 1, 1),
            ),
        ]
        res = compute_pool_weights(
            movements=movements,
            year_start=date(2027, 1, 1),
            year_end=date(2027, 12, 31),
        )
        assert res.weighted_amounts[1] == Decimal("3650000.00")

    def test_unified_movement_days_and_weight_prior_year_current_year_and_future_year(
        self,
    ) -> None:
        """
        Stage 1 verification:
        - Amount effective 01/07/2025 has 184 days (50.41%) in 2025 (year n),
          and full 365 days (100.00%) in 2026 (year n+1).
        - Amount effective 20/03/2020 has 287/366 days (78.42%) in leap year 2020,
          and full 365 days (100.00%) in 2025 and 2026.
        - Amount effective in a later year (01/01/2027) has 0 days (0.00%) in 2026.
        """
        # 1. Movement effective 2025-07-01
        days_2025, pct_2025 = compute_movement_days_and_weight(
            effective_on=date(2025, 7, 1),
            year_start=date(2025, 1, 1),
            year_end=date(2025, 12, 31),
        )
        assert days_2025 == 184
        assert pct_2025 == Decimal("50.41")

        days_2026, pct_2026 = compute_movement_days_and_weight(
            effective_on=date(2025, 7, 1),
            year_start=date(2026, 1, 1),
            year_end=date(2026, 12, 31),
        )
        assert days_2026 == 365
        assert pct_2026 == Decimal("100.00")

        # 2. Movement effective 2020-03-20
        days_2020, pct_2020 = compute_movement_days_and_weight(
            effective_on=date(2020, 3, 20),
            year_start=date(2020, 1, 1),
            year_end=date(2020, 12, 31),
        )
        assert days_2020 == 287
        assert pct_2020 == Decimal("78.42")

        days_2020_in_2026, pct_2020_in_2026 = compute_movement_days_and_weight(
            effective_on=date(2020, 3, 20),
            year_start=date(2026, 1, 1),
            year_end=date(2026, 12, 31),
        )
        assert days_2020_in_2026 == 365
        assert pct_2020_in_2026 == Decimal("100.00")

        # 3. Movement effective in a future year (2027-01-01 viewed in 2026)
        days_future, pct_future = compute_movement_days_and_weight(
            effective_on=date(2027, 1, 1),
            year_start=date(2026, 1, 1),
            year_end=date(2026, 12, 31),
        )
        assert days_future == 0
        assert pct_future == Decimal("0.00")

        # 4. compute_pool_weights uses the exact same unified calculation
        movements = [
            CapitalMovementItem(
                participation_id=1,
                amount=Decimal("2350000.00"),
                effective_on=date(2020, 3, 20),
            ),
            CapitalMovementItem(
                participation_id=1,
                amount=Decimal("100000.00"),
                effective_on=date(2025, 7, 1),
            ),
            CapitalMovementItem(
                participation_id=2,
                amount=Decimal("500000.00"),
                effective_on=date(2027, 1, 1),
            ),
        ]
        res_2025 = compute_pool_weights(
            movements=movements,
            year_start=date(2025, 1, 1),
            year_end=date(2025, 12, 31),
        )
        assert res_2025.weighted_amounts[1] == Decimal("876150000.00")
        assert res_2025.weighted_amounts[2] == Decimal("0.00")

        res_2026 = compute_pool_weights(
            movements=movements,
            year_start=date(2026, 1, 1),
            year_end=date(2026, 12, 31),
        )
        assert res_2026.weighted_amounts[1] == Decimal("894250000.00")
        assert res_2026.weighted_amounts[2] == Decimal("0.00")


class TestT03ToT05ResultsAndGrants:
    """§2 Result before grants, grants, and net result (T03, T04, T05)."""

    def test_t03_example_2_1_result_before_grants(self) -> None:
        """T03 (Example 2.1): Assets 1,000,000 - (Capital 600,000 + Debts 250,000) = 150,000."""
        res = compute_company_result(
            total_assets=Decimal("1000000.00"),
            total_capital=Decimal("600000.00"),
            total_debts=Decimal("250000.00"),
            grant_rates={
                "staff": Decimal("0"),
                "charity": Decimal("0"),
                "sadaqa": Decimal("0"),
            },
        )
        assert res.result_before_grants == Decimal("150000.00")
        assert res.total_assets == res.total_capital + res.total_debts + res.result_before_grants

    def test_t04_example_2_2_grants_and_net_result(self) -> None:
        """T04 (Example 2.2): Result 100,000 with rates 5%, 2.5%, 2.5% -> net 90,000."""
        res = compute_company_result(
            total_assets=Decimal("1000000.00"),
            total_capital=Decimal("600000.00"),
            total_debts=Decimal("300000.00"),
            grant_rates={
                "staff": Decimal("0.05"),
                "charity": Decimal("0.025"),
                "sadaqa": Decimal("0.025"),
            },
        )
        assert res.result_before_grants == Decimal("100000.00")
        assert res.grants["staff"] == Decimal("5000.00")
        assert res.grants["charity"] == Decimal("2500.00")
        assert res.grants["sadaqa"] == Decimal("2500.00")
        assert res.grants_total == Decimal("10000.00")
        assert res.net_result == Decimal("90000.00")
        assert res.result_type == "profit"

    def test_t05_example_2_3_loss_has_zero_grants(self) -> None:
        """T05 (Example 2.3): Result before grants -50,000 -> no grants -> net -50,000."""
        res = compute_company_result(
            total_assets=Decimal("800000.00"),
            total_capital=Decimal("600000.00"),
            total_debts=Decimal("250000.00"),
            grant_rates={
                "staff": Decimal("0.05"),
                "charity": Decimal("0.025"),
                "sadaqa": Decimal("0.025"),
            },
        )
        assert res.result_before_grants == Decimal("-50000.00")
        assert res.grants_total == Decimal("0.00")
        assert res.grants == {}
        assert res.net_result == Decimal("-50000.00")
        assert res.result_type == "loss"


class TestT06ToT08DailySplitAndLoss:
    """§3 & §4 Day-by-day profit distribution (T06, T07, T07b) and loss distribution (T08)."""

    def test_t06_and_t07_example_3_1_daily_profit_distribution(self) -> None:
        """T06 & T07 (Example 3.1): Net 365,000 across 365 days with split change on Day 101."""
        day_101 = date(2026, 4, 11)
        res = compute_daily_profit_distribution(
            net_result=Decimal("365000.00"),
            activity_start=date(2026, 1, 1),
            activity_end=date(2026, 12, 31),
            company_splits=[
                DailySplitSegment(
                    effective_from=date(2026, 1, 1),
                    effort_share=Decimal("0.65"),
                    money_share=Decimal("0.35"),
                ),
                DailySplitSegment(
                    effective_from=day_101,
                    effort_share=Decimal("0.50"),
                    money_share=Decimal("0.50"),
                ),
            ],
            effort_segments=[
                DailyEffortRatioSegment(
                    participation_id=1,
                    effort_ratio=Decimal("0.50"),
                    effective_from=date(2026, 1, 1),
                    effective_to=date(2026, 4, 10),
                ),
                DailyEffortRatioSegment(
                    participation_id=2,
                    effort_ratio=Decimal("0.50"),
                    effective_from=date(2026, 1, 1),
                    effective_to=date(2026, 4, 10),
                ),
                DailyEffortRatioSegment(
                    participation_id=1,
                    effort_ratio=Decimal("0.40"),
                    effective_from=day_101,
                    effective_to=None,
                ),
                DailyEffortRatioSegment(
                    participation_id=2,
                    effort_ratio=Decimal("0.30"),
                    effective_from=day_101,
                    effective_to=None,
                ),
                DailyEffortRatioSegment(
                    participation_id=3,
                    effort_ratio=Decimal("0.30"),
                    effective_from=day_101,
                    effective_to=None,
                ),
            ],
            investor_weights=[
                InvestorWeight(participation_id=10, weighted_capital=Decimal("70")),
                InvestorWeight(participation_id=20, weighted_capital=Decimal("30")),
            ],
        )

        assert res.active_days == 365
        assert res.total_effort_pool == Decimal("197500.00")
        assert res.total_money_pool == Decimal("167500.00")
        assert res.effort_shares[1] == Decimal("85500.00")
        assert res.effort_shares[2] == Decimal("72250.00")
        assert res.effort_shares[3] == Decimal("39750.00")
        assert sum(res.effort_shares.values()) == Decimal("197500.00")

        assert res.money_shares[10] == Decimal("117250.00")
        assert res.money_shares[20] == Decimal("50250.00")
        assert sum(res.money_shares.values()) == Decimal("167500.00")

        total_distributed = sum(res.effort_shares.values()) + sum(res.money_shares.values())
        assert total_distributed == Decimal("365000.00")
        assert res.weighted_money_share == Decimal("0.45890411")

    def test_t07b_example_3_2_mid_year_subsidiary(self) -> None:
        """T07b (Example 3.2): Subsidiary starts Apr 1, 2026 -> 275 days, Net 275,000."""
        res = compute_daily_profit_distribution(
            net_result=Decimal("275000.00"),
            activity_start=date(2026, 4, 1),
            activity_end=date(2026, 12, 31),
            company_splits=[
                DailySplitSegment(
                    effective_from=date(2026, 4, 1),
                    effort_share=Decimal("0.50"),
                    money_share=Decimal("0.50"),
                ),
            ],
            effort_segments=[
                DailyEffortRatioSegment(
                    participation_id=1,
                    effort_ratio=Decimal("1.00"),
                    effective_from=date(2026, 4, 1),
                    effective_to=None,
                ),
            ],
            investor_weights=[
                InvestorWeight(participation_id=10, weighted_capital=Decimal("70")),
                InvestorWeight(participation_id=20, weighted_capital=Decimal("30")),
            ],
        )

        assert res.active_days == 275
        assert res.effort_shares[1] == Decimal("137500.00")
        assert res.money_shares[10] == Decimal("96250.00")
        assert res.money_shares[20] == Decimal("41250.00")
        total_distributed = sum(res.effort_shares.values()) + sum(res.money_shares.values())
        assert total_distributed == Decimal("275000.00")

    def test_t08_example_4_1_loss_distribution(self) -> None:
        """T08 (Example 4.1): Loss -50,000 with ratios 0.60 and 0.40 -> -30,000 and -20,000."""
        res = compute_loss_distribution(
            net_loss=Decimal("-50000.00"),
            investor_weights=[
                InvestorWeight(participation_id=1, weighted_capital=Decimal("60")),
                InvestorWeight(participation_id=2, weighted_capital=Decimal("40")),
            ],
        )
        assert res.loss_shares[1] == Decimal("-30000.00")
        assert res.loss_shares[2] == Decimal("-20000.00")
        assert sum(res.loss_shares.values()) == Decimal("-50000.00")


class TestT09AndT10Depreciation:
    """§5 Annual straight-line depreciation with daily prorata temporis (T09, T10)."""

    def test_t09_example_5_1_new_asset_full_schedule(self) -> None:
        """T09 (Example 5.1): 1,200,000 acquired Oct 1, 2026, useful life 5 years (1826 days)."""
        end_date, total_days = compute_useful_life_end_date(
            acquired_on=date(2026, 10, 1),
            useful_life_years=5,
        )
        assert end_date == date(2031, 9, 30)
        assert total_days == 1826

        years = [
            (2026, date(2026, 1, 1), date(2026, 12, 31)),
            (2027, date(2027, 1, 1), date(2027, 12, 31)),
            (2028, date(2028, 1, 1), date(2028, 12, 31)),
            (2029, date(2029, 1, 1), date(2029, 12, 31)),
            (2030, date(2030, 1, 1), date(2030, 12, 31)),
            (2031, date(2031, 1, 1), date(2031, 12, 31)),
        ]
        schedule = compute_asset_schedule(
            original_value=Decimal("1200000.00"),
            acquired_on=date(2026, 10, 1),
            useful_life_years=5,
            fiscal_years=years,
        )

        expected = {
            2026: (92, Decimal("60493.15"), Decimal("60493.15"), Decimal("1139506.85")),
            2027: (365, Decimal("240000.00"), Decimal("300493.15"), Decimal("899506.85")),
            2028: (366, Decimal("240000.00"), Decimal("540493.15"), Decimal("659506.85")),
            2029: (365, Decimal("240000.00"), Decimal("780493.15"), Decimal("419506.85")),
            2030: (365, Decimal("240000.00"), Decimal("1020493.15"), Decimal("179506.85")),
            2031: (273, Decimal("179506.85"), Decimal("1200000.00"), Decimal("0.00")),
        }

        for row in schedule:
            exp_days, exp_depr, exp_acc, exp_net = expected[row.year_label]
            assert row.days_counted == exp_days
            assert row.amount == exp_depr
            assert row.accumulated_after == exp_acc
            assert row.net_after == exp_net

        assert sum(r.amount for r in schedule) == Decimal("1200000.00")

    def test_t10_example_5_2_legacy_asset(self) -> None:
        """T10 (Example 5.2): 1,200,000 acquired Jul 1, 2024, 5 years (prorata in leap year 2024)."""
        row_2025 = compute_asset_depreciation_for_year(
            original_value=Decimal("1200000.00"),
            acquired_on=date(2024, 7, 1),
            useful_life_years=5,
            year_label=2025,
            year_start=date(2025, 1, 1),
            year_end=date(2025, 12, 31),
        )
        assert row_2025.amount == Decimal("240000.00")
        assert row_2025.accumulated_after == Decimal("360655.74")
        assert row_2025.net_after == Decimal("839344.26")

        row_2026 = compute_asset_depreciation_for_year(
            original_value=Decimal("1200000.00"),
            acquired_on=date(2024, 7, 1),
            useful_life_years=5,
            year_label=2026,
            year_start=date(2026, 1, 1),
            year_end=date(2026, 12, 31),
        )
        assert row_2026.amount == Decimal("240000.00")
        assert row_2026.accumulated_after == Decimal("600655.74")
        assert row_2026.net_after == Decimal("599344.26")

    def test_mixeur_leap_purchase_and_non_divisible_rounding(self) -> None:
        """Full years stay exact (2,700.00) across leap years; non-divisible sums close cleanly."""
        mixeur_years = [(yr, date(yr, 1, 1), date(yr, 12, 31)) for yr in range(2024, 2035)]
        schedule = compute_asset_schedule(
            original_value=Decimal("27000.00"),
            acquired_on=date(2024, 6, 1),
            useful_life_years=10,
            fiscal_years=mixeur_years,
        )
        by_year = {row.year_label: row for row in schedule}
        assert by_year[2024].amount == Decimal("1578.69")
        for full_yr in range(2025, 2034):
            assert by_year[full_yr].amount == Decimal("2700.00")
        assert by_year[2034].amount == Decimal("1121.31")
        assert by_year[2034].net_after == Decimal("0.00")
        assert sum(r.amount for r in schedule) == Decimal("27000.00")

        # Non-divisible: 100.00 / 3 -> 33.33, 33.34, 33.33
        non_div = compute_asset_schedule(
            original_value=Decimal("100.00"),
            acquired_on=date(2026, 1, 1),
            useful_life_years=3,
            fiscal_years=[(yr, date(yr, 1, 1), date(yr, 12, 31)) for yr in range(2026, 2029)],
        )
        assert [r.amount for r in non_div] == [Decimal("33.33"), Decimal("33.34"), Decimal("33.33")]
        assert non_div[-1].net_after == Decimal("0.00")

    def test_example_5_3_fully_depreciated_before_2026_and_feb_29(self) -> None:
        """Example 5.3: Asset fully depreciated before 2026 has net 0.00 and 0.00 depreciation."""
        row = compute_asset_depreciation_for_year(
            original_value=Decimal("500000.00"),
            acquired_on=date(2019, 1, 1),
            useful_life_years=5,
            year_label=2026,
            year_start=date(2026, 1, 1),
            year_end=date(2026, 12, 31),
        )
        assert row.amount == Decimal("0.00")
        assert row.accumulated_after == Decimal("500000.00")
        assert row.net_after == Decimal("0.00")
        assert row.days_counted == 0

        end_date, _ = compute_useful_life_end_date(
            acquired_on=date(2024, 2, 29),
            useful_life_years=5,
        )
        assert end_date == date(2029, 2, 27)


class TestT11Profitability:
    """§6 Profitability ratios (T11, Examples 6.1 & 6.2)."""

    def test_t11_example_6_1_profitability(self) -> None:
        """T11 (Example 6.1): Net 100,000, money_share 0.35, capital 500,000 -> 7% and 20%."""
        res = compute_profitability(
            net_result=Decimal("100000.00"),
            weighted_money_share=Decimal("0.35000000"),
            allocated_capital=Decimal("500000.00"),
        )
        assert res.capital_profitability == Decimal("0.07000000")
        assert res.project_profitability == Decimal("0.20000000")


class TestT12ToT14Zakat:
    """§7 Zakat base, non-zakat deductions, advances, and carryover (T12, T13, T13b, T14)."""

    def test_t12_example_7_1_zakat_base_and_due(self) -> None:
        """T12 (Example 7.1): Nisab 600,000, rate 2.6%, X 1,200,000, Y 800,000."""
        res = compute_group_zakat(
            partners=[
                PartnerZakatInput(
                    person_id=1,
                    capital_end_of_year=Decimal("1000000.00"),
                    result_share=Decimal("200000.00"),
                    carried_in=Decimal("0.00"),
                ),
                PartnerZakatInput(
                    person_id=2,
                    capital_end_of_year=Decimal("800000.00"),
                    result_share=Decimal("0.00"),
                    carried_in=Decimal("0.00"),
                ),
            ],
            group_investments_net=Decimal("600000.00"),
            group_rent_advances=Decimal("100000.00"),
            nisab=Decimal("600000.00"),
            zakat_rate=Decimal("0.026"),
            total_zakat_advances=Decimal("0.00"),
        )

        x = res.by_person[1]
        y = res.by_person[2]

        assert x.own_funds == Decimal("1200000.00")
        assert x.non_zakat_share == Decimal("420000.00")
        assert x.base == Decimal("780000.00")
        assert x.is_zakatable is True
        assert x.due == Decimal("20280.00")

        assert y.own_funds == Decimal("800000.00")
        assert y.non_zakat_share == Decimal("280000.00")
        assert y.base == Decimal("520000.00")
        assert y.is_zakatable is False
        assert y.due == Decimal("0.00")

        assert x.non_zakat_share + y.non_zakat_share == Decimal("700000.00")

    def test_t13_and_t13b_example_7_2_and_7_4_zakat_advance_and_settlement(self) -> None:
        """T13 & T13b (Examples 7.2 & 7.4): Advance 10,000 -> X remaining 10,280.00."""
        res = compute_group_zakat(
            partners=[
                PartnerZakatInput(
                    person_id=1,
                    capital_end_of_year=Decimal("1000000.00"),
                    result_share=Decimal("200000.00"),
                ),
                PartnerZakatInput(
                    person_id=2,
                    capital_end_of_year=Decimal("800000.00"),
                    result_share=Decimal("0.00"),
                ),
            ],
            group_investments_net=Decimal("600000.00"),
            group_rent_advances=Decimal("100000.00"),
            nisab=Decimal("600000.00"),
            zakat_rate=Decimal("0.026"),
            total_zakat_advances=Decimal("10000.00"),
        )
        x = res.by_person[1]
        y = res.by_person[2]
        assert x.advances_share == Decimal("10000.00")
        assert y.advances_share == Decimal("0.00")
        assert x.remaining == Decimal("10280.00")
        assert x.carried_out == Decimal("0.00")
        assert x.settlement_entitlement_amount == Decimal("-10000.00")
        assert Decimal("15000.00") + x.settlement_entitlement_amount == Decimal("5000.00")

    def test_t14_example_7_3_surplus_carried_over(self) -> None:
        """T14 (Example 7.3): Advance 25,000 -> X carried_out 4,720.00."""
        res = compute_group_zakat(
            partners=[
                PartnerZakatInput(
                    person_id=1,
                    capital_end_of_year=Decimal("1000000.00"),
                    result_share=Decimal("200000.00"),
                ),
                PartnerZakatInput(
                    person_id=2,
                    capital_end_of_year=Decimal("800000.00"),
                    result_share=Decimal("0.00"),
                ),
            ],
            group_investments_net=Decimal("600000.00"),
            group_rent_advances=Decimal("100000.00"),
            nisab=Decimal("600000.00"),
            zakat_rate=Decimal("0.026"),
            total_zakat_advances=Decimal("25000.00"),
        )
        x = res.by_person[1]
        assert x.advances_share == Decimal("25000.00")
        assert x.remaining == Decimal("0.00")
        assert x.carried_out == Decimal("4720.00")
        assert x.settlement_entitlement_amount == Decimal("-25000.00")

    def test_zakat_edge_cases(self) -> None:
        """Edge cases: base == nisab, negative base -> 0, negative result, no eligible partner."""
        res_exact = compute_group_zakat(
            partners=[
                PartnerZakatInput(
                    person_id=1,
                    capital_end_of_year=Decimal("600000.00"),
                    result_share=Decimal("0.00"),
                ),
            ],
            group_investments_net=Decimal("0.00"),
            group_rent_advances=Decimal("0.00"),
            nisab=Decimal("600000.00"),
            zakat_rate=Decimal("0.026"),
            total_zakat_advances=Decimal("0.00"),
        )
        assert res_exact.by_person[1].is_zakatable is True
        assert res_exact.by_person[1].due == Decimal("15600.00")

        res_none = compute_group_zakat(
            partners=[
                PartnerZakatInput(
                    person_id=1,
                    capital_end_of_year=Decimal("500000.00"),
                    result_share=Decimal("-100000.00"),
                ),
            ],
            group_investments_net=Decimal("600000.00"),
            group_rent_advances=Decimal("0.00"),
            nisab=Decimal("600000.00"),
            zakat_rate=Decimal("0.026"),
            total_zakat_advances=Decimal("5000.00"),
        )
        assert res_none.by_person[1].own_funds == Decimal("400000.00")
        assert res_none.by_person[1].base == Decimal("0.00")
        assert res_none.by_person[1].is_zakatable is False
        assert res_none.by_person[1].advances_share == Decimal("0.00")
        assert res_none.advances_needs_review is True


class TestT15Corrections:
    """§8 Corrective version difference (T15, Examples 8.1 & 8.2)."""

    def test_t15_example_8_1_and_8_2_correction_diff(self) -> None:
        """T15 (Example 8.1 & 8.2): Old 20,000 -> New 16,000 => -4,000; New 24,000 => +4,000."""
        diff_neg = compute_correction_diff(
            old_shares={1: Decimal("20000.00")},
            new_shares={1: Decimal("16000.00")},
        )
        assert diff_neg[1] == Decimal("-4000.00")

        diff_pos = compute_correction_diff(
            old_shares={1: Decimal("20000.00")},
            new_shares={1: Decimal("24000.00")},
        )
        assert diff_pos[1] == Decimal("4000.00")
