#!/bin/sh
# Creates the tables (every Forge run starts with an empty database), then
# starts gunicorn, a production server: worker processes, each with a pool of
# threads. Not `manage.py runserver`, which is for development only.
set -e
cd "$(dirname "$0")"
.venv/bin/python manage.py migrate --noinput
exec .venv/bin/gunicorn slot.wsgi \
  --bind "127.0.0.1:${PORT:-8080}" \
  --worker-class gthread --workers "${WEB_WORKERS:-4}" --threads "${WEB_THREADS:-16}" \
  --keep-alive 75 --error-logfile -
