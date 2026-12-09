#!/bin/sh
# Runs the packaged jar (not the build tool), so start-up is fast and matches
# how the service runs in production.
set -e
cd "$(dirname "$0")"
JAVA="${JAVA_HOME:+$JAVA_HOME/bin/}java"
exec "$JAVA" ${JAVA_OPTS:-} -jar target/slot.jar
