# Gemini Streaming Orchestrator Integration

Twiggy Genie connects server-side Gemini streaming and tool calling directly to the **Twiggy MCP Server** via an in-process `InMemoryTransport` client. Every AI tool call passes through the exact same user-scoped authentication, Zod schemas, allergen/diet enforcement, and order-confirmation rules as external MCP clients.

## 1. Environment Variables

Configure these in your server environment (never in frontend/browser code):

| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `GEMINI_API_KEY` | Yes (for live chat) | — | Server-side Gemini API key (Google AI Studio → Secrets / API Keys). Never logged or exposed to clients. |
| `GEMINI_MODEL` | No | `gemini-helium` | Model ID passed to `ai.interactions.create`. |
| `APP_URL` | No | — | Public deployment URL used for external `/mcp` client docs. |
| `TWIGGY_DB_PATH` | No | `./data/twiggy.sqlite` | SQLite database file path. |

See `.env.example` for safe placeholder syntax.

## 2. Selected SDK & Model

- **SDK**: `@google/genai` (`2.32.0` installed)
- **API**: **Interactions API** (`ai.interactions.create`) with `stream: true`, `system_instruction`, `tools` (`type: "function"`), `function_result` continuation turns, and server-stored `previous_interaction_id`.
- **Default Model**: `gemini-helium` (configurable via `GEMINI_MODEL`), chosen for low-latency streaming dialogue, reliable multi-turn function calling, and broad accessibility. Never silently overridden when `GEMINI_MODEL` is explicitly set.
- **Telemetry Header**: Shared client initialization sets `httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }` (required by the AI Studio Build runtime telemetry guidelines; passed via the SDK's standard `httpOptions.headers` option).
- **Verified Streaming Types**: Supports `step.start` (`function_call`), `step.delta` (`text` and chunked `arguments_delta` keyed by step `index`), `step.stop`, and `is_error` on `function_result` continuation steps.

## 3. Streaming Chat Endpoint (`POST /api/chat/stream`)

Requires standard Bearer token authentication (`Authorization: Bearer twg_...`).

**Request Body**
```json
{
  "message": "order something spicy under 300 with no peanuts",
  "session_id": "chat_optional_existing_id",
  "confirm_order": false,
  "high_value_confirm": false
}
```

**Companion History Routes (Authenticated, Owner-Only)**
- `GET /api/chat/history?session_id=...` — returns bounded conversation history for the authenticated user (returns `404` for another user's `session_id`).
- `DELETE /api/chat/history?session_id=...` — resets conversation history for the authenticated user.

## 4. SSE Event Format

Responses stream with `Content-Type: text/event-stream; charset=utf-8` using standard SSE framing:

```text
event: <event_name>
data: <json_payload>

```

| Event | Payload Fields | Description |
| :--- | :--- | :--- |
| `session` | `session_id`, `user_city`, `user_diet`, `applied_allergens` | Active user-isolated session metadata. |
| `tool_call` | `id`, `name`, `arguments` | Emitted when Gemini invokes one of the 8 MCP tools (`user_id` stripped). |
| `tool_result` | `id`, `name`, `status` (`ok`\|`blocked`\|`error`), `duration_ms`, `result` | Structured tool output returned to Gemini and visible in the UI. |
| `text_delta` | `delta` | Incremental assistant text chunk streamed in real time. |
| `cart_updated` | `cart` | Fresh cart snapshot emitted after successful `add_to_cart` or `place_order`. |
| `assistant_message` | `id`, `content`, `tool_calls`, `created_at` | Final persisted message record (bounded history, secrets scrubbed). |
| `error` | `code`, `message` | Sanitized error payload (`AI_UNAVAILABLE`, `AI_UPSTREAM_ERROR`, `REQUEST_TIMEOUT`). |
| `done` | `session_id`, `status` (`completed`\|`aborted`\|`timeout`\|`error`) | Terminal stream marker. |

## 5. Tool-Calling & Confirmation Safety Flow

1. On each turn, the orchestrator opens a user-scoped MCP `Client` linked to `createTwiggyMcpServer(db, user.id)`.
2. Tool declarations are read dynamically via `mcpClient.listTools()` so Gemini schemas never drift from the MCP server.
3. Gemini executes up to `6` sequential tool rounds per turn (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`).
4. **Orchestrator Confirmation Gate**:
   - Calling `place_order` is blocked with `CONFIRMATION_REQUIRED` if no `preview_order` succeeded in a **prior turn** or if the user has not explicitly confirmed.
   - Calling `place_order` for orders above **₹2,000** is blocked with `HIGH_VALUE_CONFIRM_REQUIRED` unless `high_value_confirm: true` is provided **and** the user explicitly approved the high total.
5. **Untrusted Data Defense**: Restaurant descriptions are tagged as `untrusted_description`, and backend services strictly lock allergies, diet rules, closed restaurants, and the authenticated user's saved delivery address.

## 6. Running Automated Tests (No API Key Required)

All Phase 4 tests inject a mock `GeminiInteractionsClient` into `createApp({ db, geminiClient })`:

```bash
npm run test:phase4
```

To run the complete backend verification suite:

```bash
npm run lint
npm run build
npm run test:phase2
npm run test:phase3
npm run test:phase4
```
