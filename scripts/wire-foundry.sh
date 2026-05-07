#!/usr/bin/env bash
# Inject AI Foundry credentials into the live Liliput dev preview.
#
# Usage:
#   ./scripts/wire-foundry.sh <endpoint> <key> [deployments-csv]
#
# Examples:
#   ./scripts/wire-foundry.sh https://my-foundry.openai.azure.com/ KEY
#   ./scripts/wire-foundry.sh https://my-foundry.openai.azure.com/ KEY \
#       gpt-4o-mini,gpt-4o,phi-4
#
# What it does:
#   1. Creates/updates k8s secret `foundry` in the dev namespace with the
#      endpoint, key, and (optional) explicit deployments list.
#   2. Patches Deployment/app to read those vars from the secret.
#   3. Restarts the rollout and tails the new pod's logs to confirm.
set -euo pipefail

ENDPOINT="${1:?endpoint required}"
KEY="${2:?key required}"
DEPLOYMENTS="${3:-}"

NS="${LILIPUT_NS:-devx-crgarcia12-compy-liliput-task-382d9f4f}"

echo "› ns=$NS"

kubectl -n "$NS" create secret generic foundry \
  --from-literal=AZURE_AI_FOUNDRY_ENDPOINT="$ENDPOINT" \
  --from-literal=AZURE_AI_FOUNDRY_KEY="$KEY" \
  --from-literal=AZURE_AI_FOUNDRY_DEPLOYMENTS="$DEPLOYMENTS" \
  --dry-run=client -o yaml | kubectl apply -f -

# Patch the app container to consume the secret as env. envFrom is idempotent
# when re-applied with the same secretRef.
kubectl -n "$NS" patch deployment app --type=json -p='[
  {"op":"add","path":"/spec/template/spec/containers/0/envFrom","value":[{"secretRef":{"name":"foundry"}}]}
]' 2>/dev/null || \
kubectl -n "$NS" patch deployment app --type=json -p='[
  {"op":"replace","path":"/spec/template/spec/containers/0/envFrom","value":[{"secretRef":{"name":"foundry"}}]}
]'

kubectl -n "$NS" rollout restart deployment/app
kubectl -n "$NS" rollout status deployment/app --timeout=120s

echo
echo "› verifying /api/health from inside the new pod…"
POD=$(kubectl -n "$NS" get pod -l app=app -o jsonpath='{.items[0].metadata.name}')
kubectl -n "$NS" exec "$POD" -- node -e '
  const http = require("http");
  http.get("http://127.0.0.1:8080/api/health", r => {
    let b=""; r.on("data",c=>b+=c); r.on("end",()=>{ console.log(b); process.exit(0); });
  }).on("error", e => { console.error(e.message); process.exit(1); });
'
