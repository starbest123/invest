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
