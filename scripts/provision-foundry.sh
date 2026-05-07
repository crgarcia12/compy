#!/usr/bin/env bash
# Provision an Azure AI Foundry project and deploy the judge models Compy expects.
# Idempotent: deployments that already exist are skipped on re-run.
#
# Usage:
#   az login
#   ./scripts/provision-foundry.sh <resource-group> <location> <foundry-name>
set -euo pipefail

RG="${1:-compy-rg}"
LOC="${2:-eastus2}"
NAME="${3:-compy-foundry-$RANDOM}"

# Format: deployment-name:model-name:model-version:sku:format
# format = OpenAI | Microsoft | MistralAI | Meta | Cohere
DEPLOYMENTS=(
  "gpt-4o:gpt-4o:2024-11-20:GlobalStandard:OpenAI"
  "gpt-4o-mini:gpt-4o-mini:2024-07-18:GlobalStandard:OpenAI"
  "gpt-5-mini:gpt-5-mini:2025-08-07:GlobalStandard:OpenAI"
  "o3-mini:o3-mini:2025-01-31:GlobalStandard:OpenAI"
  "phi-4:Phi-4:7:GlobalStandard:Microsoft"
  "mistral-large-2411:Mistral-Large-2411:2:GlobalStandard:MistralAI"
  "llama-3.3-70b-instruct:Llama-3.3-70B-Instruct:1:GlobalStandard:Meta"
  "cohere-command-r-plus-08-2024:Cohere-command-r-plus-08-2024:1:GlobalStandard:Cohere"
)

echo "› Resource group: $RG ($LOC)"
az group create -n "$RG" -l "$LOC" -o none

if az cognitiveservices account show -g "$RG" -n "$NAME" -o none 2>/dev/null; then
  echo "› AI Foundry account $NAME already exists — reusing."
else
  echo "› Creating AI Foundry (Cognitive Services kind=AIServices) account: $NAME"
  az cognitiveservices account create \
    -g "$RG" -n "$NAME" -l "$LOC" \
    --kind AIServices --sku S0 \
    --custom-domain "$NAME" \
    --yes -o none
fi

ENDPOINT=$(az cognitiveservices account show -g "$RG" -n "$NAME" --query 'properties.endpoint' -o tsv)
KEY=$(az cognitiveservices account keys list -g "$RG" -n "$NAME" --query 'key1' -o tsv 2>/dev/null || echo "")

for D in "${DEPLOYMENTS[@]}"; do
  IFS=':' read -r DEPNAME MODEL VERSION SKU FORMAT <<<"$D"
  if az cognitiveservices account deployment show \
        -g "$RG" -n "$NAME" --deployment-name "$DEPNAME" -o none 2>/dev/null; then
    echo "› $DEPNAME already deployed — skip."
    continue
  fi
  echo "› Deploying $DEPNAME ($MODEL v$VERSION, format=$FORMAT, sku=$SKU)…"
  az cognitiveservices account deployment create \
    -g "$RG" -n "$NAME" \
    --deployment-name "$DEPNAME" \
    --model-name "$MODEL" \
    --model-version "$VERSION" \
    --model-format "$FORMAT" \
    --sku-name "$SKU" --sku-capacity 1 \
    -o none || echo "  ! deployment $DEPNAME failed (model may not be available in $LOC) — skipping"
done

echo
echo "✓ Done. Set these on your deployment env:"
echo "AZURE_AI_FOUNDRY_ENDPOINT=$ENDPOINT"
[ -n "$KEY" ] && echo "AZURE_AI_FOUNDRY_KEY=$KEY"
