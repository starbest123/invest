"""ASGI config for GROUP KDS."""

import os

from django.core.asgi import get_asgi_application

_default_settings = "config.settings.base" if os.environ.get("VERCEL") else "config.settings.dev"
os.environ.setdefault("DJANGO_SETTINGS_MODULE", _default_settings)

application = get_asgi_application()
