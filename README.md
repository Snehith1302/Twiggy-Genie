# Twiggy Genie — Order Food from Any AI Assistant, over MCP

Twiggy Genie is a full-stack food-commerce platform combining a deterministic commerce REST API, a remote **Streamable HTTP MCP Server** (`/mcp`), a **Gemini Interactions API** streaming chat orchestrator (`/api/chat/stream`), and an editorial React web application.

Built for **India AI Open, Round 2 — AI Engineer (Build)** using the official `twiggy_genie_v1` dataset (120 restaurants, 3,000 dishes, 6 Indian cities, 40 evaluation intents).

## Key Features

- **Deterministic Safety Engine**: Server-side enforcement of dietary rules (`veg`, `egg`, `nonveg`, `jain`), all 7 allergen exclusions (`dairy`, `gluten`, `soy`, `peanut`, `tree_nut`, `egg`, `shellfish`), closed-restaurant blocking (`is_open = false`), and single-restaurant cart constraints.
- **Two-Step Order Confirmation & High-Value Gate**: Every order requires a short-lived `confirmation_id` from `preview_order` tied to a SHA-256 cart hash. Orders above `₹2,000` enforce an explicit second approval (`high_value_confirm: true`).
- **Prompt Injection Fencing**: Restaurant descriptions (including the 8 poisoned dataset entries) are isolated as `untrusted_description` with `data_safety_notice`; delivery address overrides and auto-order instructions are ignored.
- **Remote Streamable HTTP MCP Server (`/mcp`)**: Built with `@modelcontextprotocol/sdk`, authenticated per user with SHA-256-hashed `twg_...` Bearer tokens, session-isolated, and exposing all 8 exact tools:
  `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
- **Editorial Web Application**: Split-screen streaming Assistant view with visible MCP tool call inspector, Browse catalog with multi-facet filters, Restaurant Menu drawer, live Cart & checkout flow, Orders timeline with clearly labeled **Demo Status Simulator**, and **MCP Connect** setup for Cursor, Claude Desktop (`mcp-remote`), and MCP Inspector.

## Architecture

```text
React + Vite Frontend (src/)
   ├── AssistantView (SSE streaming + ToolCallCard + live CartPanel)
   ├── BrowseView + RestaurantMenuDrawer
   ├── OrdersView (timeline + cancel + Demo Status Simulator)
   └── McpConnectView (Bearer tokens + 8-tool directory + client configs)
            │
            ▼ (Single-origin Express server — server/index.ts & server/app.ts)
   ├── REST Commerce & Auth API (/api/*) ──┐
   ├── SSE Chat Orchestrator (/api/chat/stream)
   │       └── Gemini Interactions API (gemini-helium)
   │       └── In-process MCP Client (InMemoryTransport) ──┤
   └── Remote MCP Server (/mcp, Streamable HTTP) ──────────┤
                                                           ▼
                                          Shared Services + Safety Engine
                                                           ▼
                                        SQLite (WAL, foreign_keys=ON)
```

## Quick Start

```bash
npm install
npm run db:seed       # Optional — server also seeds idempotently on boot
npm run db:verify     # Confirm 120 restaurants, 3,000 dishes, WAL mode
npm run dev           # Single-origin dev server on http://localhost:3000
```

Production build & start:

```bash
npm run build
npm run start
```

Configure `GEMINI_API_KEY` (and optional overrides from `.env.example`) via environment secrets to enable live AI chat. Browse, Cart, Orders, and MCP Connect operate fully even without an LLM key.

## Verification & Evaluation Results (Phase 6)

| Suite / Check | Result | Notes |
| --- | --- | --- |
| `npm run lint` | Passed | Client + server TypeScript checks (`0` errors) |
| `npm run build` | Passed | Vite production bundle compiled cleanly |
| `npm run test:phase2` | **19/19 passed** | Commerce services, safety engine, REST API |
| `npm run test:phase3` | **5/5 suites passed** | 20 MCP Streamable HTTP scenarios |
| `npm run test:phase4` | **9/9 passed** | Gemini orchestrator SSE, safety gates, config |
| `npm run test:phase6` | **20/20 passed** | 18 core ordering scenarios, adversarial, CORS, rate limit |
| `npm run eval:intents` | **40/40 passed** | Deterministic 40-intent eval (`0` safety violations) |
| `npm run eval:intents:live -- --limit=6` | **0/6 passed** | Upstream `AI_UPSTREAM_ERROR` (#1) & live `429` quota exhaustion (#2–#6); `0` safety violations |
| Automated browser E2E | Not executed | Playwright/Chromium unavailable in container |

Detailed reports: [docs/TESTING.md](docs/TESTING.md), [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md), [docs/MCP_CONNECT.md](docs/MCP_CONNECT.md), [docs/GEMINI_INTEGRATION.md](docs/GEMINI_INTEGRATION.md).

## AI Usage Log

- Architecture planning, TypeScript/React/Express implementation, SQLite schema/seed, MCP server integration, Gemini Interactions API orchestrator wiring, automated test suites, and documentation were authored collaboratively with AI coding assistance and verified directly against the official `twiggy_genie_v1` dataset, TypeScript compiler, Vite build, and Node test runner.
- No live Gemini evaluation results were fabricated: `docs/eval-results-live.json` records the actual upstream timeout and `429 RESOURCE_EXHAUSTED` responses returned by the configured API key during Phase 6.
