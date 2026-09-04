#!/usr/bin/env bash
# Runs the SIKE migrations + M1 tests against a throwaway local Postgres database.
# Usage: PGHOST=/tmp/pg PGPORT=5433 PGUSER=postgres supabase/tests/run_local.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
DB=sike_test_$$
psql -v ON_ERROR_STOP=1 -q -c "create database $DB" postgres
trap 'psql -q -c "drop database if exists $DB" postgres' EXIT
for f in supabase/tests/local_harness.sql supabase/migrations/*.sql; do
  echo "== $f"; psql -v ON_ERROR_STOP=1 -q -d "$DB" -f "$f"
done
echo "== tests"; psql -v ON_ERROR_STOP=1 -d "$DB" -f supabase/tests/m1_tests.sql
