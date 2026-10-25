#!/bin/sh
set -eu

node .output/migrate-database.mjs
exec "$@"
