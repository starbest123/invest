import importlib
import sys

import pytest
from django.core.exceptions import ImproperlyConfigured


def test_db_name_mismatch_raises_improperly_configured(monkeypatch):
    monkeypatch.setenv("POSTGRES_DB", "kds_group")
    monkeypatch.setenv("DB_NAME", "kds_group_copy")
    sys.modules.pop("config.settings.base", None)
    with pytest.raises(ImproperlyConfigured, match="DB_NAME='kds_group_copy' يختلف عن POSTGRES_DB='kds_group'"):
        importlib.import_module("config.settings.base")
    # Restore clean module state with matching/empty env
    monkeypatch.delenv("DB_NAME", raising=False)
    sys.modules.pop("config.settings.base", None)
    mod = importlib.import_module("config.settings.base")
    assert mod.DATABASES["default"]["NAME"] == "kds_group"


def test_postgres_db_overrides_default_cleanly(monkeypatch):
    monkeypatch.delenv("DB_NAME", raising=False)
    monkeypatch.setenv("POSTGRES_DB", "kds_group_copy")
    sys.modules.pop("config.settings.base", None)
    mod = importlib.import_module("config.settings.base")
    assert mod.DATABASES["default"]["NAME"] == "kds_group_copy"
    monkeypatch.setenv("POSTGRES_DB", "kds_group")
    sys.modules.pop("config.settings.base", None)
    importlib.import_module("config.settings.base")


def test_vercel_env_rejects_default_insecure_secret_key(monkeypatch):
    monkeypatch.setenv("VERCEL", "1")
    monkeypatch.delenv("DJANGO_PRODUCTION", raising=False)
    monkeypatch.delenv("DJANGO_SECRET_KEY", raising=False)
    monkeypatch.delenv("ALLOW_SYSTEM_RESET", raising=False)
    sys.modules.pop("config.settings.base", None)
    try:
        with pytest.raises(
            ImproperlyConfigured, match="DJANGO_SECRET_KEY must be set in production"
        ):
            importlib.import_module("config.settings.base")
    finally:
        monkeypatch.delenv("VERCEL", raising=False)
        sys.modules.pop("config.settings.base", None)
        importlib.import_module("config.settings.base")


def test_vercel_env_enables_production_and_disables_system_reset(monkeypatch):
    monkeypatch.setenv("VERCEL", "1")
    monkeypatch.setenv("DJANGO_SECRET_KEY", "test-production-secret-key-for-vercel-check")
    monkeypatch.delenv("DJANGO_PRODUCTION", raising=False)
    monkeypatch.delenv("ALLOW_SYSTEM_RESET", raising=False)
    sys.modules.pop("config.settings.base", None)
    try:
        mod = importlib.import_module("config.settings.base")
        assert mod.IS_VERCEL is True
        assert mod.IS_PRODUCTION is True
        assert mod.ALLOW_SYSTEM_RESET is False
    finally:
        monkeypatch.delenv("VERCEL", raising=False)
        monkeypatch.delenv("DJANGO_SECRET_KEY", raising=False)
        sys.modules.pop("config.settings.base", None)
        importlib.import_module("config.settings.base")
