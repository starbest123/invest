"""Base Django settings for GROUP KDS."""

import os
from datetime import timedelta
from pathlib import Path

import environ

BASE_DIR = Path(__file__).resolve().parent.parent.parent
ROOT_DIR = BASE_DIR.parent

env = environ.Env()
env_file = ROOT_DIR / ".env"
if env_file.exists():
    environ.Env.read_env(str(env_file))

SECRET_KEY = env(
    "DJANGO_SECRET_KEY",
    default="dev-insecure-secret-key-group-kds-change-in-production",
)

DEBUG = env.bool("DJANGO_DEBUG", default=False)
IS_VERCEL = env.bool("VERCEL", default=False)
IS_PRODUCTION = env.bool("DJANGO_PRODUCTION", default=False) or IS_VERCEL
ALLOW_SYSTEM_RESET = env.bool("ALLOW_SYSTEM_RESET", default=not IS_PRODUCTION)
if IS_PRODUCTION and SECRET_KEY.startswith("dev-insecure-"):
    from django.core.exceptions import ImproperlyConfigured

    raise ImproperlyConfigured("DJANGO_SECRET_KEY must be set in production.")

CORS_ALLOW_ALL_ORIGINS = False
CORS_ALLOWED_ORIGINS: list[str] = env.list("DJANGO_CORS_ALLOWED_ORIGINS", default=[])

ALLOWED_HOSTS: list[str] = env.list("DJANGO_ALLOWED_HOSTS", default=["localhost", "127.0.0.1"])
for _vercel_host in (
    os.environ.get("VERCEL_URL"),
    os.environ.get("VERCEL_BRANCH_URL"),
    os.environ.get("VERCEL_PROJECT_PRODUCTION_URL"),
):
    if _vercel_host and _vercel_host not in ALLOWED_HOSTS:
        ALLOWED_HOSTS.append(_vercel_host)
if os.environ.get("VERCEL") and ".vercel.app" not in ALLOWED_HOSTS:
    ALLOWED_HOSTS.append(".vercel.app")

CSRF_TRUSTED_ORIGINS: list[str] = env.list("DJANGO_CSRF_TRUSTED_ORIGINS", default=[])
for _vercel_host in (
    os.environ.get("VERCEL_URL"),
    os.environ.get("VERCEL_BRANCH_URL"),
    os.environ.get("VERCEL_PROJECT_PRODUCTION_URL"),
):
    if _vercel_host:
        _origin = f"https://{_vercel_host}"
        if _origin not in CSRF_TRUSTED_ORIGINS:
            CSRF_TRUSTED_ORIGINS.append(_origin)

if not DEBUG:
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    # Third-party
    "rest_framework",
    "corsheaders",
    "django_filters",
    # Project apps
    "apps.core",
    "apps.companies",
    "apps.capital",
    "apps.budgets",
    "apps.assets",
    "apps.distributions",
    "apps.loans",
    "apps.zakat",
    "apps.reports",
    "apps.imports",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "corsheaders.middleware.CorsMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "apps.core.middleware.SessionActivityMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

WSGI_APPLICATION = "config.wsgi.application"
ASGI_APPLICATION = "config.asgi.application"

_database_url = os.environ.get("DATABASE_URL", "").strip()
_conn_max_age = env.int("DJANGO_CONN_MAX_AGE", default=0 if os.environ.get("VERCEL") else 60)

if _database_url:
    _db_config = env.db("DATABASE_URL")
    _db_config["CONN_MAX_AGE"] = _conn_max_age
    _db_config["ATOMIC_REQUESTS"] = False
    _db_options = dict(_db_config.get("OPTIONS") or {})
    _db_host = str(_db_config.get("HOST") or "")
    if "sslmode" not in _db_options and (
        "supabase." in _db_host or os.environ.get("POSTGRES_SSLMODE")
    ):
        _db_options["sslmode"] = os.environ.get("POSTGRES_SSLMODE", "require")
    if str(_db_config.get("PORT") or "") == "6543":
        # Supabase transaction pooler (PgBouncer) does not support prepared statements.
        _db_options.setdefault("prepare_threshold", None)
    if _db_options:
        _db_config["OPTIONS"] = _db_options
    DATABASES = {"default": _db_config}
else:
    _postgres_db = env("POSTGRES_DB", default="kds_group")
    _legacy_db_name = os.environ.get("DB_NAME", "").strip()
    if _legacy_db_name and _legacy_db_name != _postgres_db:
        from django.core.exceptions import ImproperlyConfigured

        raise ImproperlyConfigured(
            f"تعارض في اسم قاعدة البيانات: DB_NAME='{_legacy_db_name}' يختلف عن POSTGRES_DB='{_postgres_db}'. "
            "استخدم متغير POSTGRES_DB فقط."
        )

    _pg_options: dict[str, object] = {}
    if os.environ.get("POSTGRES_SSLMODE"):
        _pg_options["sslmode"] = os.environ["POSTGRES_SSLMODE"]
    _pg_port = env("POSTGRES_PORT", default="5433")
    if str(_pg_port) == "6543":
        _pg_options["prepare_threshold"] = None

    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.postgresql",
            "NAME": _postgres_db,
            "USER": env("POSTGRES_USER", default="kds_user"),
            "PASSWORD": env("POSTGRES_PASSWORD", default="kds_password"),
            "HOST": env("POSTGRES_HOST", default="127.0.0.1"),
            "PORT": _pg_port,
            "CONN_MAX_AGE": _conn_max_age,
            "ATOMIC_REQUESTS": False,
            **({"OPTIONS": _pg_options} if _pg_options else {}),
        }
    }

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

# C1 — session: 30 minutes idle, 12 hours absolute, refresh token in an
# httpOnly cookie bound to the server-side session row.
SIMPLE_JWT = {
    "ACCESS_TOKEN_LIFETIME": timedelta(minutes=15),
    "REFRESH_TOKEN_LIFETIME": timedelta(hours=12),
    "AUTH_HEADER_TYPES": ("Bearer",),
}

SESSION_COOKIE_AGE = 30 * 60
# The 30 minute window counts from the last request (any request), and the
# server enforces it; the cookie lifetime is only a second line of defence.
SESSION_IDLE_TIMEOUT_SECONDS = 30 * 60
# Two tabs refreshing at the same time share one cookie: the token replaced
# moments ago stays accepted for a few seconds so the second tab is not signed
# out by a rotation it did not make.
REFRESH_ROTATION_GRACE_SECONDS = 15
SESSION_SAVE_EVERY_REQUEST = False
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
SESSION_COOKIE_SECURE = not DEBUG
SESSION_ABSOLUTE_TIMEOUT_SECONDS = 12 * 60 * 60

CSRF_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_SECURE = not DEBUG

LANGUAGE_CODE = "ar"
TIME_ZONE = "Africa/Algiers"
USE_I18N = True
USE_TZ = True

STATIC_URL = "static/"
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.db.DatabaseCache",
        "LOCATION": "core_cache_entry",
    }
}

REST_FRAMEWORK = {
    "DEFAULT_PERMISSION_CLASSES": [
        "rest_framework.permissions.IsAuthenticated",
    ],
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "apps.core.authentication.SessionBoundJWTAuthentication",
        "rest_framework.authentication.SessionAuthentication",
    ],
    "DEFAULT_FILTER_BACKENDS": [
        "django_filters.rest_framework.DjangoFilterBackend",
    ],
    "COERCE_DECIMAL_TO_STRING": True,
    "EXCEPTION_HANDLER": "apps.core.api.custom_exception_handler",
}
