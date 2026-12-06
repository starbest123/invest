from io import StringIO

import pytest
from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.db import connection
from rest_framework.test import APIClient

from apps.core.models import AppUser


@pytest.mark.django_db
def test_revoke_all_sessions_invalidates_existing_access_and_refresh_tokens():
    User = get_user_model()
    user = User.objects.create_user(username="adm_revoke", password="secret-test-value")
    AppUser.objects.create(user=user, role="admin")

    client = APIClient(HTTP_HOST="127.0.0.1")
    login_resp = client.post(
        "/api/auth/login/",
        {"username": "adm_revoke", "password": "secret-test-value"},
        format="json",
    )
    assert login_resp.status_code == 200, login_resp.content
    access_token = login_resp.data["access"]

    # Verify access_token works before revocation
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {access_token}")
    assert client.get("/api/companies/").status_code == 200

    # Run revoke_all_sessions
    with connection.cursor() as cur:
        cur.execute("SELECT current_database()")
        expected_db = cur.fetchone()[0]

    out = StringIO()
    call_command("revoke_all_sessions", stdout=out)
    output_text = out.getvalue()
    assert f"CONNECTED_DB: {expected_db}" in output_text
    assert "Deleted 1 django_session row(s)" in output_text

    # Old access_token is now rejected
    after_access = client.get("/api/companies/")
    assert after_access.status_code == 401

    # Old refresh_token cookie is also rejected
    client.credentials()
    after_refresh = client.post("/api/auth/refresh/", {}, format="json")
    assert after_refresh.status_code == 401
