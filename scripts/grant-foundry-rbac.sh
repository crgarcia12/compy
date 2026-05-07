#!/usr/bin/env bash
# Grant the application's service principal the data-plane role required to
# call non-OpenAI ("MaaS" / Models-as-a-Service) deployments on an Azure AI
# Foundry account.
#
# Symptoms this fixes:
#   ⚠ HTTP 401: PermissionDenied — the principal `<sp-object-id>` lacks the
#   required data action `Microsoft.CognitiveServices/accounts/MaaS/
#   chat/completions/action`
#
# Why this happens:
#   The SP already has "Cognitive Services OpenAI User", which only covers the
#   /openai/* data plane (gpt-*, o*). Non-OpenAI deployments (Llama, DeepSeek,
#   Mistral, Cohere, Grok, Phi-4, …) are served via the /models endpoint and
#   require a role whose data actions include `Microsoft.CognitiveServices/*`,
#   such as "Cognitive Services User" or "Azure AI User".
#
# Requires: an Azure principal with **Owner** on the Foundry account (the
# Liliput agent identity is Contributor and CANNOT assign roles — you must run
# this from a developer / operator login).
#
# Usage:
#   az login
#   ./scripts/grant-foundry-rbac.sh <sp-object-id> [resource-group] [account-name]
set -euo pipefail

SP="${1:?service principal object id required (e.g. 7e61fe13-474c-4809-a7dc-09a93097215b)}"
RG="${2:-compy-foundry-rg}"
NAME="${3:-compy-foundry-ercqwl}"

SUB=$(az account show --query id -o tsv)
SCOPE="/subscriptions/$SUB/resourceGroups/$RG/providers/Microsoft.CognitiveServices/accounts/$NAME"

echo "› Granting 'Cognitive Services User' to $SP at $SCOPE"
az role assignment create \
  --assignee-object-id "$SP" \
  --assignee-principal-type ServicePrincipal \
  --role "Cognitive Services User" \
  --scope "$SCOPE" \
  -o table

echo
echo "✓ Done. Restart the app pod (or wait ~5 min for AAD token cache to expire)"
echo "  to pick up the new permission."
