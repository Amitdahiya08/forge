"""Settings for Slot. Forge starts your service with the environment variables
listed in README.md; the defaults let you run it by hand against the Forge
environment (`forge env up`), on the same ports Forge uses."""

import os

DEBUG = False
SECRET_KEY = "slot-is-a-local-learning-service"  # nothing here is secret: no sessions, no auth
ALLOWED_HOSTS = ["*"]

INSTALLED_APPS = ["slot"]
MIDDLEWARE = []
ROOT_URLCONF = "slot.urls"
WSGI_APPLICATION = "slot.wsgi.application"

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "HOST": os.environ.get("PGHOST", "127.0.0.1"),
        "PORT": os.environ.get("PGPORT", "54330"),
        "NAME": os.environ.get("PGDATABASE", "slot"),
        "USER": os.environ.get("PGUSER", "forge"),
        "PASSWORD": os.environ.get("PGPASSWORD", "forge"),
    }
}
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

USE_TZ = True
TIME_ZONE = "UTC"

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {"console": {"class": "logging.StreamHandler"}},
    "root": {"handlers": ["console"], "level": "INFO"},
}
