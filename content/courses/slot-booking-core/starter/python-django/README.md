# Slot

Your booking service for the Forge course **Booking core under contention**.
The design is yours: Forge only tests the behaviour each stage brief lists
under "Contract".

## Build and run

```sh
./build.sh            # installs the locked dependencies into .venv and runs `manage.py check`
forge env up          # starts Postgres, Redis and Toxiproxy in Docker
./run.sh              # creates the tables, then starts the service on port 8080
forge test            # builds, starts your service and runs the current stage
```

You need [uv](https://docs.astral.sh/uv/) (`brew install uv`). It reads
`.python-version` and installs Python 3.13 for you; you do not need a Python
of your own. To run Django commands, use `uv run`, for example
`uv run python manage.py makemigrations`.

`run.sh` starts [gunicorn](https://gunicorn.org/), a production server, with
4 worker processes of 16 threads each (`WEB_WORKERS` and `WEB_THREADS`
change that). Each worker is a separate Python process with its own memory:
anything that must be shared between requests (a cache, a counter, a lock)
belongs in Postgres or Redis, not in a Python variable.

## Where to start

- `slot/urls.py` maps paths to views; `slot/views.py` holds `GET /healthz`.
- `slot/models.py` is where your tables go.
- `slot/settings.py` reads the variables below.

## Tables

Every test run starts with an **empty database**: your service must create
the tables it needs when it starts. Here that is Django's migrations: write
your models, run `uv run python manage.py makemigrations`, and keep the files
it writes in `slot/migrations/`. `run.sh` runs `manage.py migrate` before
starting the server, so every start creates whatever is missing.

## What Forge gives your service

| Variable | Meaning |
|---|---|
| `PORT` | Port to listen on |
| `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD` | Postgres (through Toxiproxy), already read by `slot/settings.py` |
| `DATABASE_URL` | The same database as a `postgres://` URL |
| `REDIS_URL` | Redis (through Toxiproxy), used from the caching stage |
| `PAYMENT_PROVIDER_URL` | The mock payment provider, used from the payments stage |
| `FORGE_RUN_ID` | Unique per test run, for log correlation |
| `HOLD_TTL_SECONDS` | Hold duration, used from the holds stage |

`docs/` holds your design doc, runbook and postmortem.
