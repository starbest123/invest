"""C1 — session: httpOnly refresh cookie, silent refresh, logout, idle and absolute expiry.

The refresh token must never be returned in the response body nor stored in
localStorage by the client; it lives in an httpOnly cookie bound to server-side
session state so that logout and the 12 hour cap can actually revoke it.
"""

from datetime import datetime, timedelta

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from apps.companies.services import create_person
from apps.core.models import AppUser
from apps.core.services import create_app_user

REFRESH_COOKIE = "kds_refresh"
CSRF_COOKIE = "csrftoken"

pytestmark = pytest.mark.django_db


@pytest.fixture()
def admin_credentials() -> dict[str, str]:
    person = create_person(full_name="Session Admin")
    create_app_user(
        username="session_admin",
        password="password123",
        role=AppUser.Role.ADMIN,
        person=person,
    )
    return {"username": "session_admin", "password": "password123"}


def _login(client: APIClient, credentials: dict[str, str]):
    response = client.post("/api/auth/login/", credentials, format="json")
    assert response.status_code == 200
    return response


def _csrf(client: APIClient) -> str:
    return client.cookies[CSRF_COOKIE].value


def _refresh(client: APIClient):
    return client.post(
        "/api/auth/refresh/",
        {},
        format="json",
        HTTP_X_CSRFTOKEN=_csrf(client),
    )


def test_login_sets_httponly_refresh_cookie_and_never_returns_refresh_token(
    admin_credentials: dict[str, str],
) -> None:
    client = APIClient()
    response = _login(client, admin_credentials)

    assert "access" in response.data
    assert "refresh" not in response.data
    assert response.data["user"]["username"] == "session_admin"

    cookie = response.cookies[REFRESH_COOKIE]
    assert cookie["httponly"] is True
    assert cookie["samesite"] == "Lax"
    assert cookie["secure"] is True
    assert cookie["path"] == "/api/auth/"
    assert CSRF_COOKIE in response.cookies


def test_access_token_from_login_authenticates_requests(
    admin_credentials: dict[str, str],
) -> None:
    client = APIClient()
    response = _login(client, admin_credentials)
    access = response.data["access"]

    me = client.get("/api/auth/me/", HTTP_AUTHORIZATION=f"Bearer {access}")
    assert me.status_code == 200
    assert me.data["username"] == "session_admin"


def test_refresh_requires_csrf_token(admin_credentials: dict[str, str]) -> None:
    client = APIClient(enforce_csrf_checks=True)
    _login(client, admin_credentials)

    response = client.post("/api/auth/refresh/", {}, format="json")
    assert response.status_code == 403


def test_refresh_returns_new_access_token_and_rotates_the_cookie(
    admin_credentials: dict[str, str],
) -> None:
    client = APIClient(enforce_csrf_checks=True)
    _login(client, admin_credentials)
    previous_cookie = client.cookies[REFRESH_COOKIE].value

    response = _refresh(client)
    assert response.status_code == 200
    assert "access" in response.data
    assert "refresh" not in response.data
    assert response.data["user"]["username"] == "session_admin"
    assert client.cookies[REFRESH_COOKIE].value != previous_cookie

    # A replay of the replaced cookie is only tolerated inside the short
    # rotation grace window that keeps a second tab signed in.
    client.cookies[REFRESH_COOKIE] = previous_cookie
    session = client.session
    session["rotated_at"] = (timezone.now() - timedelta(seconds=20)).isoformat()
    session.save()
    assert _refresh(client).status_code == 401


def test_refresh_without_cookie_is_rejected() -> None:
    client = APIClient()
    client.cookies[CSRF_COOKIE] = "csrf-token"
    response = client.post(
        "/api/auth/refresh/",
        {},
        format="json",
        HTTP_X_CSRFTOKEN="csrf-token",
    )
    assert response.status_code == 401


def test_logout_revokes_the_refresh_token(admin_credentials: dict[str, str]) -> None:
    client = APIClient(enforce_csrf_checks=True)
    _login(client, admin_credentials)
    old_cookie = client.cookies[REFRESH_COOKIE].value

    logout = client.post(
        "/api/auth/logout/",
        {},
        format="json",
        HTTP_X_CSRFTOKEN=_csrf(client),
    )
    assert logout.status_code == 200
    assert logout.cookies[REFRESH_COOKIE]["max-age"] == 0

    client.cookies[REFRESH_COOKIE] = old_cookie
    assert _refresh(client).status_code == 401


def test_refresh_rejected_after_thirty_minutes_idle(
    admin_credentials: dict[str, str],
) -> None:
    client = APIClient(enforce_csrf_checks=True)
    _login(client, admin_credentials)

    session = client.session
    session.set_expiry(timezone.now() - timedelta(seconds=1))
    session.save()

    assert _refresh(client).status_code == 401


def test_refresh_rejected_after_twelve_hours(admin_credentials: dict[str, str]) -> None:
    client = APIClient(enforce_csrf_checks=True)
    _login(client, admin_credentials)

    session = client.session
    session["login_at"] = (timezone.now() - timedelta(hours=13)).isoformat()
    session.save()

    assert _refresh(client).status_code == 401


def test_refresh_is_rejected_for_a_session_from_another_login(
    admin_credentials: dict[str, str],
) -> None:
    first = APIClient(enforce_csrf_checks=True)
    _login(first, admin_credentials)
    stolen_cookie = first.cookies[REFRESH_COOKIE].value

    second = APIClient(enforce_csrf_checks=True)
    _login(second, admin_credentials)
    second.cookies[REFRESH_COOKIE] = stolen_cookie

    assert _refresh(second).status_code == 401


# ---------------------------------------------------------------------------
# The 30 minute window is measured from the last request, not from the last
# refresh, and it is enforced by the server instead of trusting the browser to
# stop sending an expired session cookie.
# ---------------------------------------------------------------------------


def _age_session(client: APIClient, *, minutes: float) -> None:
    """Move the session timestamps into the past as if that time had passed."""
    session = client.session
    for key in ("login_at", "last_seen_at"):
        raw = session.get(key)
        if isinstance(raw, str):
            moved = datetime.fromisoformat(raw) - timedelta(minutes=minutes)
            session[key] = moved.isoformat()
    session.save()


def _minutes_since(client: APIClient, key: str) -> float:
    raw = client.session.get(key)
    assert isinstance(raw, str)
    return (timezone.now() - datetime.fromisoformat(raw)).total_seconds() / 60


def test_idle_window_counts_from_the_last_request_not_the_last_refresh(
    admin_credentials: dict[str, str],
) -> None:
    client = APIClient(enforce_csrf_checks=True)
    login = _login(client, admin_credentials)
    access = login.data["access"]

    # Activity at minute 14 keeps the session alive and restarts the window.
    _age_session(client, minutes=14)
    assert (
        client.get("/api/auth/me/", HTTP_AUTHORIZATION=f"Bearer {access}").status_code
        == 200
    )
    assert _minutes_since(client, "last_seen_at") < 1

    # 31 minutes of idleness after that request end the session, even though the
    # refresh token itself and the 12 hour cap are still valid.
    _age_session(client, minutes=31)
    assert _refresh(client).status_code == 401
    assert (
        client.get("/api/auth/me/", HTTP_AUTHORIZATION=f"Bearer {access}").status_code
        == 401
    )


def test_logout_invalidates_an_access_token_that_is_still_unexpired(
    admin_credentials: dict[str, str],
) -> None:
    client = APIClient(enforce_csrf_checks=True)
    login = _login(client, admin_credentials)
    access = login.data["access"]
    assert (
        client.get("/api/auth/me/", HTTP_AUTHORIZATION=f"Bearer {access}").status_code
        == 200
    )

    logout = client.post(
        "/api/auth/logout/", {}, format="json", HTTP_X_CSRFTOKEN=_csrf(client)
    )
    assert logout.status_code == 200

    assert (
        client.get("/api/auth/me/", HTTP_AUTHORIZATION=f"Bearer {access}").status_code
        == 401
    )


def test_two_tabs_refreshing_with_the_same_cookie_both_stay_signed_in(
    admin_credentials: dict[str, str],
) -> None:
    first = APIClient(enforce_csrf_checks=True)
    _login(first, admin_credentials)
    shared_cookie = first.cookies[REFRESH_COOKIE].value
    shared_csrf = _csrf(first)

    # A second tab of the same browser sends the cookie it loaded before the
    # first tab rotated it.
    second = APIClient(enforce_csrf_checks=True)
    second.cookies[REFRESH_COOKIE] = shared_cookie
    second.cookies[CSRF_COOKIE] = shared_csrf
    second.cookies["sessionid"] = first.cookies["sessionid"].value

    assert _refresh(first).status_code == 200
    assert _refresh(second).status_code == 200


def test_must_change_password_persists_across_refresh_without_check_password_and_clears_after_change(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from django.contrib.auth import get_user_model

    User = get_user_model()
    person = create_person(full_name="Default Password Admin")
    create_app_user(
        username="default_pw_admin",
        password="admin123",
        role=AppUser.Role.ADMIN,
        person=person,
    )

    client = APIClient(enforce_csrf_checks=True)
    login = _login(client, {"username": "default_pw_admin", "password": "admin123"})
    assert login.data["user"]["must_change_password"] is True
    access = login.data["access"]

    def _forbid_check_password(self, raw_password: str) -> bool:
        raise AssertionError("check_password must not be called during auth/refresh")

    # Reload / silent refresh must keep must_change_password=True without hashing
    monkeypatch.setattr(User, "check_password", _forbid_check_password)
    refreshed = _refresh(client)
    assert refreshed.status_code == 200
    assert refreshed.data["user"]["must_change_password"] is True

    # Restore check_password for the password-change verification step
    monkeypatch.undo()
    chg = client.post(
        "/api/auth/change-password/",
        {"current_password": "admin123", "new_password": "StrongPassword!2026"},
        format="json",
        HTTP_AUTHORIZATION=f"Bearer {access}",
        HTTP_X_CSRFTOKEN=_csrf(client),
    )
    assert chg.status_code == 200

    # Subsequent refresh must return must_change_password=False without hashing
    monkeypatch.setattr(User, "check_password", _forbid_check_password)
    refreshed_after = _refresh(client)
    assert refreshed_after.status_code == 200
    assert refreshed_after.data["user"]["must_change_password"] is False
