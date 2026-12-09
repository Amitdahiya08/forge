# Slot

Your booking service for the Forge course **Booking core under contention**.
The design is yours: Forge only tests the behaviour each stage brief lists
under "Contract".

## Build and run

```sh
./build.sh            # packages target/slot.jar
forge env up          # starts Postgres, Redis and Toxiproxy in Docker
./run.sh              # starts the service on port 8080
forge test            # builds, starts your service and runs the current stage
```

You need a JDK 25. If `java -version` fails, point `JAVA_HOME` at it, for
example `export JAVA_HOME=/opt/homebrew/opt/openjdk@25` (Homebrew).

## What Forge gives your service

| Variable | Meaning |
|---|---|
| `PORT` | Port to listen on |
| `JDBC_DATABASE_URL` | Postgres, as a JDBC URL (through Toxiproxy) |
| `DATABASE_USERNAME`, `DATABASE_PASSWORD` | Postgres credentials |
| `DATABASE_URL` | The same database as a `postgres://` URL |
| `REDIS_URL` | Redis (through Toxiproxy), used from the caching stage |
| `FORGE_RUN_ID` | Unique per test run, for log correlation |
| `HOLD_TTL_SECONDS` | Hold duration, used from the holds stage |

Every test run starts with an **empty database**: your service must create
the tables it needs when it starts.

`docs/` holds your design doc, runbook and postmortem.
