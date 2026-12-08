"""WSGI config for GROUP KDS."""

import os

from django.core.wsgi import get_wsgi_application

_default_settings = "config.settings.base" if os.environ.get("VERCEL") else "config.settings.dev"
os.environ.setdefault("DJANGO_SETTINGS_MODULE", _default_settings)

application = get_wsgi_application()
