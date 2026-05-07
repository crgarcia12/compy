# 🐙 Compy

Compare what different LLMs *actually pick* when forced to choose. Ask one
question — for example "what cloud do you recommend to host PostgreSQL?" —
and Compy fans the question out to every model deployed in your
**Azure AI Foundry** project, classifies each answer into one of the
allowed buckets, and renders side-by-side bar + pie charts of the consensus.

![screenshot placeholder](specs/docs/screenshot.txt)

## How it works

```
Browser ──► Express (this repo) ──► Azure AI Foundry deployments
                │                       (gpt-4o, gpt-4o-mini, phi-4,
                │                        mistral-large, llama-3.3-70b,
                ▼                        cohere-command-r-plus, …)
            classify by alias ──► aggregate ──► Chart.js (bar + pie)
```

If no Foundry credentials are configured the backend falls back to a
deterministic simulation so the UI is fully demoable without spending tokens.

Two auth modes are supported (use whichever your subscription allows):

| Mode | Required env vars |
|------|-------------------|
| API key | `AZURE_AI_FOUNDRY_ENDPOINT`, `AZURE_AI_FOUNDRY_KEY` |
| Service principal (AAD) | `AZURE_AI_FOUNDRY_ENDPOINT`, `AZURE_AI_FOUNDRY_TENANT_ID`, `AZURE_AI_FOUNDRY_CLIENT_ID`, `AZURE_AI_FOUNDRY_CLIENT_SECRET` |

The service-principal path is required when your Azure policy disables local
keys on Cognitive Services accounts. The SP must hold the **Cognitive Services
User** role (or **Azure AI Developer**) on the Foundry account; the app
requests tokens from `https://cognitiveservices.azure.com/.default` via the
client-credentials flow and caches them until expiry.

## Run locally

```bash
npm install
npm test          # 10 unit + integration tests
npm start         # http://localhost:8080
```

## Deploy AI Foundry + models

```bash
az login
./scripts/provision-foundry.sh <resource-group> <location> <foundry-name>
# Prints AZURE_AI_FOUNDRY_ENDPOINT and AZURE_AI_FOUNDRY_KEY when done.
```

Set those two vars on your deployment and Compy automatically switches
from simulation to real model calls.

## Endpoints

| Method | Path           | Purpose                                            |
|--------|----------------|----------------------------------------------------|
| GET    | `/`            | Single-page UI                                     |
| GET    | `/api/health`  | `{ ok, foundry }`                                  |
| GET    | `/api/judges`  | Roster of judge models                             |
| GET    | `/api/history` | List of recent questions (server-side cache, LRU 50) |
| GET    | `/api/history/:id` | Full cached comparison (counts, rows, prompt) |
| POST   | `/api/compare` | `{ question, buckets }` → counts + per-model rows + cache id |

## History cache

Every successful `/api/compare` is stored in a flat-file JSON cache at
`data/history.json` (override with `COMPY_HISTORY_PATH`). The right-hand
**History** panel in the UI lists the last 50 questions; clicking one
re-renders charts and per-model answers from the cache without spending
new tokens. Cache is global, single-tenant, and LRU-bounded at 50 entries.

## Liliput compatibility

The frontend only uses **relative URLs** (`api/health`, `assets/x`, …) so the
dev-preview path prefix is preserved automatically and we never have to bake
`BASE_PATH` into the build. The server binds `0.0.0.0:$PORT`, serves at `/`,
and never emits absolute redirects — see `LILIPUT_DEPLOY_CONTRACT.md`.
