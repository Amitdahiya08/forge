#!/bin/sh
# Installs the locked dependencies into .venv, then asks Django to load the
# project, so syntax and configuration errors show up here, not at run time.
# Forge runs this before each test run, and skips it when nothing has changed.
set -e
cd "$(dirname "$0")"
uv sync --frozen --quiet
exec .venv/bin/python manage.py check --fail-level WARNING
