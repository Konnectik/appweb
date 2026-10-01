#!/bin/sh
set -eu

set -a
. /opt/konnectik-relay/.env
set +a

: "${SUPABASE_URL:?SUPABASE_URL is required}"
: "${SUPABASE_SERVICE_ROLE_KEY:?SUPABASE_SERVICE_ROLE_KEY is required}"
: "${RECONCILE_NETWORK_KEY:?RECONCILE_NETWORK_KEY is required}"

exec curl --fail-with-body --silent --show-error --max-time 25 \
  -X POST \
  -H "Authorization: Bearer ${SUPABASE_SERVICE_ROLE_KEY}" \
  -H "apikey: ${SUPABASE_SERVICE_ROLE_KEY}" \
  -H "X-Reconcile-Key: ${RECONCILE_NETWORK_KEY}" \
  "${SUPABASE_URL}/functions/v1/reconcile-network"
