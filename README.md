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

If `AZURE_AI_FOUNDRY_ENDPOINT` and `AZURE_AI_FOUNDRY_KEY` are not set the
backend falls back to a deterministic simulation so the UI is fully demoable
without spending tokens.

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
| GET    | `/api/presets` | Ready-to-run prompts & buckets                     |
| POST   | `/api/compare` | `{ question, buckets }` → counts + per-model rows  |

## Liliput compatibility

The frontend only uses **relative URLs** (`api/health`, `assets/x`, …) so the
dev-preview path prefix is preserved automatically and we never have to bake
`BASE_PATH` into the build. The server binds `0.0.0.0:$PORT`, serves at `/`,
and never emits absolute redirects — see `LILIPUT_DEPLOY_CONTRACT.md`.
