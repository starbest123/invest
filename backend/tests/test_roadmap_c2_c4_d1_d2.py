from datetime import date
from decimal import Decimal

import pytest
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.core.management import call_command
from rest_framework.test import APIClient

from apps.capital.models import CapitalMovement, CapitalOperation, allow_capital_writes
from apps.companies.models import Company, Participation, Person
from apps.core.models import RuleSet


@pytest.mark.django_db
def test_c2_login_throttle_and_password_change():
    cache.clear()
    User = get_user_model()
    user = User.objects.create_user(username="adm_c2", password="admin123", is_staff=True)
    client = APIClient()

    for _ in range(5):
        res = client.post("/api/auth/login/", {"username": "adm_c2", "password": "wrong"}, format="json")
        assert res.status_code == 401

    locked = client.post("/api/auth/login/", {"username": "adm_c2", "password": "admin123"}, format="json")
    assert locked.status_code == 429

    cache.clear()
    ok = client.post("/api/auth/login/", {"username": "adm_c2", "password": "admin123"}, format="json")
    assert ok.status_code == 200
    assert ok.data["user"]["must_change_password"] is True

    client.credentials(HTTP_AUTHORIZATION=f"Bearer {ok.data['access']}")
    chg = client.post(
        "/api/auth/change-password/",
        {"current_password": "admin123", "new_password": "StrongPassword!2026"},
        format="json",
    )
    assert chg.status_code == 200

    ok2 = client.post(
        "/api/auth/login/",
        {"username": "adm_c2", "password": "StrongPassword!2026"},
        format="json",
    )
    assert ok2.status_code == 200
    assert ok2.data["user"]["must_change_password"] is False


@pytest.mark.django_db
def test_c4_health_check():
    client = APIClient()
    res = client.get("/api/health/")
    assert res.status_code == 200
    assert res.data["status"] == "ok"
    assert res.data["database"] == "ok"


@pytest.mark.django_db
def test_d1_capital_overview_without_fiscal_year_has_zero_weight():
    User = get_user_model()
    user = User.objects.create_user(username="adm_d1", password="StrongPassword!2026", is_staff=True)
    Company.objects.create(name="الأم", type=Company.CompanyType.PARENT, founded_on=date(2026, 1, 1))
    person = Person.objects.create(full_name="شريك 1")
    part = Participation.objects.create(
        person=person,
        kind=Participation.Kind.MONEY_ONLY,
        started_on=date(2026, 1, 1),
    )
    with allow_capital_writes():
        op = CapitalOperation.objects.create(
            kind=CapitalOperation.Kind.ADDITION,
            effective_on=date(2026, 1, 5),
            decision_ref="DEC-1",
            performed_by=user,
        )
        CapitalMovement.objects.create(
            operation=op,
            participation=part,
            amount=Decimal("1000.00"),
            effective_on=date(2026, 1, 5),
        )

    client = APIClient()
    client.force_authenticate(user=user)
    res = client.get("/api/capital/")
    assert res.status_code == 200
    assert res.data["movements"][0]["days_active"] == 0
    assert res.data["movements"][0]["weight_percent"] == "0.00"


@pytest.mark.django_db
def test_d2_fix_rule_set_dates_command():
    User = get_user_model()
    user = User.objects.create_user(username="adm_d2", password="StrongPassword!2026", is_superuser=True)
    RuleSet.objects.create(
        key="test_rule_epoch",
        value="0.025",
        version=1,
        effective_from=date(1970, 1, 1),
        created_by=user,
    )
    call_command("fix_rule_set_dates")
    latest = RuleSet.objects.filter(key="test_rule_epoch").order_by("-version").first()
    assert latest is not None
    assert latest.version == 2
    assert latest.effective_from == date(2026, 1, 1)


@pytest.mark.django_db
def test_login_throttle_uses_database_cache_backend():
    """Login throttle must use DatabaseCache so counts persist across Vercel instances."""
    from django.conf import settings
    from django.db import connection

    assert settings.CACHES["default"]["BACKEND"] == "django.core.cache.backends.db.DatabaseCache"
    cache.clear()
    User = get_user_model()
    User.objects.create_user(username="adm_db_cache", password="StrongPassword!2026")
    client = APIClient()

    res = client.post(
        "/api/auth/login/",
        {"username": "adm_db_cache", "password": "wrong"},
        format="json",
    )
    assert res.status_code == 401

    table_name = settings.CACHES["default"]["LOCATION"]
    with connection.cursor() as cur:
        cur.execute(f'SELECT COUNT(*) FROM "{table_name}"')
        count = cur.fetchone()[0]
    assert count >= 1


@pytest.mark.django_db
def test_login_throttle_ignores_spoofed_x_forwarded_for():
    """Spoofing X-Forwarded-For must NOT bypass the 5-attempt login lockout."""
    cache.clear()
    User = get_user_model()
    User.objects.create_user(username="adm_spoof", password="StrongPassword!2026")
    client = APIClient()

    for i in range(5):
        res = client.post(
            "/api/auth/login/",
            {"username": "adm_spoof", "password": "wrong"},
            format="json",
            HTTP_X_FORWARDED_FOR=f"10.0.0.{i + 1}",
        )
        assert res.status_code == 401

    locked = client.post(
        "/api/auth/login/",
        {"username": "adm_spoof", "password": "StrongPassword!2026"},
        format="json",
        HTTP_X_FORWARDED_FOR="10.0.0.99",
    )
    assert locked.status_code == 429


@pytest.mark.django_db
def test_login_throttle_uses_vercel_forwarded_for_and_username_cap():
    """On Vercel, trust X-Vercel-Forwarded-For per IP and enforce a cross-IP username cap."""
    from django.test import override_settings

    cache.clear()
    User = get_user_model()
    User.objects.create_user(username="adm_vercel_ip", password="StrongPassword!2026")
    client = APIClient()

    with override_settings(IS_VERCEL=True):
        # 5 failures from Vercel IP A -> IP A locked (429), even if X-Forwarded-For is spoofed
        for i in range(5):
            res = client.post(
                "/api/auth/login/",
                {"username": "adm_vercel_ip", "password": "wrong"},
                format="json",
                HTTP_X_VERCEL_FORWARDED_FOR="198.51.100.10",
                HTTP_X_FORWARDED_FOR=f"203.0.113.{i + 1}",
            )
            assert res.status_code == 401

        locked_a = client.post(
            "/api/auth/login/",
            {"username": "adm_vercel_ip", "password": "StrongPassword!2026"},
            format="json",
            HTTP_X_VERCEL_FORWARDED_FOR="198.51.100.10",
            HTTP_X_FORWARDED_FOR="203.0.113.99",
        )
        assert locked_a.status_code == 429

        # Different trusted Vercel IPs hit the cross-IP username cap (10 total failures -> 429)
        for i in range(5):
            res = client.post(
                "/api/auth/login/",
                {"username": "adm_vercel_ip", "password": "wrong"},
                format="json",
                HTTP_X_VERCEL_FORWARDED_FOR=f"198.51.100.{20 + i}",
            )
            assert res.status_code == 401

        locked_user = client.post(
            "/api/auth/login/",
            {"username": "adm_vercel_ip", "password": "StrongPassword!2026"},
            format="json",
            HTTP_X_VERCEL_FORWARDED_FOR="198.51.100.99",
        )
        assert locked_user.status_code == 429
