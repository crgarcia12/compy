#!/usr/bin/env bash
# Provision an Azure AI Foundry project and deploy the judge models Compy expects.
# Idempotent on re-run for the account; deployments may need manual cleanup if
# you change versions.
#
# Usage:
#   az login
#   ./scripts/provision-foundry.sh <resource-group> <location> <foundry-name>
set -euo pipefail

RG="${1:-compy-rg}"
LOC="${2:-eastus2}"
NAME="${3:-compy-foundry-$RANDOM}"

DEPLOYMENTS=(
  "gpt-4o:gpt-4o:2024-11-20:GlobalStandard"
  "gpt-4o-mini:gpt-4o-mini:2024-07-18:GlobalStandard"
  "gpt-5-mini:gpt-5-mini:2025-08-07:GlobalStandard"
  "o3-mini:o3-mini:2025-01-31:GlobalStandard"
  "phi-4:Phi-4:7:GlobalStandard"
  "mistral-large-2407:Mistral-large-2407:1:GlobalStandard"
  "llama-3-3-70b-instruct:Llama-3.3-70B-Instruct:1:GlobalStandard"
  "cohere-command-r-plus:Cohere-command-r-plus-08-2024:1:GlobalStandard"
)

echo "› Resource group: $RG ($LOC)"
az group create -n "$RG" -l "$LOC" -o none

echo "› Creating AI Foundry (Cognitive Services kind=AIServices) account: $NAME"
az cognitiveservices account create \
  -g "$RG" -n "$NAME" -l "$LOC" \
  --kind AIServices --sku S0 \
  --custom-domain "$NAME" \
  --yes -o none

ENDPOINT=$(az cognitiveservices account show -g "$RG" -n "$NAME" --query 'properties.endpoint' -o tsv)
KEY=$(az cognitiveservices account keys list -g "$RG" -n "$NAME" --query 'key1' -o tsv)

for D in "${DEPLOYMENTS[@]}"; do
  IFS=':' read -r DEPNAME MODEL VERSION SKU <<<"$D"
  echo "› Deploying $DEPNAME ($MODEL v$VERSION, sku=$SKU)…"
  az cognitiveservices account deployment create \
    -g "$RG" -n "$NAME" \
    --deployment-name "$DEPNAME" \
    --model-name "$MODEL" \
    --model-version "$VERSION" \
    --model-format OpenAI \
    --sku-name "$SKU" --sku-capacity 1 \
    -o none || echo "  ! deployment $DEPNAME failed (model may not be available in $LOC) — skipping"
done

echo
echo "✓ Done. Set these on your deployment env:"
echo "AZURE_AI_FOUNDRY_ENDPOINT=$ENDPOINT"
echo "AZURE_AI_FOUNDRY_KEY=$KEY"
