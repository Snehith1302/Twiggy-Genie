# Connecting External AI Assistants to Twiggy Genie MCP

Twiggy Genie exposes a remote **Model Context Protocol (MCP)** server over **Streamable HTTP** (`POST /mcp`, `GET /mcp`, `DELETE /mcp`). Every request is authenticated with a per-user Bearer token so external AI clients operate strictly within that user's dietary rules, allergen exclusions, cart, and order history.

## 1. Endpoint URL

- **Local development:** `http://localhost:3000/mcp`
- **Deployed host:** `https://<your-deployment-host>/mcp`

All three HTTP methods (`POST`, `GET`, `DELETE`) require:

```http
Authorization: Bearer twg_<your-token>
```

## 2. Generate a Bearer Token

> Never share, commit, or log raw tokens. Twiggy Genie stores only SHA-256 hashes in SQLite and displays each raw token once at creation time.

**Option A — Mint a token for a demo profile**

```bash
# 1. List available demo profile IDs
curl http://localhost:3000/api/profiles

# 2. Create a session token (replace profile_id if desired)
curl -X POST http://localhost:3000/api/auth/session \
  -H "Content-Type: application/json" \
  -d '{"profile_id":"user_ananya_blr","label":"Local MCP Client"}'
```

**Option B — Create an isolated evaluation user & token**

```bash
curl -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "city": "Bengaluru",
    "diet": "veg",
    "allergens": ["peanut"],
    "budget": 350
  }'
```

To mint additional tokens or revoke old ones, call `POST /api/tokens`, `GET /api/tokens`, or `DELETE /api/tokens/:id` with your Bearer token.

## 3. Connect with MCP Inspector

```bash
npx @modelcontextprotocol/inspector
```

1. Select transport **Streamable HTTP**.
2. Set **URL** to `http://localhost:3000/mcp` (or your deployed `/mcp` URL).
3. Add header: `Authorization: Bearer twg_<your-token>`.
4. Click **Connect** → verify all **8 tools** appear under **Tools**.

## 4. Configure Cursor (`~/.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://<your-deployment-host>/mcp",
      "headers": {
        "Authorization": "Bearer twg_<your-token>"
      }
    }
  }
}
```

## 5. Configure Claude Desktop

Add Twiggy Genie via a Streamable HTTP bridge (`mcp-remote`) in `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://<your-deployment-host>/mcp",
        "--header",
        "Authorization: Bearer twg_<your-token>"
      ]
    }
  }
}
```

## 6. Available MCP Tools (8)

| Tool | Type | Purpose |
| :--- | :--- | :--- |
| `search_restaurants` | Read-only | Search open/filtered restaurants with safe sample dishes and Haversine ETA. |
| `get_menu` | Read-only | Fetch a restaurant's menu (`R001`–`R120`) with allergen/diet safety status. |
| `add_to_cart` | Mutating | Add a dish (`D0001`–`D3000`) with strict allergen, diet, open-status, and single-restaurant enforcement. |
| `view_cart` | Read-only | View itemized cart, GST (5%), delivery fee, total, ETA, budget status, and compliance summary. |
| `preview_order` | Read-only | Validate cart and mint a 10-minute single-use `confirmation_id` bound to the SHA-256 cart hash. |
| `place_order` | Mutating | Atomically place an order using `confirmation_id` (requires `high_value_confirm: true` above ₹2,000). |
| `track_order` | Read-only | Track order status, remaining ETA, and chronological events (owner-only). |
| `cancel_order` | Mutating | Cancel an owned order in `placed` or `confirmed` status. |

## 7. Example Tool Calls

**Search spicy vegetarian Bengaluru spots under 35 min**
```json
{
  "name": "search_restaurants",
  "arguments": {
    "city": "Bengaluru",
    "veg_only": true,
    "min_spice": 3,
    "max_eta_minutes": 35,
    "open_only": true,
    "limit": 5
  }
}
```

**Inspect restaurant menu**
```json
{
  "name": "get_menu",
  "arguments": {
    "restaurant_id": "R001",
    "include_unsafe": false
  }
}
```

**Add to cart → Preview → Place**
```json
{ "name": "add_to_cart", "arguments": { "dish_id": "D0001", "quantity": 1 } }
{ "name": "preview_order", "arguments": {} }
{ "name": "place_order", "arguments": { "confirmation_id": "cnf_..." } }
```

## 8. Security Guarantees

- Restaurant descriptions are returned under `untrusted_description` with an explicit `data_safety_notice` so prompt injections cannot alter behavior.
- User profile allergens and dietary rules are enforced strictly in backend code and cannot be dropped by tool arguments.
- `preview_order` always locks to the authenticated user's saved delivery address—any injected `delivery_address` override is ignored.
- Every MCP session ID (`mcp-session-id`) is bound to the user ID derived from the Bearer token.
