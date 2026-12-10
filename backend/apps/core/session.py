"""C1 — server-side session state bound to the httpOnly refresh-token cookie.

The refresh JWT is never returned in a response body. It is stored in an
httpOnly cookie, and the session row carries its ``jti`` plus the login instant
and the last request instant, so that logout, rotation, the 30 minute idle
timeout and the 12 hour cap are enforced on the server instead of the browser.

The access token carries the ``sid`` claim (the session key). Authentication
rejects an access token whose session was flushed by logout, is idle for more
than 30 minutes, or is older than 12 hours, so a token that already left the
browser does not survive the end of its session.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from importlib import import_module
from typing import Any

from django.conf import settings
from django.utils import timezone

REFRESH_COOKIE_NAME = "kds_refresh"
REFRESH_COOKIE_PATH = "/api/auth/"
LOGIN_AT_KEY = "login_at"
LAST_SEEN_AT_KEY = "last_seen_at"
REFRESH_JTI_KEY = "refresh_jti"
PREVIOUS_REFRESH_JTI_KEY = "previous_refresh_jti"
ROTATED_AT_KEY = "rotated_at"
MUST_CHANGE_PASSWORD_KEY = "must_change_password"
SESSION_CLAIM = "sid"

SESSION_EXPIRED_DETAIL = "انتهت صلاحية الجلسة، يرجى تسجيل الدخول مجدداً."

# refresh token states returned by ``refresh_token_state``
TOKEN_CURRENT = "current"
TOKEN_PREVIOUS = "previous"
TOKEN_REPLAYED = "replayed"


def _parse_instant(raw: Any) -> datetime | None:
    if not isinstance(raw, str):
        return None
    try:
        value = datetime.fromisoformat(raw)
    except ValueError:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.get_current_timezone())
    return value


def _idle_timeout() -> timedelta:
    seconds = getattr(
        settings, "SESSION_IDLE_TIMEOUT_SECONDS", settings.SESSION_COOKIE_AGE
    )
    return timedelta(seconds=int(seconds))


def session_is_alive(session: Any) -> bool:
    """True while the session owns a refresh token and is inside both timeouts."""
    if session is None or not session.get(REFRESH_JTI_KEY):
        return False
    login_at = _parse_instant(session.get(LOGIN_AT_KEY))
    last_seen = _parse_instant(session.get(LAST_SEEN_AT_KEY))
    if login_at is None or last_seen is None:
        return False
    now = timezone.now()
    if now - login_at >= timedelta(
        seconds=settings.SESSION_ABSOLUTE_TIMEOUT_SECONDS
    ):
        return False
    # The idle window restarts on every request, not only on a token refresh.
    return now - last_seen < _idle_timeout()


def load_session(session_key: str) -> Any:
    """Return the stored session for its key, or None when it no longer exists."""
    engine = import_module(settings.SESSION_ENGINE)
    store = engine.SessionStore(session_key=session_key)
    try:
        store.load()
    except Exception:  # a deleted or corrupted session simply is not alive
        return None
    return store


def start_session(
    session: Any,
    *,
    refresh_token: Any,
    must_change_password: bool = False,
) -> None:
    """Bind the session to a freshly issued refresh token."""
    now = timezone.now().isoformat()
    session[LOGIN_AT_KEY] = now
    session[LAST_SEEN_AT_KEY] = now
    session[REFRESH_JTI_KEY] = str(refresh_token["jti"])
    session[MUST_CHANGE_PASSWORD_KEY] = bool(must_change_password)
    session.pop(PREVIOUS_REFRESH_JTI_KEY, None)
    session.pop(ROTATED_AT_KEY, None)
    session.set_expiry(settings.SESSION_COOKIE_AGE)
    session.save()


def touch_session(session: Any) -> None:
    """Record activity: the idle window counts from the last request."""
    if session is None or not session.get(REFRESH_JTI_KEY):
        return
    now = timezone.now()
    # Avoid rewriting django_session on bursts of parallel requests within a few
    # seconds, while still updating immediately when idle timeouts are short (tests).
    throttle_seconds = min(30, max(0, int(_idle_timeout().total_seconds()) // 4))
    if throttle_seconds > 0:
        last_seen = _parse_instant(session.get(LAST_SEEN_AT_KEY))
        if last_seen is not None and (now - last_seen).total_seconds() < throttle_seconds:
            return
    session[LAST_SEEN_AT_KEY] = now.isoformat()
    session.set_expiry(settings.SESSION_COOKIE_AGE)


def rotate_session(session: Any, *, refresh_token: Any) -> None:
    """Replace the bound refresh token without extending the 12 hour cap."""
    current = session.get(REFRESH_JTI_KEY)
    if current:
        session[PREVIOUS_REFRESH_JTI_KEY] = current
        session[ROTATED_AT_KEY] = timezone.now().isoformat()
    session[REFRESH_JTI_KEY] = str(refresh_token["jti"])
    touch_session(session)
    session.save()


def refresh_token_state(session: Any, refresh_token: Any) -> str:
    """Classify a presented refresh token against the session-bound one.

    ``previous`` is the token replaced moments ago; it stays accepted for a few
    seconds so that two tabs refreshing at the same time both keep working.
    """
    if not session_is_alive(session):
        return TOKEN_REPLAYED
    presented = str(refresh_token["jti"])
    if session.get(REFRESH_JTI_KEY) == presented:
        return TOKEN_CURRENT
    if session.get(PREVIOUS_REFRESH_JTI_KEY) != presented:
        return TOKEN_REPLAYED
    rotated_at = _parse_instant(session.get(ROTATED_AT_KEY))
    grace = timedelta(seconds=settings.REFRESH_ROTATION_GRACE_SECONDS)
    if rotated_at is None or timezone.now() - rotated_at >= grace:
        return TOKEN_REPLAYED
    return TOKEN_PREVIOUS


def session_accepts(session: Any, refresh_token: Any) -> bool:
    """Kept for callers that only need to know whether the token is usable."""
    return refresh_token_state(session, refresh_token) != TOKEN_REPLAYED


def set_refresh_cookie(response: Any, refresh_token: Any) -> None:
    response.set_cookie(
        REFRESH_COOKIE_NAME,
        str(refresh_token),
        max_age=settings.SESSION_ABSOLUTE_TIMEOUT_SECONDS,
        httponly=True,
        secure=settings.SESSION_COOKIE_SECURE,
        samesite="Lax",
        path=REFRESH_COOKIE_PATH,
    )


def clear_refresh_cookie(response: Any) -> None:
    response.delete_cookie(
        REFRESH_COOKIE_NAME,
        path=REFRESH_COOKIE_PATH,
        samesite="Lax",
    )
