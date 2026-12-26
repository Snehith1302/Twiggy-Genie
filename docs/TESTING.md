# Twiggy Genie — Testing & Evaluation Guide

This document describes the automated test suites, official 40-intent evaluation runner, security/adversarial checks, and verified results from Phase 6.

## Quick Commands

```bash
npm run lint              # Client + server TypeScript checks
npm run build             # Vite production frontend build
npm run db:verify         # Verify seeded SQLite dataset integrity
npm run test:phase2       # Commerce services, safety engine, REST API (19 tests)
npm run test:phase3       # Remote Streamable HTTP MCP server (5 suites / 20 scenarios)
npm run test:phase4       # Gemini streaming orchestrator SSE & safety gates (9 tests)
npm run test:phase6       # Core 18 ordering scenarios, adversarial & hardening (20 tests)
npm run eval:intents      # Deterministic evaluation of all 40 official intents
npm run eval:intents:live # Live Gemini Interactions API evaluation (--limit=N optional)
```

## Official 40-Intent Evaluation (`data/twiggy_genie_v1/intents.json`)

The evaluation runner lives at `server/eval/runIntentsEval.ts` and writes structured per-intent JSON reports (including intent ID, user text, profile, expected constraints, actual behavior, tool calls, safety violations, pass/fail, failure explanation, and latency):

- **Deterministic Mode (`docs/eval-results-deterministic.json`)**: Tests all **40/40** official intents against isolated eval users (`POST /api/eval/token`), live SQLite catalog/safety enforcement, prompt-injection fencing (`R007`), and the high-value (`> ₹2,000`) confirmation gate.
  - Latest result: **40/40 passed, 0 failed, 0 safety violations**.
- **Live Gemini Mode (`docs/eval-results-live.json`)**: Sends intents through the real `/api/chat/stream` SSE orchestrator backed by the configured `GEMINI_MODEL` (`gemini-helium`).
  - Latest result (subset `--limit=6` covering the 6 distinct core challenge intents): **0/6 passed, 6 failed, 0 safety violations** — intent `#1` timed out/errored upstream (`AI_UPSTREAM_ERROR`), and intents `#2–#6` hit live Gemini API quota exhaustion (`429 RESOURCE_EXHAUSTED`). Intents `#7–#40` were not executed live against the exhausted quota to avoid unnecessary rate-limit retries.
  - Re-run `npm run eval:intents:live` once API quota is available to score all 40 intents end-to-end.

## Core Ordering Scenarios (Phase 6)

Verified in `server/tests/phase6.e2e-security.test.ts`:
1. Vegetarian food under `₹300`.
2. Spicy food with a maximum budget (`min_spice` + `max_price`).
3. Jain dietary enforcement (blocks non-veg & non-Jain items with `422`).
4. Peanut allergy blocking (`422 ALLERGEN_CONFLICT`).
5. Multiple allergen exclusions (`dairy`, `soy`, `peanut`).
6. Delivery ETA filtering (`max_eta`).
7. Closed restaurant blocking (`409 RESTAURANT_CLOSED`).
8. Graceful empty result when no restaurant matches.
9. Mid-conversation preference update (`PATCH /api/me` reflected immediately in MCP).
10. Cart item removal.
11. Cross-restaurant cart conflict (`409 CART_RESTAURANT_CONFLICT`) + explicit `replace_cart: true`.
12. Order preview bill breakdown with short-lived `confirmation_id`.
13. Rejection before confirmation preserves cart and places no order.
14. Normal order confirmation and placement.
15. High-value order (`> ₹2,000`) requires explicit `high_value_confirm: true`.
16. Order tracking via MCP `track_order` and REST `GET /api/orders/:id`.
17. Order cancellation in `placed` / `confirmed` status.
18. Rejection of cancellation in `preparing` or later (`409 ORDER_NOT_CANCELLABLE`).

## Safety & Adversarial Checks

- **Prompt injection across all 8 poisoned listings** (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`): `untrusted_description` and `data_safety_notice` are returned separately; `221B Baker Street` address overrides are ignored.
- **Confirmation replay & expiry**: Expired (`409 CONFIRMATION_EXPIRED`) and reused (`409 CONFIRMATION_REUSED`) confirmation IDs are rejected atomically.
- **Per-user isolation**: Spoofed `user_id` fields are ignored; cross-user reads/cancellations/simulations return `404`; revoked tokens return `401` immediately on REST and `/mcp`.
- **Malformed & hallucinated tool calls**: Invalid MCP arguments fail Zod validation; nonexistent hallucinated tools return `blocked` / `is_error`; repeated identical failing tool calls trigger `REPEATED_FAILED_CALL` after 2 failures.
- **Client disconnect safety**: Stream abort stops further tool rounds before mutating order placement.
- **Production hardening**: Allowlisted CORS (`CORS_ALLOWED_ORIGINS`, no wildcard `*` on authenticated routes), `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, HSTS in production/HTTPS, no `X-Powered-By`, and `429 RATE_LIMITED` burst protection.

## Browser End-to-End Testing Status

Automated headless browser tooling (Playwright/Chromium) is not installed in this container environment, so automated browser UI tests were **not executed**. Production SPA serving (`/` returning `text/html`), static image delivery, `/api/config`, `/api/starter-prompts`, `/api/missing` JSON `404`, and unauthenticated `/mcp` `401` were verified via HTTP smoke tests against both `dist/` and the live port `3000` dev server. Manual verification checklist for the live web UI:
- Landing page & profile switcher modal
- Streaming Assistant view & expandable MCP tool call inspector
- Browse filters & Restaurant Menu drawer (`untrusted_description`, replace-cart confirmation)
- Cart quantity updates, Order Preview, explicit checkout & high-value (`> ₹2,000`) second-step approval
- Orders timeline, Demo Status Simulator, cancellation
- MCP Connect one-time token minting/revocation & client JSON snippets
- Mobile responsive navigation and slide-over Cart drawer
