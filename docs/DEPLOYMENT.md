# Twiggy Genie — Deployment & Operations Guide

Twiggy Genie runs as a single-origin Node.js + Express application serving the built React/Vite frontend (`dist/`), REST API (`/api/*`), Server-Sent Events chat orchestrator (`/api/chat/stream`), and remote Streamable HTTP MCP server (`/mcp`).

## Recommended Platform: Render (Web Service + Persistent Disk)

Why Render is the recommended host for Twiggy Genie:
- **Persistent disk storage**: Native SSD volumes mount cleanly at `/var/data` so SQLite WAL files survive redeploys and restarts (`TWIGGY_DB_PATH=/var/data/twiggy.sqlite`).
- **Single-instance long-running Express process**: Supports stateful Streamable HTTP MCP sessions (`mcp-session-id`) and in-memory rate limiting without serverless cold-start or idle teardown issues.
- **Unbuffered SSE & Streamable HTTP**: Streams `/api/chat/stream` and `/mcp` over managed HTTPS/TLS (`X-Accel-Buffering: no` already set by the server).
- **Zero-config Blueprint**: Ready-to-use `render.yaml` lives at the repository root with zero secrets committed.

Alternative single-instance hosts with persistent volumes (Fly.io with `fly volumes`, Railway with a Volume mount, or a VPS with Caddy/Nginx) work identically using the same build/start commands and environment variables.

---

## Step-by-Step Deployment on Render

### 1. Create the Service
Option A (**Blueprint — Recommended**):
1. Push this repository to GitHub (verify `.env` and `data/*.sqlite*` are excluded by `.gitignore`).
2. In Render Dashboard, click **New → Blueprint** and select your repository.
3. Render reads `render.yaml` automatically (`plan: starter`, `numInstances: 1`, `region: singapore`, 1 GB disk at `/var/data`).

Option B (**Manual Web Service**):
- **Runtime**: Node
- **Instances**: `1` (required for SQLite + stateful MCP sessions)
- **Build Command**: `npm install && npm run build`
  *(Do **not** pass `--omit=dev`, because `npm start` executes `tsx server/index.ts`.)*
- **Start Command**: `npm start` (`NODE_ENV=production tsx server/index.ts`)
- **Health Check Path**: `/health`
- **Persistent Disk**: Name `twiggy-sqlite-data`, Mount Path `/var/data`, Size `1 GB`

### 2. Configure Environment Variables & Secrets
Set the secret values marked `sync: false` in **Render → Environment** (never commit them to git):

| Variable | Required | Value / Default | Secret? | Purpose |
| --- | --- | --- | --- | --- |
| `NODE_ENV` | Yes | `production` | No | Enables static `dist/` serving, HSTS, and disables Vite dev middleware. |
| `PORT` | Yes | `3000` (or platform-injected) | No | HTTP port bound on `0.0.0.0`. |
| `TWIGGY_DB_PATH` | Yes | `/var/data/twiggy.sqlite` | No | SQLite database path on the persistent disk. |
| `GEMINI_API_KEY` | For live AI chat | *(set in Render Secrets)* | **Yes** | Server-side Gemini API key; never exposed to client. |
| `GEMINI_MODEL` | No | `gemini-helium` | No | Interactions API model used by `/api/chat/stream`. |
| `APP_URL` | Recommended | `https://<your-service>.onrender.com` | No | Canonical public origin returned in `/api/config` and MCP Connect snippets. |
| `CORS_ALLOWED_ORIGINS` | No | `""` (same-origin only) | No | Comma-separated trusted `https://` origins. Wildcard `*` is never emitted on authenticated routes. |
| `MCP_SESSION_TTL_MS` | No | `1800000` (30 min) | No | Idle timeout before inactive remote MCP sessions are reaped. |
| `MCP_MAX_SESSIONS` | No | `200` | No | Maximum concurrent active remote Streamable HTTP MCP sessions. |
| `RATE_LIMIT_ENABLED` | No | `true` | No | Keeps sliding-window rate limits active on auth, eval, token minting, chat, and `/mcp`. |

### 3. Database Initialization & Idempotent Seeding
On every startup, `server/index.ts`:
1. Creates parent directories if missing and opens `TWIGGY_DB_PATH` in SQLite **WAL mode** with `foreign_keys = ON`, `synchronous = NORMAL`, and `busy_timeout = 5000`.
2. Applies the schema idempotently (`CREATE TABLE IF NOT EXISTS ...`).
3. Seeds `data/twiggy_genie_v1/` (`120` restaurants, `3,000` dishes, `6` demo profiles) idempotently using `INSERT OR IGNORE` / upserts — existing carts, orders, tokens, and chat sessions are preserved across restarts and redeploys.

### 4. Health Check URL
- Endpoint: `GET https://<your-service>.onrender.com/health`
- Healthy response (`200 OK`):
  ```json
  {
    "status": "ok",
    "phase": 7,
    "environment": "production",
    "database": { "restaurants": 120, "dishes": 3000, "journal_mode": "wal" },
    "mcp_status": "ready",
    "mcp_endpoint": "/mcp",
    "ai_configured": true
  }
  ```

### 5. Post-Deploy Live Verification Checklist
Run against your real public `https://<your-service>.onrender.com` URL:
1. `GET /` returns `200 text/html` and loads the editorial React app.
2. `GET /health` returns `200` with `environment: "production"`, `restaurants: 120`, `dishes: 3000`, `journal_mode: "wal"`.
3. `GET /api/config` returns `mcp_url` pointing to `https://<your-service>.onrender.com/mcp` with no secret values.
4. `GET /api/starter-prompts` returns starter prompts from `intents.json`.
5. `POST /api/auth/session` mints a session token and `GET /api/me` returns the active profile.
6. `GET /api/restaurants?city=Bengaluru&open_only=true` returns open restaurants.
7. `POST /api/cart/items` and `GET /api/cart` persist items cleanly.
8. `POST /mcp` without a token returns `401`; with a valid Bearer token completes MCP `initialize` and `tools/list` (all 8 tools).
9. `POST /api/chat/stream` streams SSE events (verify when `GEMINI_API_KEY` quota is available).
10. Restart the service from Render Dashboard and confirm the previously created cart item / token still exist on `/var/data/twiggy.sqlite`.

### 6. Rollback Procedure
1. In **Render → Events**, locate the last known healthy deploy.
2. Click **Rollback to this deploy** (re-activates the previous container image while preserving `/var/data/twiggy.sqlite`).
3. Verify `GET /health` returns `200` and run a quick `POST /mcp` check.
4. Because database migrations are additive/idempotent, rolling back code does not wipe existing orders or tokens. For catastrophic SQLite corruption, restore from the latest Render persistent disk snapshot in **Disks → Snapshots**.

---

## Security & Scaling Notes
- **Never commit secrets or real Bearer tokens**: `.gitignore` excludes `.env*` (keeping `.env.example`) and `data/*.sqlite*`.
- **Single-instance design**: In-memory rate limits and remote Streamable HTTP MCP sessions live in process memory; SQLite WAL is single-writer. For multi-replica scaling, migrate sessions/rate limits to Redis and storage to PostgreSQL.
- **Evaluation endpoint (`POST /api/eval/token`)**: Enabled by default for automated challenge grading and protected by rate limiting.
