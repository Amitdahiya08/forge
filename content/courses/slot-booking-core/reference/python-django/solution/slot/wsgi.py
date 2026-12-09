"""The WSGI application gunicorn serves (see run.sh)."""

import os

from django.core.wsgi import get_wsgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "slot.settings")

application = get_wsgi_application()

# Server-process start-up only, not manage.py commands. Both need Django set up first.
import logging  # noqa: E402

from django.db import connection  # noqa: E402
from psycopg_pool import PoolTimeout  # noqa: E402

from slot import reconcile  # noqa: E402

# Fill this worker's pool before it takes requests: opening connections later,
# under load or with a slow database, would make the first requests wait.
try:
    connection.pool.open(wait=True, timeout=10)
except PoolTimeout:
    logging.getLogger(__name__).warning("database unavailable at start-up; connections will open on demand")
reconcile.start_in_background()
