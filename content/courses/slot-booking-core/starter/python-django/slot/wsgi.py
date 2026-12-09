"""The WSGI application gunicorn serves (see run.sh)."""

import os

from django.core.wsgi import get_wsgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "slot.settings")

application = get_wsgi_application()
