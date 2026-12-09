#!/bin/sh
# Packages the service into target/slot.jar. Forge runs this before each test
# run, and skips it when nothing under src/ or the build files has changed.
set -e
cd "$(dirname "$0")"
exec ./mvnw -q -B -DskipTests package
