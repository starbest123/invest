"""Tests for remaining UX/UI audit endpoints: return-to-draft, user management, paginated audit logs, and list filters."""

from datetime import date
from decimal import Decimal

import pytest
from rest_framework.test import APIClient

from apps.budgets.models import Budget
from apps.budgets.services import create_budget, submit_budget
from apps.companies.models import Company
from apps.companies.services import create_company, create_person
from apps.core.models import AppUser, AuditLog
from apps.core.services import create_app_user, create_fiscal_year
from apps.loans.services import create_intercompany_loan


@pytest.mark.django_db
def test_budget_return_to_draft_flow_and_permissions() -> None:
    p_admin = create_person(full_name="المدير")
    p_partner = create_person(full_name="شريك جهد")
    admin_au = create_app_user(
        username="admin_rtd",
        password="StrongPassword!123",
        role=AppUser.Role.ADMIN,
        person=p_admin,
    )
    partner_au = create_app_user(
        username="partner_rtd",
        password="StrongPassword!123",
        role=AppUser.Role.EFFORT_PARTNER,
        person=p_partner,
    )
    create_company(
        name="الشركة الأم",
        founded_on=date(2025, 1, 1),
        company_type=Company.CompanyType.PARENT,
        actor=admin_au.user,
    )
    sub = create_company(
        name="فرعية أ",
        founded_on=date(2025, 1, 1),
        company_type=Company.CompanyType.SUBSIDIARY,
        actor=admin_au.user,
    )
    fy = create_fiscal_year(year=2026, created_by=admin_au.user)
    budget = create_budget(subsidiary=sub, fiscal_year=fy, actor=admin_au.user)
    submit_budget(budget=budget, actor=admin_au.user)
    assert budget.status == Budget.Status.SUBMITTED

    partner_client = APIClient()
    partner_client.force_authenticate(user=partner_au.user)
    res_forbidden = partner_client.post(
        f"/api/budgets/{budget.pk}/return-to-draft/",
        {"reason": "مراجعة"},
        format="json",
    )
    assert res_forbidden.status_code == 403

    admin_client = APIClient()
    admin_client.force_authenticate(user=admin_au.user)
    res_no_reason = admin_client.post(
        f"/api/budgets/{budget.pk}/return-to-draft/",
        {"reason": "   "},
        format="json",
    )
    assert res_no_reason.status_code == 400

    res_ok = admin_client.post(
        f"/api/budgets/{budget.pk}/return-to-draft/",
        {"reason": "تصحيح بند الخزينة قبل الاعتماد"},
        format="json",
    )
    assert res_ok.status_code == 200
    assert res_ok.json()["status"] == Budget.Status.DRAFT
    budget.refresh_from_db()
    assert budget.status == Budget.Status.DRAFT
    assert AuditLog.objects.filter(
        action="return_budget_to_draft",
        object_id=budget.pk,
        reason="تصحيح بند الخزينة قبل الاعتماد",
    ).exists()

    # Calling return-to-draft again on a draft budget is rejected
    res_again = admin_client.post(
        f"/api/budgets/{budget.pk}/return-to-draft/",
        {"reason": "محاولة ثانية"},
        format="json",
    )
    assert res_again.status_code == 400


@pytest.mark.django_db
def test_admin_user_deactivate_and_password_reset() -> None:
    p_admin = create_person(full_name="المدير")
    p_partner = create_person(full_name="شريك")
    admin_au = create_app_user(
        username="admin_usr",
        password="StrongPassword!123",
        role=AppUser.Role.ADMIN,
        person=p_admin,
    )
    partner_au = create_app_user(
        username="partner_usr",
        password="StrongPassword!123",
        role=AppUser.Role.EFFORT_PARTNER,
        person=p_partner,
    )

    client = APIClient()
    client.force_authenticate(user=admin_au.user)

    # Admin cannot deactivate themselves
    res_self = client.patch(
        f"/api/users/{admin_au.pk}/",
        {"is_active": False, "reason": "محاولة"},
        format="json",
    )
    assert res_self.status_code == 400

    # Missing reason rejected
    res_no_reason = client.patch(
        f"/api/users/{partner_au.pk}/",
        {"is_active": False},
        format="json",
    )
    assert res_no_reason.status_code == 400

    # Deactivate partner + reset password succeeds with audit log
    res_deact = client.patch(
        f"/api/users/{partner_au.pk}/",
        {"is_active": False, "reason": "انتهاء التكليف"},
        format="json",
    )
    assert res_deact.status_code == 200
    assert res_deact.json()["is_active"] is False
    partner_au.user.refresh_from_db()
    assert partner_au.user.is_active is False

    res_pwd = client.patch(
        f"/api/users/{partner_au.pk}/",
        {"is_active": True, "new_password": "NewStrongPassword!999", "reason": "إعادة تفعيل"},
        format="json",
    )
    assert res_pwd.status_code == 200
    partner_au.user.refresh_from_db()
    assert partner_au.user.is_active is True
    assert partner_au.user.check_password("NewStrongPassword!999")
    assert AuditLog.objects.filter(action="update_app_user", object_id=partner_au.pk).count() == 2


@pytest.mark.django_db
def test_audit_logs_pagination_and_list_filters() -> None:
    p_admin = create_person(full_name="المدير")
    admin_au = create_app_user(
        username="admin_flt",
        password="StrongPassword!123",
        role=AppUser.Role.ADMIN,
        person=p_admin,
    )
    create_company(
        name="الأم",
        founded_on=date(2025, 1, 1),
        company_type=Company.CompanyType.PARENT,
        actor=admin_au.user,
    )
    sub_a = create_company(
        name="شركة أ",
        founded_on=date(2025, 1, 1),
        company_type=Company.CompanyType.SUBSIDIARY,
        actor=admin_au.user,
    )
    sub_b = create_company(
        name="شركة ب",
        founded_on=date(2025, 1, 1),
        company_type=Company.CompanyType.SUBSIDIARY,
        actor=admin_au.user,
    )
    fy26 = create_fiscal_year(year=2026, created_by=admin_au.user)
    fy27 = create_fiscal_year(year=2027, created_by=admin_au.user)
    create_budget(subsidiary=sub_a, fiscal_year=fy26, actor=admin_au.user)
    create_budget(subsidiary=sub_b, fiscal_year=fy27, actor=admin_au.user)
    create_intercompany_loan(
        lender=sub_a,
        borrower=sub_b,
        amount=Decimal("50000.00"),
        loan_date=date(2026, 4, 1),
        reason="سلفة تشغيلية",
        entered_by=admin_au.user,
    )

    client = APIClient()
    client.force_authenticate(user=admin_au.user)

    # Budgets filtering
    res_b = client.get(f"/api/budgets/?fiscal_year=2026&company_id={sub_a.pk}")
    assert res_b.status_code == 200
    assert len(res_b.json()) == 1
    assert res_b.json()[0]["subsidiary_id"] == sub_a.pk

    # Loans filtering
    res_l_26 = client.get(f"/api/loans/?fiscal_year=2026&company_id={sub_a.pk}")
    assert res_l_26.status_code == 200
    assert len(res_l_26.json()) == 1
    res_l_27 = client.get("/api/loans/?fiscal_year=2027")
    assert res_l_27.status_code == 200
    assert len(res_l_27.json()) == 0

    # Paginated audit logs vs legacy list
    res_legacy = client.get("/api/audit-logs/")
    assert res_legacy.status_code == 200
    assert isinstance(res_legacy.json(), list)

    res_paged = client.get("/api/audit-logs/?paginated=1&page=1&page_size=2")
    assert res_paged.status_code == 200
    payload = res_paged.json()
    assert payload["count"] >= 3
    assert payload["page"] == 1
    assert payload["page_size"] == 2
    assert len(payload["results"]) == 2
    assert "object_types" in payload
