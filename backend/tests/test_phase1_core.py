"""Phase 1 tests: append-only models, rule_set, fiscal_year, audit_log, and triggers."""

from datetime import date
from decimal import Decimal

import pytest
from django.contrib.auth import get_user_model
from django.db import DatabaseError, connection

from apps.core.exceptions import AppendOnlyViolationError, RuleNotFoundError
from apps.core.models import AuditLog, FiscalYear, RuleSet
from apps.core.services import audit, create_fiscal_year, get_rule, set_rule

User = get_user_model()


@pytest.mark.django_db
class TestDefaultRulesAndGetRule:
    """Test default settings seeded from SETTINGS.md and get_rule resolution."""

    def test_default_rules_seeded(self) -> None:
        """Default rules from SETTINGS.md are present; nisab and grant rates are not."""
        zakat_rate = get_rule("zakat_rate", date(2026, 6, 1))
        assert Decimal(str(zakat_rate.value)) == Decimal("0.026")
        assert zakat_rate.version == 1

        fy_start = get_rule("fiscal_year_start", date(2026, 1, 1))
        assert fy_start.value == {"month": 1, "day": 1}

        threshold = get_rule("reconciliation_threshold", date(2026, 1, 1))
        assert Decimal(str(threshold.value)) == Decimal("0.5")

        deadline = get_rule("withdraw_deadline", date(2026, 1, 1))
        assert deadline.value == {"month": 8, "day": 1}

        grace = get_rule("withdraw_grace_days", date(2026, 1, 1))
        assert grace.value == 30

        categories = get_rule("asset_categories", date(2026, 1, 1))
        assert categories.value == [
            "تهيئة المحلات",
            "معدات النقل",
            "العتاد والتجهيزات",
            "التجهيزات الاجتماعية",
        ]

    def test_missing_nisab_raises_exception(self) -> None:
        """Missing nisab (or any unset rule) raises a clear RuleNotFoundError."""
        with pytest.raises(RuleNotFoundError) as exc_info:
            get_rule("nisab", date(2026, 12, 31))
        assert "nisab" in str(exc_info.value)

    def test_get_rule_returns_latest_effective_on_or_before_date(self) -> None:
        """get_rule returns the rule with latest effective_from <= on_date."""
        admin_user = User.objects.create_user(username="admin_test")
        r1 = set_rule(
            key="nisab",
            value="600000.00",
            effective_from=date(2026, 1, 1),
            created_by=admin_user,
        )
        r2 = set_rule(
            key="nisab",
            value="720000.00",
            effective_from=date(2027, 1, 1),
            created_by=admin_user,
        )
        assert r1.version == 1
        assert r2.version == 2

        # Query in 2026 -> returns version 1
        res_2026 = get_rule("nisab", date(2026, 12, 31))
        assert Decimal(str(res_2026.value)) == Decimal("600000.00")
        assert res_2026.version == 1

        # Query on exact boundary 2027-01-01 -> returns version 2
        res_2027 = get_rule("nisab", date(2027, 1, 1))
        assert Decimal(str(res_2027.value)) == Decimal("720000.00")
        assert res_2027.version == 2

        # Query before 2026-01-01 -> raises RuleNotFoundError
        with pytest.raises(RuleNotFoundError):
            get_rule("nisab", date(2025, 12, 31))


@pytest.mark.django_db
class TestFiscalYear:
    """Test FiscalYear creation and days_count calculation (365 / 366)."""

    def test_fiscal_year_days_count_normal_and_leap(self) -> None:
        """2026 has 365 days; 2028 (leap year) has 366 days."""
        fy_2026 = create_fiscal_year(year=2026)
        assert fy_2026.label == "2026"
        assert fy_2026.start_date == date(2026, 1, 1)
        assert fy_2026.end_date == date(2026, 12, 31)
        assert fy_2026.days_count == 365

        fy_2028 = create_fiscal_year(year=2028)
        assert fy_2028.label == "2028"
        assert fy_2028.start_date == date(2028, 1, 1)
        assert fy_2028.end_date == date(2028, 12, 31)
        assert fy_2028.days_count == 366

    def test_fiscal_year_respects_rule_set_start(self) -> None:
        """If fiscal_year_start rule changes, create_fiscal_year uses the active rule."""
        admin_user = User.objects.create_user(username="admin_fy")
        set_rule(
            key="fiscal_year_start",
            value={"month": 7, "day": 1},
            effective_from=date(2029, 1, 1),
            created_by=admin_user,
        )
        fy_2029 = create_fiscal_year(year=2029)
        assert fy_2029.start_date == date(2029, 7, 1)
        assert fy_2029.end_date == date(2030, 6, 30)
        assert fy_2029.days_count == 365


@pytest.mark.django_db
class TestAuditLogAndAppendOnlyEnforcement:
    """Test audit() helper and append-only protection at both ORM and raw SQL levels."""

    def test_audit_creates_entry(self) -> None:
        """audit() writes an AuditLog record with all required fields."""
        user = User.objects.create_user(username="auditor")
        fy = FiscalYear.objects.create(
            label="2026",
            start_date=date(2026, 1, 1),
            end_date=date(2026, 12, 31),
        )
        entry = audit(
            actor=user,
            action="create_fiscal_year",
            obj=fy,
            old=None,
            new={"label": "2026", "days_count": 365},
            reason="Initial fiscal year setup",
            decision_ref="DEC-2026-01",
            effective_on=date(2026, 1, 1),
        )
        assert entry.pk is not None
        assert entry.actor == user
        assert entry.object_type == "FiscalYear"
        assert entry.object_id == str(fy.pk)
        assert entry.new_value == {"label": "2026", "days_count": 365}
        assert entry.decision_ref == "DEC-2026-01"
        assert entry.effective_on == date(2026, 1, 1)
        assert entry.entered_at is not None

    def test_rule_set_update_and_delete_blocked_in_orm(self) -> None:
        """Attempting to update or delete RuleSet in ORM raises AppendOnlyViolationError."""
        rule = RuleSet.objects.first()
        assert rule is not None

        rule.value = "0.05"
        with pytest.raises(AppendOnlyViolationError):
            rule.save()

        with pytest.raises(AppendOnlyViolationError):
            rule.delete()

        with pytest.raises(AppendOnlyViolationError):
            RuleSet.objects.filter(pk=rule.pk).update(version=99)

        with pytest.raises(AppendOnlyViolationError):
            RuleSet.objects.filter(pk=rule.pk).delete()

    def test_audit_log_update_and_delete_blocked_in_orm(self) -> None:
        """Attempting to update or delete AuditLog in ORM raises AppendOnlyViolationError."""
        entry = audit(
            actor=None,
            action="test_action",
            obj="RuleSet:1",
            old=None,
            new={"v": 1},
            reason="test",
            decision_ref="REF-1",
            effective_on=date(2026, 1, 1),
        )

        entry.reason = "tampered"
        with pytest.raises(AppendOnlyViolationError):
            entry.save()

        with pytest.raises(AppendOnlyViolationError):
            entry.delete()

        with pytest.raises(AppendOnlyViolationError):
            AuditLog.objects.filter(pk=entry.pk).update(reason="tampered")

        with pytest.raises(AppendOnlyViolationError):
            AuditLog.objects.filter(pk=entry.pk).delete()

    def test_raw_sql_update_and_delete_blocked_by_postgres_trigger_on_rule_set(self) -> None:
        """PostgreSQL trigger blocks direct raw SQL UPDATE and DELETE on core_rule_set."""
        from django.db import transaction

        rule = RuleSet.objects.first()
        assert rule is not None

        with pytest.raises(DatabaseError, match="append-only"):
            with transaction.atomic(), connection.cursor() as cursor:
                cursor.execute(
                    "UPDATE core_rule_set SET version = 999 WHERE id = %s;",
                    [rule.pk],
                )

        with pytest.raises(DatabaseError, match="append-only"):
            with transaction.atomic(), connection.cursor() as cursor:
                cursor.execute(
                    "DELETE FROM core_rule_set WHERE id = %s;",
                    [rule.pk],
                )

    def test_raw_sql_update_and_delete_blocked_by_postgres_trigger_on_audit_log(self) -> None:
        """PostgreSQL trigger blocks direct raw SQL UPDATE and DELETE on core_audit_log."""
        from django.db import transaction

        entry = audit(
            actor=None,
            action="raw_sql_test",
            obj="Test:1",
            old=None,
            new={"ok": True},
            reason="trigger test",
            decision_ref="REF-2",
            effective_on=date(2026, 1, 1),
        )

        with pytest.raises(DatabaseError, match="append-only"):
            with transaction.atomic(), connection.cursor() as cursor:
                cursor.execute(
                    "UPDATE core_audit_log SET reason = 'hacked' WHERE id = %s;",
                    [entry.pk],
                )

        with pytest.raises(DatabaseError, match="append-only"):
            with transaction.atomic(), connection.cursor() as cursor:
                cursor.execute(
                    "DELETE FROM core_audit_log WHERE id = %s;",
                    [entry.pk],
                )

    def test_settings_api_validates_reconciliation_threshold_key(self) -> None:
        """POST /api/settings/ must validate reconciliation_threshold in [0, 1]."""
        from rest_framework.test import APIClient

        from apps.core.models import AppUser
        from apps.core.services import create_app_user

        admin = create_app_user(
            username="settings_admin",
            password="StrongPassword!2026",
            role=AppUser.Role.ADMIN,
        ).user
        client = APIClient()
        client.force_authenticate(user=admin)

        bad = client.post(
            "/api/settings/",
            {
                "key": "reconciliation_threshold",
                "value": "1.5",
                "effective_from": "2026-01-01",
            },
            format="json",
        )
        assert bad.status_code == 400

        ok = client.post(
            "/api/settings/",
            {
                "key": "reconciliation_threshold",
                "value": "0.35",
                "effective_from": "2026-01-01",
            },
            format="json",
        )
        assert ok.status_code == 201
        assert get_rule("reconciliation_threshold", date(2026, 6, 1)).value == "0.35"
