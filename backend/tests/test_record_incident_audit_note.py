from io import StringIO

import pytest
from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.core.management.base import CommandError
from django.db import connection

from apps.core.models import AppUser, AuditLog


@pytest.mark.django_db
def test_record_incident_audit_note_creates_once_and_guards_db():
    User = get_user_model()
    admin = User.objects.create_user(username="adm_note_test", password="p")
    AppUser.objects.create(user=admin, role="admin")

    with connection.cursor() as cur:
        cur.execute("SELECT current_database()")
        test_db_name = cur.fetchone()[0]

    # Default --allow-db=kds_group_recover rejects test DB
    with pytest.raises(CommandError, match="Refusing to run"):
        call_command("record_incident_audit_note")

    before_count = AuditLog.objects.count()
    out = StringIO()
    call_command("record_incident_audit_note", allow_db=test_db_name, stdout=out)
    assert f"CONNECTED_DB: {test_db_name}" in out.getvalue()
    assert AuditLog.objects.count() == before_count + 1

    entry = AuditLog.objects.get(action="reconcile_incident_audit_note")
    assert entry.object_type == "AuditLog"
    assert entry.object_id == "61"
    assert entry.old_value["incident_id_range"] == [61, 162]
    assert entry.new_value["cleaned_business_tables"] is True

    # Idempotent on second call
    call_command("record_incident_audit_note", allow_db=test_db_name, stdout=StringIO())
    assert AuditLog.objects.count() == before_count + 1
