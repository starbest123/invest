"""Phase 11 tests: app_user, DRF permissions, endpoints, and check_approver_separation."""

from datetime import date
from decimal import Decimal
from io import StringIO

import pytest
from django.core.management import call_command
from django.db import IntegrityError, transaction
from rest_framework.test import APIClient

from apps.budgets.services import create_budget, submit_budget, update_manual_budget_line
from apps.capital.services import opening_balance
from apps.companies.models import Company, Participation
from apps.companies.services import (
    create_company,
    create_participation,
    create_person,
    rebalance_effort_assignments,
    set_company_split,
)
from apps.core.exceptions import SingleAdminConstraintError
from apps.core.models import AppUser
from apps.core.services import create_app_user, create_fiscal_year, set_rule


@pytest.fixture()
def auth_setup() -> dict[str, object]:
    """Set up single admin user, two effort partner users (Sub A & Sub B), and sample data."""
    p_admin = create_person(full_name="Admin Person")
    p_eff_a = create_person(full_name="Effort Partner A")
    p_eff_b = create_person(full_name="Effort Partner B")

    admin_app_user = create_app_user(
        username="kds_admin",
        password="password123",
        role=AppUser.Role.ADMIN,
        person=p_admin,
    )
    partner_a_app_user = create_app_user(
        username="partner_a",
        password="password123",
        role=AppUser.Role.EFFORT_PARTNER,
        person=p_eff_a,
    )
    partner_b_app_user = create_app_user(
        username="partner_b",
        password="password123",
        role=AppUser.Role.EFFORT_PARTNER,
        person=p_eff_b,
    )

    parent = create_company(
        name="GROUP KDS Parent",
        founded_on=date(2025, 1, 1),
        company_type=Company.CompanyType.PARENT,
        actor=admin_app_user.user,
    )
    sub_a = create_company(
        name="Subsidiary A",
        founded_on=date(2025, 1, 1),
        company_type=Company.CompanyType.SUBSIDIARY,
        actor=admin_app_user.user,
    )
    sub_b = create_company(
        name="Subsidiary B",
        founded_on=date(2025, 1, 1),
        company_type=Company.CompanyType.SUBSIDIARY,
        actor=admin_app_user.user,
    )

    part_a = create_participation(
        person=p_eff_a,
        kind=Participation.Kind.EFFORT_AND_MONEY,
        started_on=date(2026, 1, 1),
        actor=admin_app_user.user,
    )
    part_b = create_participation(
        person=p_eff_b,
        kind=Participation.Kind.EFFORT_ONLY,
        started_on=date(2026, 1, 1),
        actor=admin_app_user.user,
    )

    rebalance_effort_assignments(
        subsidiary=sub_a,
        effective_from=date(2026, 1, 1),
        assignments=[(part_a, Decimal("1.00"))],
        decision_ref="DEC-EFF-A",
        actor=admin_app_user.user,
    )
    rebalance_effort_assignments(
        subsidiary=sub_b,
        effective_from=date(2026, 1, 1),
        assignments=[(part_b, Decimal("1.00"))],
        decision_ref="DEC-EFF-B",
        actor=admin_app_user.user,
    )
    set_company_split(
        subsidiary=sub_a,
        effort_share=Decimal("0.50"),
        money_share=Decimal("0.50"),
        effective_from=date(2026, 1, 1),
        decision_ref="DEC-S-A",
        actor=admin_app_user.user,
    )
    set_company_split(
        subsidiary=sub_b,
        effort_share=Decimal("0.50"),
        money_share=Decimal("0.50"),
        effective_from=date(2026, 1, 1),
        decision_ref="DEC-S-B",
        actor=admin_app_user.user,
    )

    opening_balance(
        effective_on=date(2026, 1, 1),
        capital_lines=[(part_a, Decimal("500000.00"))],
        allocation_lines=[(sub_a, Decimal("300000.00")), (sub_b, Decimal("200000.00"))],
        decision_ref="DEC-OPEN",
        performed_by=admin_app_user.user,
    )

    for k in ("grant_rate_staff", "grant_rate_charity", "grant_rate_sadaqa"):
        set_rule(
            key=k,
            value="0.00",
            effective_from=date(2025, 1, 1),
            created_by=admin_app_user.user,
        )

    fy_2026 = create_fiscal_year(year=2026, created_by=admin_app_user.user)

    return {
        "admin": admin_app_user.user,
        "partner_a": partner_a_app_user.user,
        "partner_b": partner_b_app_user.user,
        "parent": parent,
        "sub_a": sub_a,
        "sub_b": sub_b,
        "part_a": part_a,
        "part_b": part_b,
        "fy_2026": fy_2026,
    }


@pytest.mark.django_db
class TestAppUserAndPermissionsMatrix:
    """Test single admin constraint, UI.md §5 permission matrix, and check_approver_separation."""

    def test_single_admin_user_constraint_enforced(
        self,
        auth_setup: dict[str, object],
    ) -> None:
        """Only one AppUser with role='admin' can exist (service check + partial unique index)."""
        _ = auth_setup
        with pytest.raises(SingleAdminConstraintError):
            create_app_user(
                username="second_admin",
                password="password123",
                role=AppUser.Role.ADMIN,
            )

        # Direct DB constraint check
        from django.contrib.auth import get_user_model

        User = get_user_model()
        raw_u = User.objects.create_user(username="raw_second_admin")
        with pytest.raises(IntegrityError), transaction.atomic():
            AppUser.objects.create(user=raw_u, role=AppUser.Role.ADMIN)

    def test_sensitive_admin_only_endpoints_by_role(
        self,
        auth_setup: dict[str, object],
    ) -> None:
        """Test admin-only endpoints across unauthenticated, effort_partner, and admin roles."""
        admin = auth_setup["admin"]
        partner_a = auth_setup["partner_a"]
        sub_a: Company = auth_setup["sub_a"]  # type: ignore[assignment]
        part_a: Participation = auth_setup["part_a"]  # type: ignore[assignment]
        fy_2026 = auth_setup["fy_2026"]

        budget = create_budget(
            subsidiary=sub_a,
            fiscal_year=fy_2026,  # type: ignore[arg-type]
            actor=partner_a,
        )
        update_manual_budget_line(
            budget=budget,
            item_code="bank_current",
            new_amount=Decimal("400000.00"),
            actor=partner_a,
        )
        submit_budget(budget=budget, actor=partner_a)

        unauth_client = APIClient()
        partner_client = APIClient()
        partner_client.force_authenticate(user=partner_a)  # type: ignore[arg-type]
        admin_client = APIClient()
        admin_client.force_authenticate(user=admin)  # type: ignore[arg-type]

        # 1. Settings endpoint (/api/settings/)
        setting_payload = {
            "key": "nisab",
            "value": "600000.00",
            "effective_from": "2026-01-01",
        }
        assert unauth_client.post("/api/settings/", setting_payload, format="json").status_code in (
            401,
            403,
        )
        assert (
            partner_client.post("/api/settings/", setting_payload, format="json").status_code == 403
        )
        assert (
            admin_client.post("/api/settings/", setting_payload, format="json").status_code == 201
        )

        # 2. Capital addition endpoint (/api/capital/add/)
        cap_payload = {
            "participation_id": part_a.pk,
            "amount": "50000.00",
            "effective_on": "2026-02-01",
            "allocations": [{"subsidiary_id": sub_a.pk, "amount": "50000.00"}],
            "decision_ref": "DEC-API-ADD",
        }
        assert unauth_client.post("/api/capital/add/", cap_payload, format="json").status_code in (
            401,
            403,
        )
        assert (
            partner_client.post("/api/capital/add/", cap_payload, format="json").status_code == 403
        )
        assert admin_client.post("/api/capital/add/", cap_payload, format="json").status_code == 201

        # 3. Budget approval endpoint (/api/budgets/<id>/approve/)
        approve_url = f"/api/budgets/{budget.pk}/approve/"
        assert unauth_client.post(approve_url, {}, format="json").status_code in (401, 403)
        assert partner_client.post(approve_url, {}, format="json").status_code == 403
        assert admin_client.post(approve_url, {}, format="json").status_code == 200

        # 4. Distribution approval endpoint (/api/distributions/approve/)
        dist_payload = {
            "budget_id": budget.pk,
            "idempotency_key": "API-DIST-1",
        }
        assert unauth_client.post(
            "/api/distributions/approve/", dist_payload, format="json"
        ).status_code in (401, 403)
        assert (
            partner_client.post(
                "/api/distributions/approve/", dist_payload, format="json"
            ).status_code
            == 403
        )
        dist_resp = admin_client.post("/api/distributions/approve/", dist_payload, format="json")
        assert dist_resp.status_code == 200
        ent_id = dist_resp.data["entitlement_ids"][0]

        # 5. Payments endpoint (/api/payments/)
        pay_payload = {
            "entitlement_id": ent_id,
            "amount": "10000.00",
            "paid_on": "2027-02-01",
            "method": "bank",
        }
        assert unauth_client.post("/api/payments/", pay_payload, format="json").status_code in (
            401,
            403,
        )
        assert partner_client.post("/api/payments/", pay_payload, format="json").status_code == 403
        assert admin_client.post("/api/payments/", pay_payload, format="json").status_code == 201

        # 6. Zakat approval endpoint (/api/zakat/approve/)
        zakat_payload = {"fiscal_year_id": fy_2026.pk}  # type: ignore[attr-defined]
        assert unauth_client.post(
            "/api/zakat/approve/", zakat_payload, format="json"
        ).status_code in (401, 403)
        assert (
            partner_client.post("/api/zakat/approve/", zakat_payload, format="json").status_code
            == 403
        )

        # 7. Imports endpoint (/api/imports/)
        assert unauth_client.post("/api/imports/", {}, format="json").status_code in (401, 403)
        assert partner_client.post("/api/imports/", {}, format="json").status_code == 403

    def test_effort_partner_scoped_entry_for_budget_assets_and_lender_loans(
        self,
        auth_setup: dict[str, object],
    ) -> None:
        """Effort partner A can enter budget/assets/loans for Sub A, but not for Sub B."""
        partner_a = auth_setup["partner_a"]
        sub_a: Company = auth_setup["sub_a"]  # type: ignore[assignment]
        sub_b: Company = auth_setup["sub_b"]  # type: ignore[assignment]
        fy_2026 = auth_setup["fy_2026"]

        client_a = APIClient()
        client_a.force_authenticate(user=partner_a)  # type: ignore[arg-type]

        # General read is allowed for effort partner initially
        assert client_a.get("/api/companies/").status_code == 200

        # Partner A can create budget for Sub A, but is forbidden (403) for Sub B
        assert (
            client_a.post(
                "/api/budgets/",
                {"subsidiary_id": sub_a.pk, "fiscal_year_id": fy_2026.pk},  # type: ignore[attr-defined]
                format="json",
            ).status_code
            == 201
        )
        assert (
            client_a.post(
                "/api/budgets/",
                {"subsidiary_id": sub_b.pk, "fiscal_year_id": fy_2026.pk},  # type: ignore[attr-defined]
                format="json",
            ).status_code
            == 403
        )

        # Partner A can enter asset for Sub A, but is forbidden (403) for Sub B
        asset_a = {
            "subsidiary_id": sub_a.pk,
            "category": "معدات النقل",
            "name": "سيارة خدمة",
            "original_value": "500000.00",
            "acquired_on": "2026-03-01",
            "useful_life_years": 5,
        }
        assert client_a.post("/api/assets/", asset_a, format="json").status_code == 201
        asset_b = {**asset_a, "subsidiary_id": sub_b.pk}
        assert client_a.post("/api/assets/", asset_b, format="json").status_code == 403

        # Partner A can enter loan where Sub A is lender, but is forbidden where Sub B is lender
        loan_from_a = {
            "lender_id": sub_a.pk,
            "borrower_id": sub_b.pk,
            "loan_date": "2026-04-01",
            "amount": "25000.00",
            "reason": "سلفة تشغيلية",
        }
        assert client_a.post("/api/loans/", loan_from_a, format="json").status_code == 201

        loan_from_b = {
            "lender_id": sub_b.pk,
            "borrower_id": sub_a.pk,
            "loan_date": "2026-04-01",
            "amount": "25000.00",
            "reason": "سلفة عكسية",
        }
        assert client_a.post("/api/loans/", loan_from_b, format="json").status_code == 403

        # Management command check_approver_separation passes
        out = StringIO()
        call_command("check_approver_separation", stdout=out)
        assert "OK" in out.getvalue()

    def test_users_view_enforces_password_strength(
        self, auth_setup: dict[str, object]
    ) -> None:
        """POST /api/users/ must reject weak passwords via Django password validators."""
        from django.contrib.auth import get_user_model

        admin = auth_setup["admin"]
        person = create_person(full_name="شريك جهد جديد")
        client = APIClient()
        client.force_authenticate(user=admin)  # type: ignore[arg-type]

        for weak_pw in ("123", "12345678", "password123"):
            res = client.post(
                "/api/users/",
                {
                    "username": "new_effort_partner",
                    "password": weak_pw,
                    "person_id": person.pk,
                },
                format="json",
            )
            assert res.status_code == 400
            assert not get_user_model().objects.filter(username="new_effort_partner").exists()

        ok = client.post(
            "/api/users/",
            {
                "username": "new_effort_partner",
                "password": "KdsPartner#2026!",
                "person_id": person.pk,
            },
            format="json",
        )
        assert ok.status_code == 201
        assert get_user_model().objects.filter(username="new_effort_partner").exists()
