#!/usr/bin/env bash
set -euo pipefail

: "${SUPABASE_URL:?SUPABASE_URL is required}"
: "${SUPABASE_ANON_KEY:?SUPABASE_ANON_KEY is required}"
: "${ROUTER_PROVISIONING_CRON_TOKEN:?ROUTER_PROVISIONING_CRON_TOKEN is required}"

response=$(curl --fail --silent --show-error \
  --max-time 50 \
  --request POST \
  --header "apikey: ${SUPABASE_ANON_KEY}" \
  --header "X-Router-Provisioning-Key: ${ROUTER_PROVISIONING_CRON_TOKEN}" \
  "${SUPABASE_URL}/functions/v1/reconcile-router-provisioning")

node -e '
  const result = JSON.parse(process.argv[1]);
  console.log(JSON.stringify({
    confirmed: result.confirmed?.length ?? 0,
    repaired: result.repaired?.length ?? 0,
    interventions: result.interventions?.length ?? 0,
  }));
' "$response"
