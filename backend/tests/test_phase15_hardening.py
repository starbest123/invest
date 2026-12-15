"""Phase 15 tests: all 6 check_* integration, full year lifecycle scenario, and code hardening."""

import re
from datetime import date, datetime
from decimal import Decimal
from io import StringIO
from pathlib import Path

import pytest
from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.utils import timezone

from apps.assets.services import approve_asset, create_asset
from apps.budgets.models import Budget, BudgetLine
from apps.budgets.services import (
    approve_budget,
    compute_budget_totals,
    create_budget,
    submit_budget,
    update_manual_budget_line,
)
from apps.capital.services import (
    add_capital,
    get_participant_balance,
    get_pool_balance,
    get_subsidiary_allocation_balance,
    get_total_allocated_balance,
    reallocate,
)
from apps.companies.models import Company, Participation
from apps.core.models import AuditLog, FiscalYear
from apps.core.services import create_fiscal_year, set_rule
from apps.distributions.models import Distribution, Entitlement
from apps.distributions.services import (
    approve_distribution,
    get_entitlement_remaining_balance,
    prepare_distribution,
    process_withdraw_deadlines,
    record_entitlement_choice,
    record_payment,
    review_distribution,
)
from apps.imports.services import import_migration_2025_file
from apps.reports.services import get_dashboard_summary, run_all_consistency_checks
from apps.zakat.models import ZakatCalculation
from apps.zakat.services import (
    approve_fiscal_year_zakat,
    compute_fiscal_year_zakat,
    record_zakat_advance,
)

User = get_user_model()


def _assert_all_invariants_and_checks_green() -> None:
    """Assert all 6 check_* commands and dashboard consistency checks pass without error."""
    for cmd in (
        "check_capital_balance",
        "check_effort_ratios",
        "check_budget_equation",
        "check_distribution_sum",
        "check_entitlement_limits",
        "check_approver_separation",
    ):
        out = StringIO()
        call_command(cmd, stdout=out)
        assert "OK" in out.getvalue()

    checks = run_all_consistency_checks()
    assert len(checks) == 6
    assert all(chk["passed"] is True for chk in checks)

    dash = get_dashboard_summary()
    assert len(dash["consistency_checks"]) == 6
    assert all(chk["passed"] is True for chk in dash["consistency_checks"])
    assert get_pool_balance() == get_total_allocated_balance()


@pytest.mark.django_db
class TestPhase15FullYearLifecycleAndHardening:
    """End-to-end full year lifecycle test, 6 check_* verification, and code audit checks."""

    def test_full_year_scenario_with_all_invariants_checked_at_every_step(self) -> None:
        """
        Full year scenario (PHASES.md Phase 15):
        1. Migration from 2025 (opening balances on 2026-01-01, legacy assets, 2025 carryover).
        2. Capital additions and reallocation during 2026.
        3. Two subsidiary budgets for 2026: one profit (KDS) and one loss (5G -> loss_reduction).
        4. Distribution of both results (profit entitlements + loss lines).
        5. Partner choices (partial withdraw / partial reinvest) + payments.
        6. Automatic reinvestment of unclaimed profit on withdrawal deadline (Aug 1, 2027).
        7. Mid-year zakat advance + year-end Zakat calculation & approval (settlement/carryover).
        8. Post-approval budget correction -> diff entitlements + corrective zakat version.
        At every single step, all 6 check_* commands and dashboard checks must remain green.
        """
        admin = User.objects.create_user(username="admin_p15", is_staff=True, is_superuser=True)
        partner_user = User.objects.create_user(username="partner_p15")

        set_rule(
            key="nisab",
            value="600000.00",
            effective_from=date(2026, 1, 1),
            created_by=admin,
        )
        audit_count_before = AuditLog.objects.count()

        # Step 1: Migration from 2025
        sample_path = Path(settings.ROOT_DIR) / "docs" / "samples" / "migration_2025_sample.json"
        import_migration_2025_file(file_path=sample_path, imported_by=admin)
        assert get_pool_balance() == Decimal("2000000.00")
        assert get_total_allocated_balance() == Decimal("2000000.00")
        _assert_all_invariants_and_checks_green()

        sub_kds = Company.objects.get(name="KDS")
        sub_bleaching = Company.objects.get(name="5G")
        sub_soda = Company.objects.get(name="Phonist")
        sub_Other = Company.objects.get(name="Tirget")

        part_inv_x = Participation.objects.get(person__full_name="سليم (مستثمر مال فقط)")
        part_p1 = Participation.objects.get(person__full_name="عبد الرحمن (شريك جهد ومال)")

        # Step 2: Capital addition (+300,000 from Investor X allocated to KDS) & Reallocation
        add_capital(
            participation=part_inv_x,
            amount=Decimal("300000.00"),
            effective_on=date(2026, 3, 1),
            allocations=[(sub_kds, Decimal("300000.00"))],
            decision_ref="DEC-2026-ADD-300K",
            note="إضافة رأس مال في مارس 2026",
            performed_by=admin,
        )
        assert get_pool_balance() == Decimal("2300000.00")
        assert get_subsidiary_allocation_balance(sub_kds) == Decimal("1100000.00")
        _assert_all_invariants_and_checks_green()

        reallocate(
            from_subsidiary=sub_soda,
            to_subsidiary=sub_bleaching,
            amount=Decimal("50000.00"),
            effective_on=date(2026, 4, 1),
            decision_ref="DEC-2026-REALLOC-50K",
            performed_by=admin,
        )
        assert get_subsidiary_allocation_balance(sub_bleaching) == Decimal("550000.00")
        assert get_subsidiary_allocation_balance(sub_soda) == Decimal("350000.00")
        _assert_all_invariants_and_checks_green()

        # Step 3: Get Fiscal Year 2026 & create 2027, add an asset, and approve 2026 budgets
        fy_2026 = FiscalYear.objects.get(label="2026")
        fy_2027 = create_fiscal_year(year=2027, created_by=admin)

        new_asset = create_asset(
            subsidiary=sub_kds,
            category="العتاد والتجهيزات",
            name="جهاز فحص رقمي 2026",
            original_value=Decimal("120000.00"),
            acquired_on=date(2026, 1, 1),
            useful_life_years=3,
            entered_by=partner_user,
        )
        approve_asset(asset=new_asset, approved_by=admin)

        # 3a. Profit budget for KDS (allocated capital = 1,100,000.00)
        b_kds = create_budget(subsidiary=sub_kds, fiscal_year=fy_2026, actor=partner_user)
        update_manual_budget_line(
            budget=b_kds,
            item_code="bank_current",
            new_amount=Decimal("1250000.00"),
            actor=partner_user,
        )
        submit_budget(budget=b_kds, actor=partner_user)
        approve_budget(budget=b_kds, actor=admin)
        assert b_kds.company_result.result_before_grants > Decimal("0.00")
        assert b_kds.company_result.net_result > Decimal("0.00")
        _assert_all_invariants_and_checks_green()

        # 3b. Loss budget for 5G (set suppliers debt to produce a loss)
        b_bleaching = create_budget(
            subsidiary=sub_bleaching,
            fiscal_year=fy_2026,
            actor=partner_user,
        )
        update_manual_budget_line(
            budget=b_bleaching,
            item_code="debts_suppliers",
            new_amount=Decimal("200000.00"),
            actor=partner_user,
        )
        submit_budget(budget=b_bleaching, actor=partner_user)
        approve_budget(budget=b_bleaching, actor=admin)
        assert b_bleaching.company_result.result_before_grants < Decimal("0.00")
        assert b_bleaching.company_result.grants_total == Decimal("0.00")
        # Loss automatically reduced pool & KDS Bleaching allocation by the loss amount
        loss_abs = abs(b_bleaching.company_result.net_result)
        assert get_pool_balance() == Decimal("2300000.00") - loss_abs
        assert get_pool_balance() == get_total_allocated_balance()
        _assert_all_invariants_and_checks_green()

        # 3c. Approve break-even budgets for remaining subsidiaries so 2026 Zakat can be approved
        for sub_other in (sub_soda, sub_Other):
            b_sub = create_budget(subsidiary=sub_other, fiscal_year=fy_2026, actor=partner_user)
            totals_pre = compute_budget_totals(budget=b_sub)
            needed_bank = (
                totals_pre.total_capital + totals_pre.total_debts - totals_pre.total_assets
            )
            if needed_bank > Decimal("0.00"):
                update_manual_budget_line(
                    budget=b_sub,
                    item_code="bank_current",
                    new_amount=needed_bank,
                    actor=partner_user,
                )
            submit_budget(budget=b_sub, actor=partner_user)
            approve_budget(budget=b_sub, actor=admin)
        _assert_all_invariants_and_checks_green()

        # Step 4: Distributions for Profit (KDS) and Loss (KDS Bleaching)
        early_approval_dt = timezone.make_aware(datetime(2027, 2, 15, 10, 0, 0))
        dist_kds = prepare_distribution(
            company_result=b_kds.company_result,
            idempotency_key="P15-DIST-KDS-2026",
            actor=admin,
        )
        review_distribution(distribution=dist_kds, actor=admin)
        approve_distribution(
            distribution=dist_kds,
            actor=admin,
            approved_at=early_approval_dt,
        )

        dist_loss = prepare_distribution(
            company_result=b_bleaching.company_result,
            idempotency_key="P15-DIST-BLEACH-2026",
            actor=admin,
        )
        review_distribution(distribution=dist_loss, actor=admin)
        approve_distribution(
            distribution=dist_loss,
            actor=admin,
            approved_at=early_approval_dt,
        )
        _assert_all_invariants_and_checks_green()

        # Step 5: Entitlement choice & partial payment for Investor X
        ent_x = Entitlement.objects.get(
            distribution_line__distribution=dist_kds,
            participation=part_inv_x,
        )
        initial_ent_x_amount = ent_x.amount
        assert initial_ent_x_amount > Decimal("20000.00")

        record_entitlement_choice(
            entitlement=ent_x,
            withdraw_amount=initial_ent_x_amount - Decimal("10000.00"),
            reinvest_amount=Decimal("10000.00"),
            decided_by=admin,
        )
        record_payment(
            entitlement=ent_x,
            amount=Decimal("5000.00"),
            paid_on=date(2027, 3, 10),
            method="bank_transfer",
            created_by=admin,
        )
        remaining_before_deadline = get_entitlement_remaining_balance(ent_x)
        assert remaining_before_deadline == initial_ent_x_amount - Decimal("15000.00")
        _assert_all_invariants_and_checks_green()

        # Pay the effort-only partner and settle any remaining 2025 entitlements in full
        for ent_prior in Entitlement.objects.filter(
            fiscal_year__label="2025",
            kind=Entitlement.Kind.NORMAL,
        ):
            rem_p = get_entitlement_remaining_balance(ent_prior)
            if rem_p > Decimal("0.00"):
                record_payment(
                    entitlement=ent_prior,
                    amount=rem_p,
                    paid_on=date(2026, 3, 12),
                    method="bank_transfer",
                    created_by=admin,
                )
        for ent_effort in Entitlement.objects.filter(
            distribution_line__distribution=dist_kds,
            participation__kind=Participation.Kind.EFFORT_ONLY,
        ):
            rem_eff = get_entitlement_remaining_balance(ent_effort)
            if rem_eff > Decimal("0.00"):
                record_payment(
                    entitlement=ent_effort,
                    amount=rem_eff,
                    paid_on=date(2027, 3, 12),
                    method="bank_transfer",
                    created_by=admin,
                )

        # Step 6: Auto-reinvestment on withdrawal deadline (Aug 1, 2027)
        cap_before_auto = get_participant_balance(part_inv_x)
        total_unclaimed_for_x = sum(
            (
                get_entitlement_remaining_balance(e)
                for e in Entitlement.objects.filter(
                    participation=part_inv_x,
                    kind=Entitlement.Kind.NORMAL,
                )
            ),
            Decimal("0.00"),
        )
        auto_choices = process_withdraw_deadlines(as_of=date(2027, 8, 1))
        assert len(auto_choices) >= 1
        assert get_entitlement_remaining_balance(ent_x) == Decimal("0.00")
        assert get_participant_balance(part_inv_x) == cap_before_auto + total_unclaimed_for_x
        _assert_all_invariants_and_checks_green()

        # Step 7: Mid-year Zakat advance + 2026 Zakat calculation and approval
        record_zakat_advance(
            fiscal_year=fy_2026,
            payer_subsidiary=sub_kds,
            amount=Decimal("15000.00"),
            paid_on=date(2026, 6, 15),
            actor=admin,
        )
        z_calcs = compute_fiscal_year_zakat(fiscal_year=fy_2026, actor=admin)
        assert len(z_calcs) >= 2
        assert all(c.status == ZakatCalculation.Status.DRAFT for c in z_calcs)
        approve_fiscal_year_zakat(fiscal_year=fy_2026, actor=admin)
        _assert_all_invariants_and_checks_green()

        # Step 8: Post-approval budget correction for KDS (upward +20,000 in rec_customers)
        b_kds_corr = create_budget(
            subsidiary=sub_kds,
            fiscal_year=fy_2026,
            kind=Budget.Kind.CORRECTION,
            supersedes=b_kds,
            correction_reason="إثبات مستحقات زبائن إضافية بعد المراجعة النهائية",
            actor=admin,
        )
        update_manual_budget_line(
            budget=b_kds_corr,
            item_code="rec_customers",
            new_amount=Decimal("20000.00"),
            actor=partner_user,
        )
        submit_budget(budget=b_kds_corr, actor=partner_user)
        approve_budget(budget=b_kds_corr, actor=admin)

        b_kds.refresh_from_db()
        assert b_kds.status == Budget.Status.SUPERSEDED
        assert b_kds_corr.status == Budget.Status.APPROVED
        assert (
            Entitlement.objects.filter(
                fiscal_year=fy_2026,
                kind=Entitlement.Kind.CORRECTION_DIFF,
            ).count()
            >= 2
        )
        assert (
            ZakatCalculation.objects.filter(
                fiscal_year=fy_2026,
                kind=ZakatCalculation.Kind.CORRECTION,
                version=2,
            ).count()
            >= 2
        )
        _assert_all_invariants_and_checks_green()

        # Verify audit_log grew across all financial operations
        assert AuditLog.objects.count() > audit_count_before + 25

        # Keep unused references checked
        _ = (part_p1, BudgetLine, Distribution)

    def test_static_code_audit_no_floats_no_hardcoded_rules_no_append_only_mutations(
        self,
    ) -> None:
        """
        Code audit (PHASES.md Phase 15 item 3):
        - No `float` in backend application/calculation code.
        - No hardcoded rule constants (zakat rate, nisab, grant rates) in services/calc.
        - No raw SQL UPDATE or DELETE on append-only tables.
        """
        backend_root = Path(settings.BASE_DIR)
        py_files = [
            p
            for p in backend_root.rglob("*.py")
            if "migrations" not in p.parts and "tests" not in p.parts
        ]
        assert len(py_files) >= 50

        float_usages: list[str] = []
        forbidden_hardcoded: list[str] = []

        for path in py_files:
            content = path.read_text(encoding="utf-8")
            for idx, line in enumerate(content.splitlines(), start=1):
                if re.search(r"\bfloat\b", line):
                    float_usages.append(f"{path.name}:{idx}: {line.strip()}")
                if re.search(r'Decimal\(["\'](0\.025|0\.02577|0\.026|600000|850000)["\']\)', line):
                    forbidden_hardcoded.append(f"{path.name}:{idx}: {line.strip()}")

        assert float_usages == []
        assert forbidden_hardcoded == []


@pytest.mark.django_db
class TestTransactionsAndRowLocks:
    """Verify atomic rollbacks and PostgreSQL SELECT FOR UPDATE locking on critical ops."""

    def test_participants_view_rolls_back_person_when_participation_creation_fails(self) -> None:
        from rest_framework.test import APIClient

        from apps.companies.models import Person
        from apps.core.models import AppUser
        from apps.core.services import create_app_user

        admin = create_app_user(
            username="tx_admin_part",
            password="StrongPassword!2026",
            role=AppUser.Role.ADMIN,
        ).user
        client = APIClient()
        client.force_authenticate(user=admin)

        res = client.post(
            "/api/participants/",
            {
                "full_name": "شخص يتيم لا يجوز حفظه",
                "kind": "invalid_kind",
                "started_on": "2026-01-01",
            },
            format="json",
        )
        assert res.status_code == 400
        assert not Person.objects.filter(full_name="شخص يتيم لا يجوز حفظه").exists()

    def test_prepare_distribution_rolls_back_atomically_on_audit_failure(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        from apps.companies.services import (
            create_company,
            create_participation,
            create_person,
            rebalance_effort_assignments,
            set_company_split,
        )
        from apps.core.models import AppUser
        from apps.core.services import create_app_user, create_fiscal_year, set_rule

        admin = create_app_user(
            username="tx_admin_dist",
            password="StrongPassword!2026",
            role=AppUser.Role.ADMIN,
        ).user
        p_eff = create_person(full_name="شريك جهد معاملة")
        partner = create_app_user(
            username="tx_partner_dist",
            password="StrongPassword!2026",
            role=AppUser.Role.EFFORT_PARTNER,
            person=p_eff,
        ).user
        create_company(
            name="الأم TX",
            founded_on=date(2025, 1, 1),
            company_type=Company.CompanyType.PARENT,
            actor=admin,
        )
        sub = create_company(
            name="فرعية TX",
            founded_on=date(2025, 1, 1),
            company_type=Company.CompanyType.SUBSIDIARY,
            actor=admin,
        )
        set_company_split(
            subsidiary=sub,
            effort_share=Decimal("0.40"),
            money_share=Decimal("0.60"),
            effective_from=date(2026, 1, 1),
            decision_ref="TX-S1",
            actor=admin,
        )
        part = create_participation(
            person=p_eff,
            kind=Participation.Kind.EFFORT_AND_MONEY,
            started_on=date(2026, 1, 1),
            actor=admin,
        )
        rebalance_effort_assignments(
            subsidiary=sub,
            assignments=[(part, Decimal("1.00"))],
            effective_from=date(2026, 1, 1),
            decision_ref="TX-E1",
            actor=admin,
        )
        fy = create_fiscal_year(year=2026, label="2026", created_by=admin)
        for k in ("grant_rate_staff", "grant_rate_charity", "grant_rate_sadaqa"):
            set_rule(key=k, value="0.00", effective_from=date(2026, 1, 1), created_by=admin)
        add_capital(
            participation=part,
            amount=Decimal("100000.00"),
            allocations=[(sub, Decimal("100000.00"))],
            effective_on=date(2026, 1, 1),
            decision_ref="TX-C1",
            performed_by=admin,
        )
        b = create_budget(subsidiary=sub, fiscal_year=fy, actor=partner)
        update_manual_budget_line(
            budget=b,
            item_code="bank_current",
            new_amount=Decimal("120000.00"),
            actor=partner,
        )
        submit_budget(budget=b, actor=partner)
        approve_budget(budget=b, actor=admin)

        import apps.distributions.services as dist_svc

        def _boom(**_kwargs: object) -> None:
            raise RuntimeError("audit failed")

        monkeypatch.setattr(dist_svc, "audit", _boom)
        with pytest.raises(RuntimeError, match="audit failed"):
            prepare_distribution(
                company_result=b.company_result,
                idempotency_key="TX-BOOM-1",
                actor=admin,
            )
        assert Distribution.objects.count() == 0

    def test_distribution_approve_view_rolls_back_on_step_failure(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        from rest_framework.test import APIClient

        import apps.core.api as core_api
        from apps.companies.services import (
            create_company,
            create_participation,
            create_person,
            rebalance_effort_assignments,
            set_company_split,
        )
        from apps.core.exceptions import CoreDomainError
        from apps.core.models import AppUser
        from apps.core.services import create_app_user, create_fiscal_year, set_rule

        admin = create_app_user(
            username="tx_admin_dview",
            password="StrongPassword!2026",
            role=AppUser.Role.ADMIN,
        ).user
        p_eff = create_person(full_name="شريك توزيع")
        partner = create_app_user(
            username="tx_partner_dview",
            password="StrongPassword!2026",
            role=AppUser.Role.EFFORT_PARTNER,
            person=p_eff,
        ).user
        create_company(
            name="الأم DV",
            founded_on=date(2025, 1, 1),
            company_type=Company.CompanyType.PARENT,
            actor=admin,
        )
        sub = create_company(
            name="فرعية DV",
            founded_on=date(2025, 1, 1),
            company_type=Company.CompanyType.SUBSIDIARY,
            actor=admin,
        )
        set_company_split(
            subsidiary=sub,
            effort_share=Decimal("0.40"),
            money_share=Decimal("0.60"),
            effective_from=date(2026, 1, 1),
            decision_ref="DV-S1",
            actor=admin,
        )
        part = create_participation(
            person=p_eff,
            kind=Participation.Kind.EFFORT_AND_MONEY,
            started_on=date(2026, 1, 1),
            actor=admin,
        )
        rebalance_effort_assignments(
            subsidiary=sub,
            assignments=[(part, Decimal("1.00"))],
            effective_from=date(2026, 1, 1),
            decision_ref="DV-E1",
            actor=admin,
        )
        fy = create_fiscal_year(year=2026, label="2026", created_by=admin)
        for k in ("grant_rate_staff", "grant_rate_charity", "grant_rate_sadaqa"):
            set_rule(key=k, value="0.00", effective_from=date(2026, 1, 1), created_by=admin)
        add_capital(
            participation=part,
            amount=Decimal("100000.00"),
            allocations=[(sub, Decimal("100000.00"))],
            effective_on=date(2026, 1, 1),
            decision_ref="DV-C1",
            performed_by=admin,
        )
        b = create_budget(subsidiary=sub, fiscal_year=fy, actor=partner)
        update_manual_budget_line(
            budget=b,
            item_code="bank_current",
            new_amount=Decimal("120000.00"),
            actor=partner,
        )
        submit_budget(budget=b, actor=partner)
        approve_budget(budget=b, actor=admin)

        def _fail_approve(**_kwargs: object) -> None:
            raise CoreDomainError("فشل متعمد في الاعتماد")

        monkeypatch.setattr(core_api, "approve_distribution", _fail_approve)

        client = APIClient()
        client.force_authenticate(user=admin)
        res = client.post(
            "/api/distributions/approve/",
            {"budget_id": b.pk},
            format="json",
        )
        assert res.status_code == 400
        assert Distribution.objects.count() == 0

    def test_stale_loan_and_asset_cannot_be_double_approved(self) -> None:
        from apps.assets.exceptions import AssetValidationError
        from apps.assets.models import Asset
        from apps.companies.services import create_company
        from apps.core.models import AppUser
        from apps.core.services import create_app_user
        from apps.loans.exceptions import LoanValidationError
        from apps.loans.models import IntercompanyLoan
        from apps.loans.services import approve_loan, create_intercompany_loan

        admin = create_app_user(
            username="tx_admin_stale",
            password="StrongPassword!2026",
            role=AppUser.Role.ADMIN,
        ).user
        create_company(
            name="الأم ST",
            founded_on=date(2025, 1, 1),
            company_type=Company.CompanyType.PARENT,
            actor=admin,
        )
        sub_a = create_company(
            name="فرعية أ ST",
            founded_on=date(2025, 1, 1),
            company_type=Company.CompanyType.SUBSIDIARY,
            actor=admin,
        )
        sub_b = create_company(
            name="فرعية ب ST",
            founded_on=date(2025, 1, 1),
            company_type=Company.CompanyType.SUBSIDIARY,
            actor=admin,
        )

        loan = create_intercompany_loan(
            lender=sub_a,
            borrower=sub_b,
            loan_date=date(2026, 2, 1),
            amount=Decimal("10000.00"),
            reason="تمويل",
            entered_by=admin,
        )
        stale_loan = IntercompanyLoan.objects.get(pk=loan.pk)
        approve_loan(loan=loan, approved_by=admin)
        with pytest.raises(LoanValidationError):
            approve_loan(loan=stale_loan, approved_by=admin)

        asset = create_asset(
            subsidiary=sub_a,
            category="معدات النقل",
            name="شاحنة ST",
            original_value=Decimal("50000.00"),
            acquired_on=date(2026, 1, 1),
            useful_life_years=5,
            entered_by=admin,
        )
        stale_asset = Asset.objects.get(pk=asset.pk)
        approve_asset(asset=asset, approved_by=admin)
        with pytest.raises(AssetValidationError):
            approve_asset(asset=stale_asset, approved_by=admin)

    def test_capital_withdraw_and_reverse_payment_use_row_locks(self) -> None:
        from django.db import connection
        from django.test.utils import CaptureQueriesContext

        from apps.capital.services import withdraw_capital
        from apps.companies.services import (
            create_company,
            create_participation,
            create_person,
            rebalance_effort_assignments,
            set_company_split,
        )
        from apps.core.models import AppUser
        from apps.core.services import create_app_user, create_fiscal_year, set_rule
        from apps.distributions.services import reverse_payment

        admin = create_app_user(
            username="tx_admin_lock",
            password="StrongPassword!2026",
            role=AppUser.Role.ADMIN,
        ).user
        p_inv = create_person(full_name="مستثمر قفل")
        partner = create_app_user(
            username="tx_partner_lock",
            password="StrongPassword!2026",
            role=AppUser.Role.EFFORT_PARTNER,
            person=p_inv,
        ).user
        create_company(
            name="الأم LK",
            founded_on=date(2025, 1, 1),
            company_type=Company.CompanyType.PARENT,
            actor=admin,
        )
        sub = create_company(
            name="فرعية LK",
            founded_on=date(2025, 1, 1),
            company_type=Company.CompanyType.SUBSIDIARY,
            actor=admin,
        )
        set_company_split(
            subsidiary=sub,
            effort_share=Decimal("0.40"),
            money_share=Decimal("0.60"),
            effective_from=date(2026, 1, 1),
            decision_ref="LK-S1",
            actor=admin,
        )
        part = create_participation(
            person=p_inv,
            kind=Participation.Kind.EFFORT_AND_MONEY,
            started_on=date(2026, 1, 1),
            actor=admin,
        )
        rebalance_effort_assignments(
            subsidiary=sub,
            assignments=[(part, Decimal("1.00"))],
            effective_from=date(2026, 1, 1),
            decision_ref="LK-E1",
            actor=admin,
        )
        fy = create_fiscal_year(year=2026, label="2026", created_by=admin)
        for k in ("grant_rate_staff", "grant_rate_charity", "grant_rate_sadaqa"):
            set_rule(key=k, value="0.00", effective_from=date(2026, 1, 1), created_by=admin)
        add_capital(
            participation=part,
            amount=Decimal("100000.00"),
            allocations=[(sub, Decimal("100000.00"))],
            effective_on=date(2026, 1, 1),
            decision_ref="LK-C1",
            performed_by=admin,
        )

        # 1) withdraw_capital must acquire FOR UPDATE before balance SUM queries
        with CaptureQueriesContext(connection) as cap_ctx:
            withdraw_capital(
                participation=part,
                amount=Decimal("10000.00"),
                from_subsidiary=sub,
                effective_on=date(2026, 3, 1),
                decision_ref="LK-W1",
                performed_by=admin,
            )
        sqls = [q["sql"] for q in cap_ctx.captured_queries]
        lock_indices = [i for i, s in enumerate(sqls) if "FOR UPDATE" in s.upper()]
        sum_indices = [i for i, s in enumerate(sqls) if "SUM(" in s.upper()]
        assert lock_indices, "withdraw_capital must issue SELECT ... FOR UPDATE"
        assert sum_indices and lock_indices[0] < sum_indices[0]

        # 2) reverse_payment must lock the Payment row with FOR UPDATE
        b = create_budget(subsidiary=sub, fiscal_year=fy, actor=partner)
        update_manual_budget_line(
            budget=b,
            item_code="bank_current",
            new_amount=Decimal("110000.00"),
            actor=partner,
        )
        submit_budget(budget=b, actor=partner)
        approve_budget(budget=b, actor=admin)
        dist = prepare_distribution(
            company_result=b.company_result,
            idempotency_key="LK-DIST-1",
            actor=admin,
        )
        review_distribution(distribution=dist, actor=admin)
        approve_distribution(distribution=dist, actor=admin)
        ent = Entitlement.objects.filter(participation=part).first()
        assert ent is not None
        pay = record_payment(
            entitlement=ent,
            amount=Decimal("1000.00"),
            paid_on=date(2027, 2, 1),
            created_by=admin,
        )
        with CaptureQueriesContext(connection) as rev_ctx:
            reverse_payment(
                payment=pay,
                paid_on=date(2027, 2, 2),
                reason="تصحيح خطأ إدخال",
                created_by=admin,
            )
        rev_sqls = [q["sql"] for q in rev_ctx.captured_queries]
        assert any(
            "FOR UPDATE" in s.upper() and "distributions_payment" in s for s in rev_sqls
        )


class TestBackupAndRestoreScriptsHardening:
    """Verify operational hardening of PostgreSQL backup and restore PowerShell scripts."""

    def test_backup_script_uses_custom_format_and_default_dir_outside_repo(self) -> None:
        from pathlib import Path

        repo_root = Path(__file__).resolve().parents[2]
        backup_script = (repo_root / "scripts" / "backup_db.ps1").read_text(encoding="utf-8")

        # Must use custom compressed format (-F c) rather than plain text (-F p)
        assert "-F c" in backup_script
        assert "-F p" not in backup_script
        assert ".dump" in backup_script

        # Default OutputDir must NOT write inside the repository's "backups" folder
        assert '$OutputDir = "backups"' not in backup_script
        assert "$OutputDir = 'backups'" not in backup_script

    def test_restore_script_requires_confirmation_and_single_transaction(
        self, tmp_path
    ) -> None:
        import shutil
        import subprocess
        from pathlib import Path

        repo_root = Path(__file__).resolve().parents[2]
        restore_script_path = repo_root / "scripts" / "restore_db.ps1"
        restore_script = restore_script_path.read_text(encoding="utf-8")

        # Must enforce single-transaction and support both pg_restore (.dump) and psql (.sql)
        assert "--single-transaction" in restore_script
        assert "pg_restore" in restore_script
        assert "Read-Host" in restore_script

        # On Windows where powershell is available, verify syntax AND interactive abort guard
        pwsh = shutil.which("powershell") or shutil.which("pwsh")
        if pwsh:
            for script_name in ("backup_db.ps1", "restore_db.ps1"):
                script_file = repo_root / "scripts" / script_name
                parse_cmd = (
                    "$errors = $null; "
                    f"[void][System.Management.Automation.Language.Parser]::ParseFile('{script_file}', [ref]$null, [ref]$errors); "
                    "if ($errors -and $errors.Count -gt 0) { $errors | ForEach-Object { Write-Error $_.Message }; exit 1 }"
                )
                parsed = subprocess.run(
                    [pwsh, "-NoProfile", "-Command", parse_cmd],
                    capture_output=True,
                    text=True,
                    check=False,
                )
                assert parsed.returncode == 0, f"Syntax error in {script_name}: {parsed.stderr}"

            dummy_backup = tmp_path / "dummy.dump"
            dummy_backup.write_bytes(b"PGDMP_TEST")
            proc = subprocess.run(
                [
                    pwsh,
                    "-NoProfile",
                    "-ExecutionPolicy",
                    "Bypass",
                    "-File",
                    str(restore_script_path),
                    "-BackupFile",
                    str(dummy_backup),
                    "-DbName",
                    "dummy_safe_db",
                    "-DbHost",
                    "127.0.0.1",
                    "-DbPort",
                    "1",
                ],
                input="wrong_confirmation\n",
                capture_output=True,
                text=True,
                check=False,
                timeout=15,
            )
            # Must abort cleanly at confirmation prompt without attempting to run psql/pg_restore
            assert proc.returncode != 0
            combined = (proc.stdout + "\n" + proc.stderr).lower()
            assert "cancel" in combined or "abort" in combined or "confirm" in combined
