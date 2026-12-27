#!/bin/sh
set -eu

# Creates isolated databases and least-privilege roles for hub and pocket_id.
# Runs automatically on first empty PGDATA initialization; safe to re-run manually.
psql -v ON_ERROR_STOP=1 \
  --username "$POSTGRES_USER" \
  --dbname postgres \
  --set=hub_pw="$HUB_DB_PASSWORD" \
  --set=pocket_id_pw="$POCKET_ID_DB_PASSWORD" <<'EOSQL'
SELECT format('CREATE ROLE hub LOGIN PASSWORD %L', :'hub_pw')
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'hub')\gexec

SELECT format('ALTER ROLE hub WITH LOGIN PASSWORD %L', :'hub_pw')\gexec

SELECT 'CREATE DATABASE hub OWNER hub'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'hub')\gexec

REVOKE ALL ON DATABASE hub FROM PUBLIC;
GRANT ALL PRIVILEGES ON DATABASE hub TO hub;

SELECT format('CREATE ROLE pocket_id LOGIN PASSWORD %L', :'pocket_id_pw')
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pocket_id')\gexec

SELECT format('ALTER ROLE pocket_id WITH LOGIN PASSWORD %L', :'pocket_id_pw')\gexec

SELECT 'CREATE DATABASE pocket_id OWNER pocket_id'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'pocket_id')\gexec

REVOKE ALL ON DATABASE pocket_id FROM PUBLIC;
GRANT ALL PRIVILEGES ON DATABASE pocket_id TO pocket_id;
EOSQL
