"""Settings for Slot. Forge starts your service with the environment variables
listed in README.md; the defaults let you run it by hand against the Forge
environment (`forge env up`), on the same ports Forge uses."""

import os

DEBUG = False
SECRET_KEY = "slot-is-a-local-learning-service"  # nothing here is secret: no sessions, no auth
ALLOWED_HOSTS = ["*"]

INSTALLED_APPS = ["slot"]
MIDDLEWARE = ["slot.deadline.RequestDeadlineMiddleware", "slot.api.ApiErrorMiddleware"]
ROOT_URLCONF = "slot.urls"
WSGI_APPLICATION = "slot.wsgi.application"

DATABASES = {
    "default": {
        # Django's PostgreSQL backend plus a deadline on every round trip (stage 9, see slot/db/base.py).
        "ENGINE": "slot.db",
        "HOST": os.environ.get("PGHOST", "127.0.0.1"),
        "PORT": os.environ.get("PGPORT", "54330"),
        "NAME": os.environ.get("PGDATABASE", "slot"),
        "USER": os.environ.get("PGUSER", "forge"),
        "PASSWORD": os.environ.get("PGPASSWORD", "forge"),
        "OPTIONS": {
            # Give up on opening a connection after 2 s (psycopg's minimum; unset, it is 130 s).
            "connect_timeout": 2,
            "pool": {
                # One pool per gunicorn worker process, one connection per thread
                # (run.sh starts 16), so a slow database never makes requests queue
                # for a connection. A request borrows a connection on its first
                # query and gives it back when the response is sent.
                "min_size": 16,
                "max_size": 16,
                # How long a request waits for a working connection before
                # PoolTimeout (503). It only waits while connections are being
                # replaced, so it must cover opening one on a slow database (about
                # 1.2 s at 300 ms per reply). slot/db/base.py tests idle
                # connections as they are handed out.
                "timeout": 2.5,
                # Background threads that open connections. After an outage every
                # connection needs replacing; the default 3 would open 16 slowly.
                "num_workers": 8,
            },
        },
    }
}
# How long one round trip to Postgres may take before the watchdog cuts the
# connection (stage 9). libpq has no read timeout of its own.
DB_ROUND_TRIP_TIMEOUT = 2.0
# All the database waits of one request together (round trips, pool waits):
# a request can wait more than once, and the contract allows 3 s in total.
DB_REQUEST_BUDGET = 2.5
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

USE_TZ = True
TIME_ZONE = "UTC"

REDIS_URL = os.environ.get("REDIS_URL", "redis://127.0.0.1:63800")
HOLD_TTL_SECONDS = int(os.environ.get("HOLD_TTL_SECONDS", "600"))
PAYMENT_PROVIDER_URL = os.environ.get("PAYMENT_PROVIDER_URL", "http://127.0.0.1:58480")

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {"plain": {"format": "%(levelname)s %(name)s: %(message)s"}},
    "handlers": {"console": {"class": "logging.StreamHandler", "formatter": "plain"}},
    "root": {"handlers": ["console"], "level": "INFO"},
}
