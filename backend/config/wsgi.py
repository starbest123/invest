"""WSGI config for GROUP KDS."""

import os

from django.core.wsgi import get_wsgi_application

_default_settings = "config.settings.base" if os.environ.get("VERCEL") else "config.settings.dev"
os.environ.setdefault("DJANGO_SETTINGS_MODULE", _default_settings)

_django_app = get_wsgi_application()


def application(environ, start_response):
    """Ensure /api prefix is preserved when mounted under routePrefix=/api."""
    script_name = environ.get("SCRIPT_NAME", "")
    path_info = environ.get("PATH_INFO", "")
    if script_name == "/api" and not path_info.startswith("/api"):
        environ["PATH_INFO"] = "/api" + path_info
        environ["SCRIPT_NAME"] = ""
    return _django_app(environ, start_response)
