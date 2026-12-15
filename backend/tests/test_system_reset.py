"""Tests for system data reset (operational & factory modes) and backup export."""

from datetime import date
from decimal import Decimal

import pytest
from django.test import override_settings
from rest_framework.test import APIClient

from apps.budgets.models import BudgetItem
from apps.capital.models import AllocationMovement, CapitalMovement, CapitalOperation
from apps.capital.services import opening_balance
from apps.companies.models import Company, CompanySplit, EffortAssignment, Participation, Person
from apps.companies.services import (
    create_company,
    create_participation,
    create_person,
    rebalance_effort_assignments,
    set_company_split,
)
from apps.core.models import AppUser, AuditLog, FiscalYear, RuleSet
from apps.core.reset_service import RESET_CONFIRMATION_TEXT
from apps.core.services import create_app_user, create_fiscal_year, set_rule


@pytest.fixture()
def reset_setup() -> dict[str, object]:
    """Create admin, effort partner, parent + subsidiary companies, and operational capital."""
    p_admin = create_person(full_name="مدير النظام")
    p_partner = create_person(full_name="شريك جهد")

    admin_app_user = create_app_user(
        username="kds_admin",
        password="password123",
        role=AppUser.Role.ADMIN,
        person=p_admin,
    )
    partner_app_user = create_app_user(
        username="partner_a",
        password="password123",
        role=AppUser.Role.EFFORT_PARTNER,
        person=p_partner,
    )

    parent = create_company(
        name="الشركة الأم KDS",
        founded_on=date(2025, 1, 1),
        company_type=Company.CompanyType.PARENT,
        actor=admin_app_user.user,
    )
    sub = create_company(
        name="الفرعية الأولى",
        founded_on=date(2025, 1, 1),
        company_type=Company.CompanyType.SUBSIDIARY,
        actor=admin_app_user.user,
    )
    set_company_split(
        subsidiary=sub,
        effort_share=Decimal("0.40"),
        money_share=Decimal("0.60"),
        effective_from=date(2026, 1, 1),
        decision_ref="DEC-1",
        actor=admin_app_user.user,
    )
    part = create_participation(
        person=p_partner,
        kind=Participation.Kind.EFFORT_AND_MONEY,
        started_on=date(2026, 1, 1),
        actor=admin_app_user.user,
    )
    rebalance_effort_assignments(
        subsidiary=sub,
        assignments=[(part, Decimal("1.00"))],
        effective_from=date(2026, 1, 1),
        decision_ref="DEC-2",
        actor=admin_app_user.user,
    )
    fy = create_fiscal_year(year=2026, label="2026", created_by=admin_app_user.user)
    set_rule(
        key="nisab",
        value="1500000",
        effective_from=date(2026, 1, 1),
        created_by=admin_app_user.user,
    )
    opening_balance(
        effective_on=date(2026, 1, 1),
        capital_lines=[(part, Decimal("500000.00"))],
        allocation_lines=[(sub, Decimal("500000.00"))],
        decision_ref="OPEN-2026",
        performed_by=admin_app_user.user,
    )

    return {
        "admin": admin_app_user.user,
        "partner": partner_app_user.user,
        "parent": parent,
        "sub": sub,
        "fy": fy,
    }


@pytest.mark.django_db
class TestSystemReset:
    """Verify permissions, guards, operational reset, factory reset, and backup export."""

    def test_non_admin_forbidden(self, reset_setup: dict[str, object]) -> None:
        client = APIClient()
        client.force_authenticate(user=reset_setup["partner"])  # type: ignore[arg-type]

        assert client.get("/api/admin/reset/preview/?mode=operational").status_code == 403
        assert client.get("/api/admin/reset/backup/").status_code == 403
        assert (
            client.post(
                "/api/admin/reset/",
                {
                    "mode": "operational",
                    "password": "password123",
                    "confirmation_text": RESET_CONFIRMATION_TEXT,
                    "reason": "test",
                },
                format="json",
            ).status_code
            == 403
        )

    def test_validation_guards_block_invalid_reset(self, reset_setup: dict[str, object]) -> None:
        client = APIClient()
        client.force_authenticate(user=reset_setup["admin"])  # type: ignore[arg-type]

        # Wrong password
        res = client.post(
            "/api/admin/reset/",
            {
                "mode": "operational",
                "password": "wrong",
                "confirmation_text": RESET_CONFIRMATION_TEXT,
                "reason": "تنظيف",
            },
            format="json",
        )
        assert res.status_code == 400
        assert CapitalOperation.objects.count() == 1

        # Wrong confirmation text
        res = client.post(
            "/api/admin/reset/",
            {
                "mode": "operational",
                "password": "password123",
                "confirmation_text": "نص خاطئ",
                "reason": "تنظيف",
            },
            format="json",
        )
        assert res.status_code == 400
        assert CapitalOperation.objects.count() == 1

        # Empty reason
        res = client.post(
            "/api/admin/reset/",
            {
                "mode": "operational",
                "password": "password123",
                "confirmation_text": RESET_CONFIRMATION_TEXT,
                "reason": "   ",
            },
            format="json",
        )
        assert res.status_code == 400
        assert CapitalOperation.objects.count() == 1

    @override_settings(ALLOW_SYSTEM_RESET=False)
    def test_env_guard_blocks_when_disabled(self, reset_setup: dict[str, object]) -> None:
        client = APIClient()
        client.force_authenticate(user=reset_setup["admin"])  # type: ignore[arg-type]

        preview = client.get("/api/admin/reset/preview/?mode=operational")
        assert preview.status_code == 200
        assert preview.json()["allowed"] is False

        res = client.post(
            "/api/admin/reset/",
            {
                "mode": "operational",
                "password": "password123",
                "confirmation_text": RESET_CONFIRMATION_TEXT,
                "reason": "تنظيف",
            },
            format="json",
        )
        assert res.status_code == 400
        assert CapitalOperation.objects.count() == 1

    def test_backup_export_excludes_passwords(self, reset_setup: dict[str, object]) -> None:
        client = APIClient()
        client.force_authenticate(user=reset_setup["admin"])  # type: ignore[arg-type]

        res = client.get("/api/admin/reset/backup/")
        assert res.status_code == 200
        data = res.json()
        assert data["format_version"] == 1
        assert len(data["tables"]["companies_company"]) == 2
        assert len(data["tables"]["capital_capital_operation"]) == 1
        assert "password" not in str(data["tables"]["core_app_user"])

    def test_operational_reset_clears_transactions_preserves_structure(
        self, reset_setup: dict[str, object]
    ) -> None:
        client = APIClient()
        client.force_authenticate(user=reset_setup["admin"])  # type: ignore[arg-type]

        prior_log_ids = set(AuditLog.objects.values_list("id", flat=True))
        assert len(prior_log_ids) > 0

        preview = client.get("/api/admin/reset/preview/?mode=operational").json()
        assert "audit_logs" not in preview["will_delete"]
        assert preview["will_preserve"]["audit_logs"] == len(prior_log_ids)

        res = client.post(
            "/api/admin/reset/",
            {
                "mode": "operational",
                "password": "password123",
                "confirmation_text": RESET_CONFIRMATION_TEXT,
                "reason": "بدء دورة تشغيلية جديدة",
            },
            format="json",
        )
        assert res.status_code == 200
        assert CapitalOperation.objects.count() == 0
        assert CapitalMovement.objects.count() == 0
        assert AllocationMovement.objects.count() == 0

        # Structural & config data preserved
        assert Company.objects.filter(type=Company.CompanyType.PARENT).count() == 1
        assert Company.objects.filter(type=Company.CompanyType.SUBSIDIARY).count() == 1
        assert CompanySplit.objects.count() == 1
        assert Person.objects.count() == 2
        assert Participation.objects.count() == 1
        assert EffortAssignment.objects.count() == 1
        assert FiscalYear.objects.count() == 1
        assert RuleSet.objects.filter(key="nisab").count() == 1
        assert AppUser.objects.count() == 2
        assert BudgetItem.objects.count() > 0

        # Append-only audit log preserved intact + new system_reset entry appended
        after_log_ids = set(AuditLog.objects.values_list("id", flat=True))
        assert prior_log_ids.issubset(after_log_ids)
        assert len(after_log_ids) == len(prior_log_ids) + 1
        latest = AuditLog.objects.order_by("-id").first()
        assert latest is not None
        assert latest.action == "system_reset"
        assert latest.new_value["mode"] == "operational"

    def test_factory_reset_preserves_only_parent_admin_catalog_and_default_rules(
        self, reset_setup: dict[str, object]
    ) -> None:
        client = APIClient()
        client.force_authenticate(user=reset_setup["admin"])  # type: ignore[arg-type]

        prior_log_ids = set(AuditLog.objects.values_list("id", flat=True))
        assert len(prior_log_ids) > 0

        preview = client.get("/api/admin/reset/preview/?mode=factory").json()
        assert "audit_logs" not in preview["will_delete"]
        assert preview["will_preserve"]["audit_logs"] == len(prior_log_ids)

        res = client.post(
            "/api/admin/reset/",
            {
                "mode": "factory",
                "password": "password123",
                "confirmation_text": RESET_CONFIRMATION_TEXT,
                "reason": "إعادة تهيئة كاملة للنظام",
            },
            format="json",
        )
        assert res.status_code == 200
        assert CapitalOperation.objects.count() == 0
        assert Company.objects.filter(type=Company.CompanyType.PARENT).count() == 1
        assert Company.objects.filter(type=Company.CompanyType.SUBSIDIARY).count() == 0
        assert CompanySplit.objects.count() == 0
        assert Participation.objects.count() == 0
        assert EffortAssignment.objects.count() == 0
        assert FiscalYear.objects.count() == 0

        # Only admin user (and its linked person, if any) remains
        assert AppUser.objects.count() == 1
        assert AppUser.objects.filter(role=AppUser.Role.ADMIN).count() == 1
        assert Person.objects.count() == 1

        # Custom rule removed; default rules restored
        assert RuleSet.objects.filter(key="nisab").count() == 0
        assert RuleSet.objects.filter(key="zakat_rate").count() == 1
        assert BudgetItem.objects.count() > 0

        # Append-only audit log preserved intact + new system_reset entry appended
        after_log_ids = set(AuditLog.objects.values_list("id", flat=True))
        assert prior_log_ids.issubset(after_log_ids)
        assert len(after_log_ids) == len(prior_log_ids) + 1
        latest = AuditLog.objects.order_by("-id").first()
        assert latest is not None
        assert latest.action == "system_reset"
        assert latest.new_value["mode"] == "factory"

    def test_factory_reset_preserves_audit_log_with_partner_actor(
        self, reset_setup: dict[str, object]
    ) -> None:
        from apps.core.services import audit

        partner = reset_setup["partner"]
        partner_log = audit(
            actor=partner,
            action="partner_sample_action",
            obj=reset_setup["sub"],  # type: ignore[arg-type]
            reason="نشاط مسجل لشريك جهد قبل إعادة الضبط",
        )
        prior_count = AuditLog.objects.count()

        client = APIClient()
        client.force_authenticate(user=reset_setup["admin"])  # type: ignore[arg-type]
        res = client.post(
            "/api/admin/reset/",
            {
                "mode": "factory",
                "password": "password123",
                "confirmation_text": RESET_CONFIRMATION_TEXT,
                "reason": "إعادة ضبط مع الحفاظ على سجل التدقيق",
            },
            format="json",
        )
        assert res.status_code == 200
        assert AuditLog.objects.filter(pk=partner_log.pk).exists()
        assert AuditLog.objects.count() == prior_count + 1
        assert AppUser.objects.count() == 1
        partner.refresh_from_db()  # type: ignore[attr-defined]
        assert partner.is_active is False  # type: ignore[attr-defined]
