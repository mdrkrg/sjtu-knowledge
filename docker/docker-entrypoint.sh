#!/bin/sh
set -eu

node scripts/migrate-database.mjs
exec "$@"
