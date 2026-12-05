from datetime import date
from decimal import Decimal

import pytest
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from apps.assets.services import approve_asset, create_asset
from apps.budgets.services import (
    approve_budget,
    create_budget,
    submit_budget,
    update_manual_budget_line,
)
from apps.capital.services import add_capital, withdraw_capital
from apps.companies.models import Company, Participation, Person
from apps.companies.services import (
    create_participation,
    rebalance_effort_assignments,
    set_company_split,
    unarchive_company,
)
from apps.core.models import AppUser, AuditLog, FiscalYear
from apps.core.services import set_rule
from apps.distributions.services import (
    DistributionValidationError,
    approve_distribution,
    record_entitlement_choice,
    record_payment,
    reverse_payment,
)
from apps.loans.services import approve_loan, create_intercompany_loan, record_loan_repayment


def _bootstrap_archive_fixture():
    user_model = get_user_model()
    admin = user_model.objects.create_user(username="arch_admin", password="StrongPass123!")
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
    set_rule(key="reconciliation_diff_threshold", value="0.20", effective_from=date(2026, 1, 1))
    set_rule(key="withdraw_deadline", value="08-01", effective_from=date(2026, 1, 1))
    set_rule(key="withdraw_grace_days", value=30, effective_from=date(2026, 1, 1))
    set_rule(
        key="asset_categories",
        value=["العتاد والتجهيزات"],
        effective_from=date(2026, 1, 1),
    )

    Company.objects.create(name="الأم", type=Company.CompanyType.PARENT, founded_on=date(2020, 1, 1))
    sub = Company.objects.create(
        name="فرعية للإغلاق",
        type=Company.CompanyType.SUBSIDIARY,
        founded_on=date(2020, 1, 1),
    )
    other = Company.objects.create(
        name="فرعية أخرى",
        type=Company.CompanyType.SUBSIDIARY,
        founded_on=date(2020, 1, 1),
    )
    set_company_split(
        subsidiary=sub,
        effort_share=Decimal("0.60000000"),
        money_share=Decimal("0.40000000"),
        effective_from=date(2026, 1, 1),
        decision_ref="sp-1",
        actor=admin,
    )
    p1 = Person.objects.create(full_name="شريك الإغلاق")
    part1 = create_participation(
        person=p1,
        kind=Participation.Kind.EFFORT_AND_MONEY,
        started_on=date(2026, 1, 1),
    )
    rebalance_effort_assignments(
        subsidiary=sub,
        assignments=[(part1, Decimal("1.00000000"))],
        effective_from=date(2026, 1, 1),
        decision_ref="eff-1",
        actor=admin,
    )
    return admin, fy, sub, other, part1


@pytest.mark.django_db
def test_archive_blocks_until_capital_loans_budgets_distributions_entitlements_settled_and_requires_asset_ack() -> None:
    admin, fy, sub, other, part1 = _bootstrap_archive_fixture()
    client = APIClient()
    client.force_authenticate(user=admin)

    # 1. Capital allocated -> blocked
    add_capital(
        participation=part1,
        amount=Decimal("500000.00"),
        effective_on=date(2026, 1, 1),
        allocations=[(sub, Decimal("500000.00"))],
        decision_ref="cap-init",
        performed_by=admin,
    )
    # 2. Open loan -> blocked
    loan = create_intercompany_loan(
        lender=other,
        borrower=sub,
        amount=Decimal("50000.00"),
        loan_date=date(2026, 2, 1),
        reason="سلفة اختبار",
        decision_ref="loan-1",
        entered_by=admin,
    )
    approve_loan(loan=loan, approved_by=admin)
    # 3. Draft budget -> blocked
    budget = create_budget(subsidiary=sub, fiscal_year=fy, actor=admin)
    update_manual_budget_line(
        budget=budget,
        item_code="cash_treasury",
        new_amount=Decimal("600000.00"),
        actor=admin,
    )

    resp1 = client.post(
        f"/api/companies/{sub.pk}/archive/",
        {"reason": "إغلاق الشركة"},
        format="json",
    )
    assert resp1.status_code == 400
    kinds1 = {b["kind"] for b in resp1.data["blockers"]}
    assert {"capital", "loan", "budget"}.issubset(kinds1)

    # Approve budget -> undistributed result blocks archive
    submit_budget(budget=budget, actor=admin)
    approve_budget(budget=budget, actor=admin)
    resp2 = client.post(
        f"/api/companies/{sub.pk}/archive/",
        {"reason": "إغلاق الشركة"},
        format="json",
    )
    assert resp2.status_code == 400
    kinds2 = {b["kind"] for b in resp2.data["blockers"]}
    assert "distribution" in kinds2

    # Approve distribution -> unsettled entitlement blocks archive
    d_resp = client.post(
        "/api/distributions/approve/",
        {"budget_id": budget.pk, "idempotency_key": "arch-dist-1"},
        format="json",
    )
    assert d_resp.status_code in (200, 201)
    budget.refresh_from_db()
    dist = budget.company_result.distribution
    resp3 = client.post(
        f"/api/companies/{sub.pk}/archive/",
        {"reason": "إغلاق الشركة"},
        format="json",
    )
    assert resp3.status_code == 400
    kinds3 = {b["kind"] for b in resp3.data["blockers"]}
    assert "entitlement" in kinds3

    # Settle entitlements, loan, and withdraw capital
    for line in dist.lines.all():
        for ent in line.entitlements.all():
            record_entitlement_choice(
                entitlement=ent,
                withdraw_amount=ent.amount,
                reinvest_amount=Decimal("0.00"),
                decided_by=admin,
            )
            record_payment(
                entitlement=ent,
                amount=ent.amount,
                paid_on=date(2026, 6, 15),
                method="bank_transfer",
                decision_ref="pay-settle",
                created_by=admin,
            )

    record_loan_repayment(
        loan=loan,
        amount=Decimal("50000.00"),
        repaid_on=date(2026, 6, 15),
        decision_ref="loan-settle",
        actor=admin,
    )
    withdraw_capital(
        participation=part1,
        amount=Decimal("500000.00"),
        from_subsidiary=sub,
        effective_on=date(2027, 1, 5),
        decision_ref="cap-out",
        performed_by=admin,
    )

    # Add an asset -> archive blocked until acknowledge_assets=True
    asset = create_asset(
        subsidiary=sub,
        category="العتاد والتجهيزات",
        name="آلة نجارة",
        original_value=Decimal("100000.00"),
        acquired_on=date(2026, 1, 1),
        useful_life_years=4,
        entered_by=admin,
    )
    approve_asset(asset=asset, approved_by=admin)

    resp4 = client.post(
        f"/api/companies/{sub.pk}/archive/",
        {"reason": "إغلاق الشركة"},
        format="json",
    )
    assert resp4.status_code == 400
    assert resp4.data["blockers"][0]["kind"] == "asset_ack"
    assert len(resp4.data["assets"]) == 1

    # Acknowledge assets -> archive succeeds and records snapshot in AuditLog
    resp5 = client.post(
        f"/api/companies/{sub.pk}/archive/",
        {"reason": "إغلاق نهائي وتصفية", "acknowledge_assets": True},
        format="json",
    )
    assert resp5.status_code == 200
    assert resp5.data["is_active"] is False

    log = AuditLog.objects.filter(action="archive_company", object_id=sub.pk).latest("id")
    assert log.new_value["assets_acknowledged"] is True
    assert len(log.new_value["assets_snapshot"]) == 1


@pytest.mark.django_db
def test_unarchive_company_is_admin_only_requires_reason_and_logs_audit() -> None:
    admin, _fy, sub, _other, _part1 = _bootstrap_archive_fixture()
    user_model = get_user_model()
    partner_user = user_model.objects.create_user(username="unarch_partner", password="StrongPass123!")
    AppUser.objects.create(user=partner_user, role=AppUser.Role.EFFORT_PARTNER)

    admin_client = APIClient()
    admin_client.force_authenticate(user=admin)
    assert admin_client.post(f"/api/companies/{sub.pk}/archive/", {"reason": "أرشفة تجريبية"}, format="json").status_code == 200

    # Effort partner -> 403 Forbidden
    partner_client = APIClient()
    partner_client.force_authenticate(user=partner_user)
    assert partner_client.post(f"/api/companies/{sub.pk}/unarchive/", {"reason": "إعادة تفعيل"}, format="json").status_code == 403

    # Empty reason -> 400 Bad Request
    r_empty = admin_client.post(f"/api/companies/{sub.pk}/unarchive/", {"reason": "   "}, format="json")
    assert r_empty.status_code == 400

    # Valid unarchive -> 200 OK + AuditLog
    r_ok = admin_client.post(f"/api/companies/{sub.pk}/unarchive/", {"reason": "استئناف النشاط بقرار مجلس الإدارة"}, format="json")
    assert r_ok.status_code == 200
    assert r_ok.data["is_active"] is True
    sub.refresh_from_db()
    assert sub.is_active is True
    assert sub.archived_at is None
    assert AuditLog.objects.filter(action="unarchive_company", object_id=sub.pk, reason="استئناف النشاط بقرار مجلس الإدارة").exists()


@pytest.mark.django_db
def test_archived_company_blocks_new_inflows_assets_loans_budgets_and_allows_outflows() -> None:
    from apps.assets.exceptions import AssetValidationError
    from apps.budgets.exceptions import BudgetValidationError
    from apps.capital.exceptions import CapitalValidationError
    from apps.capital.services import allocate_capital, reallocate, record_profit_reinvest
    from apps.loans.exceptions import LoanValidationError

    admin, fy, sub, other, part1 = _bootstrap_archive_fixture()
    # Give sub some historical capital before archiving directly in DB (simulating KDS/5G case)
    add_capital(
        participation=part1,
        amount=Decimal("400000.00"),
        effective_on=date(2026, 1, 1),
        allocations=[(sub, Decimal("400000.00"))],
        decision_ref="hist-cap",
        performed_by=admin,
    )
    sub.is_active = False
    sub.save(update_fields=["is_active"])

    # Unallocated pool for allocate test
    add_capital(
        participation=part1,
        amount=Decimal("100000.00"),
        effective_on=date(2026, 2, 1),
        allocations=[],
        decision_ref="unalloc-cap",
        performed_by=admin,
    )

    # 1. Blocked: add_capital with allocation to archived sub
    with pytest.raises(CapitalValidationError):
        add_capital(
            participation=part1,
            amount=Decimal("50000.00"),
            effective_on=date(2026, 3, 1),
            allocations=[(sub, Decimal("50000.00"))],
            decision_ref="blk-add",
            performed_by=admin,
        )

    # 2. Blocked: allocate_capital to archived sub
    with pytest.raises(CapitalValidationError):
        allocate_capital(
            participation=part1,
            allocations=[(sub, Decimal("50000.00"))],
            effective_on=date(2026, 3, 1),
            decision_ref="blk-alloc",
            performed_by=admin,
        )

    # 3. Blocked: reallocate TO archived sub
    add_capital(
        participation=part1,
        amount=Decimal("100000.00"),
        effective_on=date(2026, 2, 1),
        allocations=[(other, Decimal("100000.00"))],
        decision_ref="other-cap",
        performed_by=admin,
    )
    with pytest.raises(CapitalValidationError):
        reallocate(
            from_subsidiary=other,
            to_subsidiary=sub,
            amount=Decimal("50000.00"),
            effective_on=date(2026, 3, 1),
            decision_ref="blk-realloc-to",
            performed_by=admin,
        )

    # 4. Blocked: record_profit_reinvest into archived sub
    with pytest.raises(CapitalValidationError):
        record_profit_reinvest(
            participation=part1,
            amount=Decimal("10000.00"),
            source_subsidiary=sub,
            effective_on=date(2027, 1, 1),
            decision_ref="blk-reinv",
            performed_by=admin,
        )

    # 5. Blocked: create_asset, create_intercompany_loan, create_budget
    with pytest.raises(AssetValidationError):
        create_asset(
            subsidiary=sub,
            category="العتاد والتجهيزات",
            name="أصل مرفوض",
            original_value=Decimal("10000.00"),
            acquired_on=date(2026, 3, 1),
            useful_life_years=4,
            entered_by=admin,
        )
    with pytest.raises(LoanValidationError):
        create_intercompany_loan(
            lender=other,
            borrower=sub,
            amount=Decimal("10000.00"),
            loan_date=date(2026, 3, 1),
            reason="سلفة مرفوضة",
            entered_by=admin,
        )
    with pytest.raises(BudgetValidationError):
        create_budget(subsidiary=sub, fiscal_year=fy, actor=admin)

    # 6. Allowed: reallocate FROM archived sub and withdraw_capital FROM archived sub
    reallocate(
        from_subsidiary=sub,
        to_subsidiary=other,
        amount=Decimal("100000.00"),
        effective_on=date(2026, 3, 1),
        decision_ref="ok-realloc-from",
        performed_by=admin,
    )
    withdraw_capital(
        participation=part1,
        amount=Decimal("300000.00"),
        from_subsidiary=sub,
        effective_on=date(2026, 4, 1),
        decision_ref="ok-wd-from",
        performed_by=admin,
    )


@pytest.mark.django_db
def test_zakat_calculation_emits_warning_when_company_archived_in_fiscal_year() -> None:
    from django.utils import timezone as dj_tz

    admin, fy, sub, other, part1 = _bootstrap_archive_fixture()
    set_rule(key="nisab", value="100000.00", effective_from=date(2026, 1, 1))
    set_rule(key="zakat_rate", value="0.025", effective_from=date(2026, 1, 1))

    # Archive `sub` with archived_at inside 2026
    sub.is_active = False
    sub.archived_at = dj_tz.make_aware(dj_tz.datetime(2026, 6, 15, 12, 0))
    sub.save(update_fields=["is_active", "archived_at"])

    client = APIClient()
    client.force_authenticate(user=admin)
    resp = client.post("/api/zakat/", {"fiscal_year_id": fy.pk}, format="json")
    assert resp.status_code == 200
    assert "warning" in resp.data
    assert sub.name in resp.data["warning"]


@pytest.mark.django_db
def test_reverse_payment_blocked_for_archived_company_and_restored_after_unarchive() -> None:
    admin, fy, sub, _other, part1 = _bootstrap_archive_fixture()
    set_rule(key="withdraw_deadline", value={"month": 8, "day": 1}, effective_from=date(2026, 1, 1))
    add_capital(
        participation=part1,
        amount=Decimal("100000.00"),
        effective_on=date(2026, 1, 1),
        allocations=[(sub, Decimal("100000.00"))],
        decision_ref="cap-rev-1",
        performed_by=admin,
    )
    budget = create_budget(subsidiary=sub, fiscal_year=fy, actor=admin)
    update_manual_budget_line(
        budget=budget,
        item_code="cash_treasury",
        new_amount=Decimal("300000.00"),
        actor=admin,
    )
    submit_budget(budget=budget, actor=admin)
    approve_budget(budget=budget, actor=admin)
    client = APIClient()
    client.force_authenticate(user=admin)
    d_resp = client.post(
        "/api/distributions/approve/",
        {"budget_id": budget.pk, "idempotency_key": "rev-pay-dist-1"},
        format="json",
    )
    assert d_resp.status_code in (200, 201)
    budget.refresh_from_db()
    dist = budget.company_result.distribution
    ent = dist.lines.filter(entitlements__isnull=False).first().entitlements.first()
    payment = record_payment(
        entitlement=ent,
        amount=Decimal("5000.00"),
        paid_on=date(2027, 2, 1),
        created_by=admin,
        decision_ref="pay-1",
    )

    sub.is_active = False
    sub.save(update_fields=["is_active"])

    list_resp = client.get("/api/entitlements/")
    assert list_resp.status_code == 200
    row = next(r for r in list_resp.data if r["id"] == ent.pk)
    assert row["subsidiary_is_active"] is False

    with pytest.raises(DistributionValidationError, match="مؤرشفة"):
        reverse_payment(
            payment=payment,
            paid_on=date(2027, 2, 2),
            reason="عكس أثناء الأرشفة",
            created_by=admin,
        )

    rev_resp = client.post(
        f"/api/payments/{payment.pk}/reverse/",
        {"reason": "عكس أثناء الأرشفة"},
        format="json",
    )
    assert rev_resp.status_code == 400
    assert "مؤرشفة" in str(rev_resp.data)

    # Unarchive restores permission
    unarchive_company(company=sub, reason="إلغاء الأرشفة لاختبار العكس", actor=admin)
    list_resp2 = client.get("/api/entitlements/")
    assert list_resp2.status_code == 200
    row2 = next(r for r in list_resp2.data if r["id"] == ent.pk)
    assert row2["subsidiary_is_active"] is True

    rev = reverse_payment(
        payment=payment,
        paid_on=date(2027, 2, 2),
        reason="عكس بعد إلغاء الأرشفة",
        created_by=admin,
    )
    assert rev.amount == Decimal("-5000.00")


@pytest.mark.django_db
def test_draft_asset_blocks_archive_and_approve_asset_blocked_while_archived() -> None:
    from apps.assets.exceptions import AssetValidationError

    admin, _fy, sub, _other, _part1 = _bootstrap_archive_fixture()
    asset = create_asset(
        subsidiary=sub,
        category="العتاد والتجهيزات",
        name="حاسوب مسودة",
        original_value=Decimal("120000.00"),
        acquired_on=date(2026, 2, 1),
        useful_life_years=4,
        entered_by=admin,
    )

    client = APIClient()
    client.force_authenticate(user=admin)
    arch_resp = client.post(
        f"/api/companies/{sub.pk}/archive/",
        {"reason": "إغلاق مع أصل مسودة", "acknowledge_assets": True},
        format="json",
    )
    assert arch_resp.status_code == 400
    assert any(b["kind"] == "draft_asset" for b in arch_resp.data["blockers"])

    # Simulate pre-existing draft asset on an archived company
    sub.is_active = False
    sub.save(update_fields=["is_active"])

    list_resp = client.get("/api/assets/")
    assert list_resp.status_code == 200
    row = next(r for r in list_resp.data if r["id"] == asset.pk)
    assert row["subsidiary_is_active"] is False

    with pytest.raises(AssetValidationError, match="مؤرشفة"):
        approve_asset(asset=asset, approved_by=admin)

    app_resp = client.post(f"/api/assets/{asset.pk}/approve/", {}, format="json")
    assert app_resp.status_code == 400
    assert "مؤرشفة" in str(app_resp.data)

    # Unarchive restores permission
    unarchive_company(company=sub, reason="إلغاء الأرشفة لاعتماد الأصل", actor=admin)
    approved = approve_asset(asset=asset, approved_by=admin)
    assert approved.approved_by_id == admin.pk


@pytest.mark.django_db
def test_approve_loan_blocked_while_archived_repayment_allowed_and_zakat_warning_omits_unarchived() -> None:
    from django.utils import timezone as dj_tz
    from apps.loans.exceptions import LoanValidationError

    admin, fy, sub, other, _part1 = _bootstrap_archive_fixture()
    set_rule(key="nisab", value="100000.00", effective_from=date(2026, 1, 1))
    set_rule(key="zakat_rate", value="0.025", effective_from=date(2026, 1, 1))

    # Active loan created before archiving
    active_loan = create_intercompany_loan(
        lender=other,
        borrower=sub,
        amount=Decimal("20000.00"),
        loan_date=date(2026, 2, 1),
        reason="سلفة قائمة",
        decision_ref="loan-act",
        entered_by=admin,
    )
    approve_loan(loan=active_loan, approved_by=admin)

    # Draft loan created before archiving
    draft_loan = create_intercompany_loan(
        lender=sub,
        borrower=other,
        amount=Decimal("10000.00"),
        loan_date=date(2026, 2, 15),
        reason="سلفة مسودة",
        decision_ref="loan-draft",
        entered_by=admin,
    )

    # Archive `sub` inside FY 2026
    sub.is_active = False
    sub.archived_at = dj_tz.make_aware(dj_tz.datetime(2026, 6, 15, 12, 0))
    sub.save(update_fields=["is_active", "archived_at"])

    client = APIClient()
    client.force_authenticate(user=admin)

    # 1. /api/loans/ exposes lender_is_active / borrower_is_active
    loans_resp = client.get("/api/loans/")
    assert loans_resp.status_code == 200
    draft_row = next(r for r in loans_resp.data if r["id"] == draft_loan.pk)
    assert draft_row["lender_is_active"] is False
    assert draft_row["borrower_is_active"] is True

    # 2. approve_loan blocked while archived (service + API)
    with pytest.raises(LoanValidationError, match="مؤرشفة"):
        approve_loan(loan=draft_loan, approved_by=admin)

    app_resp = client.post(f"/api/loans/{draft_loan.pk}/approve/", {}, format="json")
    assert app_resp.status_code == 400
    assert "مؤرشفة" in str(app_resp.data)

    # 3. Loan repayment remains allowed while archived
    rep = record_loan_repayment(
        loan=active_loan,
        repaid_on=date(2026, 7, 1),
        amount=Decimal("5000.00"),
        actor=admin,
    )
    assert rep.amount == Decimal("5000.00")

    # 4. Zakat warning includes archived sub, then omits it after unarchive
    z_resp1 = client.post("/api/zakat/", {"fiscal_year_id": fy.pk}, format="json")
    assert z_resp1.status_code == 200
    assert sub.name in z_resp1.data.get("warning", "")

    unarchive_company(company=sub, reason="إلغاء الأرشفة لاعتماد السلفة", actor=admin)
    z_resp2 = client.post("/api/zakat/", {"fiscal_year_id": fy.pk}, format="json")
    assert z_resp2.status_code == 200
    assert sub.name not in z_resp2.data.get("warning", "")

    # 5. Unarchive restores approve_loan
    approved_loan = approve_loan(loan=draft_loan, approved_by=admin)
    assert approved_loan.status == "active"


@pytest.mark.django_db
def test_archived_company_blocks_zakat_advance_split_effort_budget_ops_and_distribution_approve() -> None:
    from apps.budgets.exceptions import BudgetValidationError
    from apps.companies.exceptions import CompanySplitValidationError, EffortRatioValidationError
    from apps.distributions.exceptions import DistributionValidationError
    from apps.distributions.services import prepare_distribution, review_distribution
    from apps.zakat.exceptions import ZakatValidationError
    from apps.zakat.services import record_zakat_advance

    admin, fy, sub, _other, part1 = _bootstrap_archive_fixture()
    set_rule(key="withdraw_deadline", value={"month": 8, "day": 1}, effective_from=date(2026, 1, 1))
    add_capital(
        participation=part1,
        amount=Decimal("100000.00"),
        effective_on=date(2026, 1, 1),
        allocations=[(sub, Decimal("100000.00"))],
        decision_ref="cap-blk-1",
        performed_by=admin,
    )

    # Prepare budgets at different lifecycle stages before archiving
    b_draft = create_budget(subsidiary=sub, fiscal_year=fy, actor=admin)
    b_sub = create_budget(subsidiary=sub, fiscal_year=fy, kind="correction", supersedes=None, correction_reason="اختبار", actor=admin) if False else None
    # Create a submitted budget and an approved budget on separate fiscal years to avoid version collision
    fy2 = FiscalYear.objects.create(
        label="2027",
        start_date=date(2027, 1, 1),
        end_date=date(2027, 12, 31),
        days_count=365,
    )
    b_sub = create_budget(subsidiary=sub, fiscal_year=fy2, actor=admin)
    update_manual_budget_line(
        budget=b_sub,
        item_code="cash_treasury",
        new_amount=Decimal("200000.00"),
        actor=admin,
    )
    submit_budget(budget=b_sub, actor=admin)

    fy3 = FiscalYear.objects.create(
        label="2028",
        start_date=date(2028, 1, 1),
        end_date=date(2028, 12, 31),
        days_count=366,
    )
    b_app = create_budget(subsidiary=sub, fiscal_year=fy3, actor=admin)
    update_manual_budget_line(
        budget=b_app,
        item_code="cash_treasury",
        new_amount=Decimal("250000.00"),
        actor=admin,
    )
    submit_budget(budget=b_app, actor=admin)
    approve_budget(budget=b_app, actor=admin)
    b_app.refresh_from_db()
    dist_reviewed = prepare_distribution(
        company_result=b_app.company_result,
        idempotency_key="prep-dist-1",
        actor=admin,
    )
    dist_reviewed = review_distribution(distribution=dist_reviewed, actor=admin)

    # Also create an already-approved distribution on fy4 to verify withdraw + record_payment stay allowed
    fy4 = FiscalYear.objects.create(
        label="2029",
        start_date=date(2029, 1, 1),
        end_date=date(2029, 12, 31),
        days_count=365,
    )
    b_done = create_budget(subsidiary=sub, fiscal_year=fy4, actor=admin)
    update_manual_budget_line(
        budget=b_done,
        item_code="cash_treasury",
        new_amount=Decimal("300000.00"),
        actor=admin,
    )
    submit_budget(budget=b_done, actor=admin)
    approve_budget(budget=b_done, actor=admin)
    b_done.refresh_from_db()
    dist_pre = prepare_distribution(
        company_result=b_done.company_result,
        idempotency_key="prep-dist-2",
        actor=admin,
    )
    dist_pre = review_distribution(distribution=dist_pre, actor=admin)
    dist_done = approve_distribution(distribution=dist_pre, actor=admin)
    ent = dist_done.lines.filter(entitlements__isnull=False).first().entitlements.first()

    # Archive `sub`
    sub.is_active = False
    sub.save(update_fields=["is_active"])

    # 1. record_zakat_advance blocked
    with pytest.raises(ZakatValidationError, match="مؤرشفة"):
        record_zakat_advance(
            fiscal_year=fy,
            payer_subsidiary=sub,
            amount=Decimal("1000.00"),
            paid_on=date(2026, 5, 1),
            actor=admin,
        )

    # 2. set_company_split blocked
    with pytest.raises(CompanySplitValidationError, match="مؤرشفة"):
        set_company_split(
            subsidiary=sub,
            effort_share=Decimal("0.40"),
            money_share=Decimal("0.60"),
            effective_from=date(2026, 5, 1),
            decision_ref="blk-split",
            actor=admin,
        )

    # 3. rebalance_effort_assignments blocked
    with pytest.raises(EffortRatioValidationError, match="مؤرشفة"):
        rebalance_effort_assignments(
            subsidiary=sub,
            assignments=[(part1, Decimal("1.00000000"))],
            effective_from=date(2026, 5, 1),
            decision_ref="blk-eff",
            actor=admin,
        )

    # 4. update_manual_budget_line blocked
    with pytest.raises(BudgetValidationError, match="مؤرشفة"):
        update_manual_budget_line(
            budget=b_draft,
            item_code="cash_treasury",
            new_amount=Decimal("150000.00"),
            actor=admin,
        )

    # 5. submit_budget blocked
    with pytest.raises(BudgetValidationError, match="مؤرشفة"):
        submit_budget(budget=b_draft, actor=admin)

    # 6. approve_budget blocked
    with pytest.raises(BudgetValidationError, match="مؤرشفة"):
        approve_budget(budget=b_sub, actor=admin)

    # 7. approve_distribution blocked
    with pytest.raises(DistributionValidationError, match="مؤرشفة"):
        approve_distribution(distribution=dist_reviewed, actor=admin)

    # 8. Entitlement withdrawal choice & record_payment remain ALLOWED
    choice = record_entitlement_choice(
        entitlement=ent,
        withdraw_amount=Decimal("5000.00"),
        reinvest_amount=Decimal("0.00"),
        decided_by=admin,
        decision_ref="ok-wd-choice",
    )
    assert choice.withdraw_amount == Decimal("5000.00")
    pay = record_payment(
        entitlement=ent,
        amount=Decimal("5000.00"),
        paid_on=date(2030, 2, 1),
        created_by=admin,
        decision_ref="ok-pay",
    )
    assert pay.amount == Decimal("5000.00")

    # 9. /api/budgets/ exposes subsidiary_is_active=False
    client = APIClient()
    client.force_authenticate(user=admin)
    b_list = client.get("/api/budgets/")
    assert b_list.status_code == 200
    b_row = next(r for r in b_list.data if r["id"] == b_draft.pk)
    assert b_row["subsidiary_is_active"] is False

    # 10. Unarchive restores permissions
    unarchive_company(company=sub, reason="إلغاء الأرشفة لاختبار الاستعادة", actor=admin)
    update_manual_budget_line(
        budget=b_draft,
        item_code="cash_treasury",
        new_amount=Decimal("150000.00"),
        actor=admin,
    )
    submit_budget(budget=b_draft, actor=admin)
    approve_budget(budget=b_sub, actor=admin)
    approve_distribution(distribution=dist_reviewed, actor=admin)
    record_zakat_advance(
        fiscal_year=fy,
        payer_subsidiary=sub,
        amount=Decimal("1000.00"),
        paid_on=date(2026, 5, 1),
        actor=admin,
    )
    set_company_split(
        subsidiary=sub,
        effort_share=Decimal("0.40"),
        money_share=Decimal("0.60"),
        effective_from=date(2026, 5, 1),
        decision_ref="ok-split",
        actor=admin,
    )
    rebalance_effort_assignments(
        subsidiary=sub,
        assignments=[(part1, Decimal("1.00000000"))],
        effective_from=date(2026, 5, 1),
        decision_ref="ok-eff",
        actor=admin,
    )
