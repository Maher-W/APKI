#!/bin/sh
# Container entrypoint: finds Java, prepares the data volume, and runs the server
# as the unprivileged "node" user.
set -e

DATA_DIR="${DATA_DIR:-/data}"

if [ -z "$JAVA_HOME" ]; then
  JAVA_HOME="$(dirname "$(dirname "$(readlink -f "$(command -v java)")")")"
  export JAVA_HOME
fi

if [ "$(id -u)" = "0" ]; then
  mkdir -p "$DATA_DIR"
  # A new volume can arrive owned by root; hand it to the server user once.
  if [ "$(stat -c %u "$DATA_DIR")" != "$(id -u node)" ]; then
    chown -R node:node "$DATA_DIR"
  fi
  exec gosu node "$@"
fi

exec "$@"
