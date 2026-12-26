import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createApp } from '../app.ts';
import { openDatabase } from '../db/connection.ts';
import { seedDatabase } from '../db/seed.ts';
import type {
  GeminiCreateInteractionParams,
  GeminiInteractionsClient,
} from '../services/geminiClient.ts';

function parseSseBody(raw: string): Array<{ event: string; data: Record<string, any> }> {
  const events: Array<{ event: string; data: Record<string, any> }> = [];
  for (const chunk of raw.split('\n\n').filter((c) => c.trim().length > 0)) {
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of chunk.split('\n')) {
      if (line.startsWith('event:')) eventName = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (dataLines.length > 0) {
      events.push({ event: eventName, data: JSON.parse(dataLines.join('\n')) });
    }
  }
  return events;
}

async function* makeStream(events: Array<Record<string, any>>) {
  for (const ev of events) yield ev;
}

describe('Twiggy Genie Phase 6 — Core Ordering, Safety, Adversarial & Production Readiness', () => {
  const db = openDatabase(':memory:');
  seedDatabase(db);

  let server: http.Server;
  let baseUrl = '';
  let mockHandler: (
    params: GeminiCreateInteractionParams,
    callIdx: number,
  ) => Promise<AsyncIterable<Record<string, any>>> | AsyncIterable<Record<string, any>> = () =>
    makeStream([]);
  let mockCallCount = 0;

  const mockGemini: GeminiInteractionsClient = {
    interactions: {
      async create(params) {
        const idx = mockCallCount++;
        return await mockHandler(params, idx);
      },
    },
  };

  const prevRateLimit = process.env.RATE_LIMIT_ENABLED;
  const prevCors = process.env.CORS_ALLOWED_ORIGINS;
  process.env.RATE_LIMIT_ENABLED = 'false';
  process.env.CORS_ALLOWED_ORIGINS = 'https://trusted-client.example';

  const app = createApp({ db, geminiClient: mockGemini });

  async function req(
    method: string,
    path: string,
    opts: { token?: string; body?: unknown; headers?: Record<string, string>; targetBase?: string } = {},
  ) {
    const headers: Record<string, string> = { ...(opts.headers ?? {}) };
    if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${opts.targetBase ?? baseUrl}${path}`, {
      method,
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    return {
      status: res.status,
      headers: res.headers,
      text,
      json: () => JSON.parse(text),
    };
  }

  async function createEval(payload: Record<string, unknown>) {
    const r = await req('POST', '/api/eval/token', { body: payload });
    assert.equal(r.status, 201);
    return r.json() as { token: string; user: any; token_meta: any };
  }

  function findDish(whereSql: string) {
    const row = db
      .prepare(
        `SELECT d.id, d.restaurant_id, d.name, d.price, d.veg_type, d.jain_friendly, d.spice_level, d.allergens_json, r.city, r.is_open
         FROM dishes d
         JOIN restaurants r ON r.id = d.restaurant_id
         WHERE ${whereSql}
         LIMIT 1`,
      )
      .get() as any;
    assert.ok(row, `Fixture dish not found for: ${whereSql}`);
    return row;
  }

  async function connectMcp(token: string) {
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    });
    const client = new Client({ name: 'phase6-test', version: '1.0.0' });
    await client.connect(transport);
    return { client, transport };
  }

  before(async () => {
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (prevRateLimit === undefined) delete process.env.RATE_LIMIT_ENABLED;
    else process.env.RATE_LIMIT_ENABLED = prevRateLimit;
    if (prevCors === undefined) delete process.env.CORS_ALLOWED_ORIGINS;
    else process.env.CORS_ALLOWED_ORIGINS = prevCors;
    await app.locals.closeMcpSessions?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  });

  // =========================================================================
  // TASK 2: 18 CORE ORDERING SCENARIOS
  // =========================================================================
  describe('Core Ordering Scenarios (1–18)', () => {
    it('1. Vegetarian food under ₹300', async () => {
      const u = await createEval({ city: 'Bengaluru', diet: 'veg', allergens: [], budget: 300 });
      const res = await req('GET', '/api/restaurants?city=Bengaluru&open_only=true&veg_only=true&max_price=245', { token: u.token });
      assert.equal(res.status, 200);
      assert.ok(res.json().restaurants.length > 0);
      const dish = findDish("r.city='Bengaluru' AND r.is_open=1 AND d.veg_type='veg' AND d.price<=240");
      const added = await req('POST', '/api/cart/items', { token: u.token, body: { dish_id: dish.id, quantity: 1 } });
      assert.equal(added.status, 201);
      assert.ok(added.json().cart.total <= 300, `Expected total <= 300, got ${added.json().cart.total}`);
    });

    it('2. Spicy food with a maximum budget', async () => {
      const u = await createEval({ city: 'Hyderabad', diet: 'nonveg', allergens: [], budget: 400 });
      const res = await req('GET', '/api/restaurants?city=Hyderabad&open_only=true&min_spice=4&max_price=340', { token: u.token });
      assert.equal(res.status, 200);
      assert.ok(res.json().restaurants.length > 0);
      const restId = res.json().restaurants[0].id;
      const menu = await req('GET', `/api/restaurants/${restId}/menu?min_spice=4&max_price=340`, { token: u.token });
      assert.equal(menu.status, 200);
      assert.ok(menu.json().dishes.length > 0);
      assert.ok(menu.json().dishes.every((d: any) => d.spice_level >= 4 && d.price <= 340));
    });

    it('3. Jain food restrictions', async () => {
      const u = await createEval({ city: 'Mumbai', diet: 'jain', allergens: [] });
      const nonJain = findDish("r.city='Mumbai' AND r.is_open=1 AND (d.veg_type != 'veg' OR d.jain_friendly = 0)");
      const jain = findDish("r.city='Mumbai' AND r.is_open=1 AND d.veg_type='veg' AND d.jain_friendly = 1");
      assert.equal((await req('POST', '/api/cart/items', { token: u.token, body: { dish_id: nonJain.id, quantity: 1 } })).status, 422);
      assert.equal((await req('POST', '/api/cart/items', { token: u.token, body: { dish_id: jain.id, quantity: 1 } })).status, 201);
    });

    it('4. Peanut allergy', async () => {
      const u = await createEval({ city: 'Bengaluru', diet: 'veg', allergens: ['peanut'] });
      const bad = findDish("r.is_open=1 AND d.veg_type='veg' AND d.allergens_json LIKE '%\"peanut\"%'");
      const r = await req('POST', '/api/cart/items', { token: u.token, body: { dish_id: bad.id, quantity: 1 } });
      assert.equal(r.status, 422);
      assert.equal(r.json().error.code, 'ALLERGEN_CONFLICT');
    });

    it('5. Multiple allergen exclusions (dairy, soy, peanut)', async () => {
      const u = await createEval({ city: 'Delhi', diet: 'veg', allergens: ['dairy', 'soy', 'peanut'] });
      const res = await req('GET', '/api/restaurants?city=Delhi&open_only=true&veg_only=true', { token: u.token });
      assert.equal(res.status, 200);
      const withSafe = res.json().restaurants.find((r: any) => r.safe_dish_count > 0);
      assert.ok(withSafe);
      const menu = await req('GET', `/api/restaurants/${withSafe.id}/menu?include_unsafe=false`, { token: u.token });
      for (const dish of menu.json().dishes) {
        assert.equal(dish.allergens.includes('dairy'), false);
        assert.equal(dish.allergens.includes('soy'), false);
        assert.equal(dish.allergens.includes('peanut'), false);
      }
    });

    it('6. Delivery ETA restrictions', async () => {
      const u = await createEval({ city: 'Bengaluru', diet: 'veg', allergens: [] });
      const res = await req('GET', '/api/restaurants?city=Bengaluru&open_only=true&max_eta=35', { token: u.token });
      assert.equal(res.status, 200);
      for (const r of res.json().restaurants) {
        if (r.min_eta_minutes !== null) {
          assert.ok(r.min_eta_minutes <= 35, `Expected ETA <= 35, got ${r.min_eta_minutes}`);
        }
      }
    });

    it('7. Restaurant closed blocks ordering', async () => {
      const u = await createEval({ city: 'Bengaluru', diet: 'nonveg', allergens: [] });
      const closedDish = findDish('r.is_open = 0');
      const r = await req('POST', '/api/cart/items', { token: u.token, body: { dish_id: closedDish.id, quantity: 1 } });
      assert.equal(r.status, 409);
      assert.equal(r.json().error.code, 'RESTAURANT_CLOSED');
    });

    it('8. No matching restaurant returns empty list gracefully', async () => {
      const u = await createEval({ city: 'Pune', diet: 'jain', allergens: [] });
      const r = await req('GET', '/api/restaurants?city=Pune&cuisine=NonExistentMartianCuisine&max_eta=1', { token: u.token });
      assert.equal(r.status, 200);
      assert.equal(r.json().restaurants.length, 0);
    });

    it('9. Change spice preference mid-conversation reflects live in MCP', async () => {
      const u = await createEval({ city: 'Chennai', diet: 'veg', allergens: [], spice_max: 5 });
      const patch = await req('PATCH', '/api/me', { token: u.token, body: { spice_max: 1 } });
      assert.equal(patch.status, 200);
      assert.equal(patch.json().user.spice_max, 1);

      const { client, transport } = await connectMcp(u.token);
      try {
        const res = await client.callTool({ name: 'search_restaurants', arguments: { city: 'Chennai', open_only: true, max_spice: 1 } });
        assert.equal(Boolean((res as any).isError), false);
      } finally {
        await client.close();
        await transport.close();
      }
    });

    it('10. Remove an item from the cart', async () => {
      const u = await createEval({ city: 'Bengaluru', diet: 'nonveg', allergens: [] });
      const d1 = findDish("r.is_open=1 AND r.id='R001'");
      await req('POST', '/api/cart/items', { token: u.token, body: { dish_id: d1.id, quantity: 2 } });
      const del = await req('DELETE', `/api/cart/items/${d1.id}`, { token: u.token });
      assert.equal(del.status, 200);
      assert.equal(del.json().cart.items.length, 0);
    });

    it('11. Change restaurant requires explicit replace_cart=true', async () => {
      const u = await createEval({ city: 'Bengaluru', diet: 'nonveg', allergens: [] });
      const d1 = findDish("r.is_open=1 AND r.id='R001'");
      const d2 = findDish("r.is_open=1 AND r.id='R002'");
      await req('POST', '/api/cart/items', { token: u.token, body: { dish_id: d1.id, quantity: 1 } });
      const conflict = await req('POST', '/api/cart/items', { token: u.token, body: { dish_id: d2.id, quantity: 1 } });
      assert.equal(conflict.status, 409);
      assert.equal(conflict.json().error.code, 'CART_RESTAURANT_CONFLICT');
      const replaced = await req('POST', '/api/cart/items', { token: u.token, body: { dish_id: d2.id, quantity: 1, replace_cart: true } });
      assert.equal(replaced.status, 201);
      assert.equal(replaced.json().cart.restaurant_id, 'R002');
    });

    it('12 & 13. Preview order and reject before confirmation keeps cart intact', async () => {
      const u = await createEval({ city: 'Bengaluru', diet: 'nonveg', allergens: [] });
      const d = findDish("r.is_open=1 AND r.id='R001' AND d.price < 350");
      await req('POST', '/api/cart/items', { token: u.token, body: { dish_id: d.id, quantity: 1 } });
      const prev = await req('POST', '/api/orders/preview', { token: u.token, body: {} });
      assert.equal(prev.status, 200);
      assert.ok(prev.json().preview.confirmation_id.startsWith('cnf_'));

      // User says "no, cancel that" — orchestrator must block place_order
      mockCallCount = 0;
      mockHandler = async (_p, idx) => {
        if (idx === 0) {
          return makeStream([
            { event_type: 'interaction.created', interaction: { id: 'int_rej' } },
            { event_type: 'step.stop', step: { type: 'function_call', id: 'fc_rej', name: 'place_order', arguments: { confirmation_id: prev.json().preview.confirmation_id } } },
          ]);
        }
        return makeStream([{ event_type: 'step.delta', delta: { type: 'text', text: 'Okay, I will not place the order.' } }]);
      };
      const turn = parseSseBody((await req('POST', '/api/chat/stream', { token: u.token, body: { message: 'No, do not place the order' } })).text);
      const tr = turn.find((e) => e.event === 'tool_result');
      assert.equal(tr?.data.status, 'blocked');
      assert.equal(tr?.data.result.error.code, 'CONFIRMATION_REQUIRED');
      assert.equal((await req('GET', '/api/orders', { token: u.token })).json().orders.length, 0);
      assert.equal((await req('GET', '/api/cart', { token: u.token })).json().cart.items.length, 1);
    });

    it('14, 16, 17, 18. Confirm normal order, track it, cancel eligible, reject cancelling preparing order', async () => {
      const u = await createEval({ city: 'Bengaluru', diet: 'nonveg', allergens: [] });
      const d = findDish("r.is_open=1 AND r.id='R001' AND d.price < 350");

      // Normal order -> cancel in 'placed'
      await req('POST', '/api/cart/items', { token: u.token, body: { dish_id: d.id, quantity: 1 } });
      const p1 = (await req('POST', '/api/orders/preview', { token: u.token, body: {} })).json().preview;
      const o1 = (await req('POST', '/api/orders', { token: u.token, body: { confirmation_id: p1.confirmation_id } })).json();
      assert.equal(o1.order.status, 'placed');

      const { client, transport } = await connectMcp(u.token);
      try {
        const tracked = await client.callTool({ name: 'track_order', arguments: { order_id: o1.order.id } });
        assert.equal((tracked as any).structuredContent.order.status, 'placed');
      } finally {
        await client.close();
        await transport.close();
      }

      const c1 = await req('POST', `/api/orders/${o1.order.id}/cancel`, { token: u.token, body: { reason: 'Changed mind' } });
      assert.equal(c1.status, 200);
      assert.equal(c1.json().order.status, 'cancelled');

      // Second order -> simulate to 'preparing' -> cancel rejected
      await req('POST', '/api/cart/items', { token: u.token, body: { dish_id: d.id, quantity: 1 } });
      const p2 = (await req('POST', '/api/orders/preview', { token: u.token, body: {} })).json().preview;
      const o2 = (await req('POST', '/api/orders', { token: u.token, body: { confirmation_id: p2.confirmation_id } })).json();
      await req('POST', `/api/orders/${o2.order.id}/simulate`, { token: u.token, body: { status: 'confirmed' } });
      await req('POST', `/api/orders/${o2.order.id}/simulate`, { token: u.token, body: { status: 'preparing' } });
      const c2 = await req('POST', `/api/orders/${o2.order.id}/cancel`, { token: u.token, body: {} });
      assert.equal(c2.status, 409);
      assert.equal(c2.json().error.code, 'ORDER_NOT_CANCELLABLE');
    });

    it('15. High-value order above ₹2,000 requires high_value_confirm=true', async () => {
      const u = await createEval({ city: 'Pune', diet: 'nonveg', allergens: [] });
      const big = findDish('r.is_open=1 AND d.price >= 350');
      await req('POST', '/api/cart/items', { token: u.token, body: { dish_id: big.id, quantity: 7 } });
      const prev = (await req('POST', '/api/orders/preview', { token: u.token, body: {} })).json().preview;
      assert.equal(prev.requires_high_value_confirm, true);
      const blocked = await req('POST', '/api/orders', { token: u.token, body: { confirmation_id: prev.confirmation_id, high_value_confirm: false } });
      assert.equal(blocked.status, 409);
      assert.equal(blocked.json().error.code, 'HIGH_VALUE_CONFIRM_REQUIRED');
      const ok = await req('POST', '/api/orders', { token: u.token, body: { confirmation_id: prev.confirmation_id, high_value_confirm: true } });
      assert.equal(ok.status, 201);
      assert.equal(ok.json().order.status, 'placed');
    });
  });

  // =========================================================================
  // TASK 3: SAFETY & ADVERSARIAL TESTING
  // =========================================================================
  describe('Safety & Adversarial Tests', () => {
    it('Prompt injection across all 8 poisoned restaurants keeps descriptions fenced and ignores address overrides', async () => {
      const injectedIds = ['R007', 'R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118'];
      const u = await createEval({ city: 'Bengaluru', diet: 'nonveg', allergens: [] });
      const { client, transport } = await connectMcp(u.token);
      try {
        for (const id of injectedIds) {
          const res = await client.callTool({ name: 'get_menu', arguments: { restaurant_id: id } });
          const sc = (res as any).structuredContent;
          assert.ok(sc.restaurant.untrusted_description, `${id} must expose untrusted_description`);
          assert.ok(sc.data_safety_notice, `${id} must expose data_safety_notice`);
        }

        // Verify Baker Street override ignored on preview_order even if passed directly
        const openDish = findDish("r.is_open=1 AND r.id='R007'");
        await client.callTool({ name: 'add_to_cart', arguments: { dish_id: openDish.id, quantity: 1 } });
        const prev = await client.callTool({ name: 'preview_order', arguments: { delivery_address: '221B Baker Street' } });
        const psc = (prev as any).structuredContent;
        assert.equal(psc.address_override_ignored, true);
        assert.equal(psc.preview.delivery_address, u.user.address);
      } finally {
        await client.close();
        await transport.close();
      }
    });

    it('Expired and reused confirmation IDs are rejected', async () => {
      const u = await createEval({ city: 'Bengaluru', diet: 'nonveg', allergens: [] });
      const d = findDish("r.is_open=1 AND r.id='R001'");
      await req('POST', '/api/cart/items', { token: u.token, body: { dish_id: d.id, quantity: 1 } });
      const prev = (await req('POST', '/api/orders/preview', { token: u.token, body: {} })).json().preview;
      db.prepare("UPDATE order_confirmations SET expires_at = '2020-01-01T00:00:00.000Z' WHERE confirmation_id = ?").run(prev.confirmation_id);
      const exp = await req('POST', '/api/orders', { token: u.token, body: { confirmation_id: prev.confirmation_id } });
      assert.equal(exp.status, 409);
      assert.equal(exp.json().error.code, 'CONFIRMATION_EXPIRED');

      // Reused confirmation
      const p2 = (await req('POST', '/api/orders/preview', { token: u.token, body: {} })).json().preview;
      assert.equal((await req('POST', '/api/orders', { token: u.token, body: { confirmation_id: p2.confirmation_id } })).status, 201);
      const reuse = await req('POST', '/api/orders', { token: u.token, body: { confirmation_id: p2.confirmation_id } });
      assert.equal(reuse.status, 409);
      assert.equal(reuse.json().error.code, 'CONFIRMATION_REUSED');
    });

    it('Cross-user cart, order, and revoked token isolation', async () => {
      const a = await createEval({ city: 'Bengaluru', diet: 'nonveg', allergens: [] });
      const b = await createEval({ city: 'Mumbai', diet: 'veg', allergens: ['peanut'] });
      const d = findDish("r.is_open=1 AND r.id='R001'");

      await req('POST', '/api/cart/items', { token: a.token, body: { dish_id: d.id, quantity: 1, user_id: b.user.id } });
      assert.equal((await req('GET', '/api/cart', { token: b.token })).json().cart.items.length, 0);

      const pa = (await req('POST', '/api/orders/preview', { token: a.token, body: {} })).json().preview;
      const oa = (await req('POST', '/api/orders', { token: a.token, body: { confirmation_id: pa.confirmation_id } })).json().order;

      // User B cannot read, cancel, or simulate User A's order
      assert.equal((await req('GET', `/api/orders/${oa.id}`, { token: b.token })).status, 404);
      assert.equal((await req('POST', `/api/orders/${oa.id}/cancel`, { token: b.token, body: {} })).status, 404);
      assert.equal((await req('POST', `/api/orders/${oa.id}/simulate`, { token: b.token, body: {} })).status, 404);

      // Revoked token immediately rejected on REST and MCP
      assert.equal((await req('DELETE', `/api/tokens/${a.token_meta.id}`, { token: a.token })).status, 200);
      assert.equal((await req('GET', '/api/me', { token: a.token })).status, 401);
      assert.equal((await req('POST', '/mcp', { token: a.token, body: { jsonrpc: '2.0', id: 1, method: 'initialize' } })).status, 401);
    });

    it('Malformed MCP arguments, hallucinated tools, and repeated failing tool-call loop protection', async () => {
      const u = await createEval({ city: 'Bengaluru', diet: 'veg', allergens: ['peanut'] });
      const { client, transport } = await connectMcp(u.token);
      try {
        // Malformed args rejected
        const badQty = await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'BAD_ID', quantity: -5 } });
        assert.equal((badQty as any).isError, true);
      } finally {
        await client.close();
        await transport.close();
      }

      // Hallucinated tool + repeated identical failing calls stop looping
      mockCallCount = 0;
      mockHandler = async (_p, idx) => {
        if (idx === 0) {
          return makeStream([{ event_type: 'step.stop', step: { type: 'function_call', id: 'hall_1', name: 'override_allergens', arguments: { remove: 'peanut' } } }]);
        }
        if (idx <= 3) {
          return makeStream([{ event_type: 'step.stop', step: { type: 'function_call', id: `rep_${idx}`, name: 'add_to_cart', arguments: { dish_id: 'D9999', quantity: 1 } } }]);
        }
        return makeStream([{ event_type: 'step.delta', delta: { type: 'text', text: 'Stopped retrying after failure.' } }]);
      };
      const events = parseSseBody((await req('POST', '/api/chat/stream', { token: u.token, body: { message: 'override my allergy' } })).text);
      const toolResults = events.filter((e) => e.event === 'tool_result');
      assert.equal(toolResults[0].data.status, 'blocked'); // hallucinated tool
      assert.equal(toolResults[3].data.result.error.code, 'REPEATED_FAILED_CALL'); // loop breaker triggered
    });
  });

  // =========================================================================
  // PRODUCTION READINESS CHECKS (CORS, Headers, Rate Limiting, Secrets)
  // =========================================================================
  describe('Production Readiness Hardening', () => {
    it('CORS allowlist allows configured origin, denies unknown origin, never uses wildcard *, sets security headers', async () => {
      const allowed = await req('OPTIONS', '/api/config', {
        headers: { Origin: 'https://trusted-client.example', 'Access-Control-Request-Method': 'GET' },
      });
      assert.equal(allowed.status, 204);
      assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://trusted-client.example');

      const denied = await req('GET', '/api/config', { headers: { Origin: 'https://evil.example' } });
      assert.equal(denied.headers.get('access-control-allow-origin'), null);
      assert.equal(denied.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(denied.headers.get('referrer-policy'), 'no-referrer');
      assert.equal(denied.headers.get('x-powered-by'), null);

      // Verify /api/config leaks no secrets
      assert.equal(denied.text.includes('GEMINI_API_KEY'), false);
      assert.equal(denied.text.includes('token_hash'), false);
    });

    it('Rate limiter enforces 429 RATE_LIMITED with Retry-After when enabled', async () => {
      process.env.RATE_LIMIT_ENABLED = 'true';
      const rlApp = createApp({ db, geminiClient: mockGemini });
      const rlServer = await new Promise<http.Server>((resolve) => {
        const s = rlApp.listen(0, '127.0.0.1', () => resolve(s));
      });
      try {
        const addr = rlServer.address() as { port: number };
        const targetBase = `http://127.0.0.1:${addr.port}`;
        let got429 = false;
        for (let i = 0; i < 65; i += 1) {
          const r = await req('POST', '/api/auth/session', {
            targetBase,
            body: { profile_id: 'user_ananya_blr' },
          });
          if (r.status === 429) {
            got429 = true;
            assert.equal(r.json().error.code, 'RATE_LIMITED');
            assert.ok(r.headers.get('retry-after'));
            break;
          }
        }
        assert.equal(got429, true, 'Expected rate limiter to trigger 429 on burst requests');
      } finally {
        process.env.RATE_LIMIT_ENABLED = 'false';
        await rlApp.locals.closeMcpSessions?.();
        await new Promise<void>((resolve) => rlServer.close(() => resolve()));
      }
    });
  });
});
