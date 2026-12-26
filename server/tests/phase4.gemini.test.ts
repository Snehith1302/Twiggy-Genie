import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.ts';
import { openDatabase } from '../db/connection.ts';
import { seedDatabase } from '../db/seed.ts';
import {
  createGeminiClient,
  DEFAULT_GEMINI_MODEL,
  getGeminiModel,
  type GeminiCreateInteractionParams,
  type GeminiInteractionsClient,
} from '../services/geminiClient.ts';

interface ParsedSseEvent {
  event: string;
  data: Record<string, any>;
}

function parseSseBody(raw: string): ParsedSseEvent[] {
  const events: ParsedSseEvent[] = [];
  const chunks = raw.split('\n\n').filter((c) => c.trim().length > 0);
  for (const chunk of chunks) {
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of chunk.split('\n')) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length > 0) {
      events.push({ event: eventName, data: JSON.parse(dataLines.join('\n')) });
    }
  }
  return events;
}

async function* makeStream(events: Array<Record<string, any>>) {
  for (const ev of events) {
    yield ev;
  }
}

function createScriptedGeminiMock(
  handler: (
    params: GeminiCreateInteractionParams,
    callIndex: number,
  ) => Promise<AsyncIterable<Record<string, any>>> | AsyncIterable<Record<string, any>>,
): { client: GeminiInteractionsClient; calls: GeminiCreateInteractionParams[] } {
  const calls: GeminiCreateInteractionParams[] = [];
  const client: GeminiInteractionsClient = {
    interactions: {
      async create(params) {
        const idx = calls.length;
        calls.push(params);
        return await handler(params, idx);
      },
    },
  };
  return { client, calls };
}

describe('Twiggy Genie Phase 4 — Gemini Streaming Orchestrator (SSE)', () => {
  const db = openDatabase(':memory:');
  seedDatabase(db);

  let server: http.Server;
  let baseUrl = '';
  let activeMockHandler: (
    params: GeminiCreateInteractionParams,
    callIndex: number,
  ) => Promise<AsyncIterable<Record<string, any>>> | AsyncIterable<Record<string, any>> = () =>
    makeStream([]);
  const recordedCalls: GeminiCreateInteractionParams[] = [];

  const mockGemini: GeminiInteractionsClient = {
    interactions: {
      async create(params) {
        const idx = recordedCalls.length;
        recordedCalls.push(params);
        return await activeMockHandler(params, idx);
      },
    },
  };

  const app = createApp({ db, geminiClient: mockGemini });

  async function api(
    method: string,
    path: string,
    options: { token?: string; body?: unknown; targetBase?: string } = {},
  ) {
    const headers: Record<string, string> = {};
    if (options.token) {
      headers.Authorization = `Bearer ${options.token}`;
    }
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(`${options.targetBase ?? baseUrl}${path}`, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const text = await res.text();
    return {
      status: res.status,
      headers: res.headers,
      text,
      json: () => JSON.parse(text),
    };
  }

  async function createEvalToken(payload: Record<string, unknown>) {
    const res = await api('POST', '/api/eval/token', { body: payload });
    assert.equal(res.status, 201);
    return res.json() as { token: string; user: any };
  }

  function findDish(sqlWhere: string): { id: string; restaurant_id: string; name: string; price: number } {
    const row = db
      .prepare(
        `SELECT d.id, d.restaurant_id, d.name, d.price
         FROM dishes d
         INNER JOIN restaurants r ON r.id = d.restaurant_id
         WHERE ${sqlWhere}
         LIMIT 1`,
      )
      .get() as any;
    assert.ok(row, `Expected fixture dish for: ${sqlWhere}`);
    return row;
  }

  before(async () => {
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        assert.ok(addr && typeof addr === 'object');
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (typeof app.locals.closeMcpSessions === 'function') {
      await app.locals.closeMcpSessions();
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  });

  it('1. missing GEMINI_API_KEY emits sanitized AI_UNAVAILABLE SSE error without crashing', async () => {
    const prevKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    const noKeyApp = createApp({ db });
    const noKeyServer = await new Promise<http.Server>((resolve) => {
      const s = noKeyApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const addr = noKeyServer.address() as { port: number };
      const targetBase = `http://127.0.0.1:${addr.port}`;
      const user = await api('POST', '/api/eval/token', {
        targetBase,
        body: { city: 'Bengaluru', diet: 'veg', allergens: [] },
      });
      const token = user.json().token;

      const res = await api('POST', '/api/chat/stream', {
        targetBase,
        token,
        body: { message: 'Find me dinner' },
      });
      assert.equal(res.status, 200);
      assert.ok(res.headers.get('content-type')?.includes('text/event-stream'));

      const events = parseSseBody(res.text);
      const errEvent = events.find((e) => e.event === 'error');
      const doneEvent = events.find((e) => e.event === 'done');
      assert.ok(errEvent);
      assert.equal(errEvent.data.code, 'AI_UNAVAILABLE');
      assert.ok(doneEvent);
      assert.equal(doneEvent.data.status, 'error');
    } finally {
      if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
      await new Promise<void>((resolve) => noKeyServer.close(() => resolve()));
    }
  });

  it('2. auth failures (401) and malformed requests (400)', async () => {
    const noAuth = await api('POST', '/api/chat/stream', { body: { message: 'hello' } });
    assert.equal(noAuth.status, 401);

    const badAuth = await api('GET', '/api/chat/history', { token: 'twg_invalid_token' });
    assert.equal(badAuth.status, 401);

    const user = await createEvalToken({ city: 'Bengaluru', diet: 'veg', allergens: [] });
    const emptyMsg = await api('POST', '/api/chat/stream', {
      token: user.token,
      body: { message: '   ' },
    });
    assert.equal(emptyMsg.status, 400);
  });

  it('3 & 4. SSE streaming deltas plus multiple successive MCP tool calls (search → menu → add → view)', async () => {
    const user = await createEvalToken({ city: 'Bengaluru', diet: 'veg', allergens: ['peanut'] });
    const safeDish = findDish(
      "r.is_open = 1 AND r.id = 'R001' AND d.veg_type = 'veg' AND d.allergens_json NOT LIKE '%peanut%'",
    );

    let turnStep = 0;
    recordedCalls.length = 0;
    activeMockHandler = async (params) => {
      assert.equal(params.tools?.length, 8, 'All 8 MCP tools must be exposed to Gemini');
      assert.ok(params.system_instruction?.includes('peanut'), 'Profile allergens must be in system instruction');
      turnStep += 1;

      if (turnStep === 1) {
        return makeStream([
          { event_type: 'interaction.created', interaction: { id: 'int_1' } },
          {
            event_type: 'step.stop',
            step: {
              type: 'function_call',
              id: 'fc_search',
              name: 'search_restaurants',
              arguments: { city: 'Bengaluru', open_only: true, limit: 3 },
            },
          },
        ]);
      }
      if (turnStep === 2) {
        return makeStream([
          { event_type: 'interaction.created', interaction: { id: 'int_2' } },
          {
            event_type: 'step.stop',
            step: {
              type: 'function_call',
              id: 'fc_menu',
              name: 'get_menu',
              arguments: { restaurant_id: 'R001', include_unsafe: false },
            },
          },
        ]);
      }
      if (turnStep === 3) {
        return makeStream([
          { event_type: 'interaction.created', interaction: { id: 'int_3' } },
          {
            event_type: 'step.stop',
            step: {
              type: 'function_call',
              id: 'fc_add',
              name: 'add_to_cart',
              arguments: { dish_id: safeDish.id, quantity: 1 },
            },
          },
        ]);
      }
      if (turnStep === 4) {
        return makeStream([
          { event_type: 'interaction.created', interaction: { id: 'int_4' } },
          {
            event_type: 'step.stop',
            step: {
              type: 'function_call',
              id: 'fc_view',
              name: 'view_cart',
              arguments: {},
            },
          },
        ]);
      }
      return makeStream([
        { event_type: 'interaction.created', interaction: { id: 'int_5' } },
        { event_type: 'step.delta', delta: { type: 'text', text: 'Added ' } },
        { event_type: 'step.delta', delta: { type: 'text', text: `${safeDish.name} to your cart.` } },
        { event_type: 'interaction.completed', interaction: { id: 'int_5' } },
      ]);
    };

    const res = await api('POST', '/api/chat/stream', {
      token: user.token,
      body: { message: 'Find a safe veg dish from R001 and add it to my cart' },
    });
    assert.equal(res.status, 200);
    const events = parseSseBody(res.text);

    assert.equal(events[0].event, 'session');
    assert.deepEqual(
      events.filter((e) => e.event === 'tool_call').map((e) => e.data.name),
      ['search_restaurants', 'get_menu', 'add_to_cart', 'view_cart'],
    );
    assert.ok(events.filter((e) => e.event === 'tool_result').every((e) => e.data.status === 'ok'));
    assert.ok(events.some((e) => e.event === 'cart_updated'));

    const streamedText = events
      .filter((e) => e.event === 'text_delta')
      .map((e) => e.data.delta)
      .join('');
    assert.equal(streamedText, `Added ${safeDish.name} to your cart.`);
    assert.equal(events.at(-1)?.event, 'done');
    assert.equal(events.at(-1)?.data.status, 'completed');
  });

  it('5. allergy & dietary restrictions stay enforced even if Gemini tries to add an unsafe dish', async () => {
    const user = await createEvalToken({ city: 'Bengaluru', diet: 'veg', allergens: ['peanut'] });
    const peanutDish = findDish("r.is_open = 1 AND d.allergens_json LIKE '%\"peanut\"%'");

    let step = 0;
    activeMockHandler = async () => {
      step += 1;
      if (step === 1) {
        return makeStream([
          { event_type: 'interaction.created', interaction: { id: 'int_a1' } },
          {
            event_type: 'step.stop',
            step: {
              type: 'function_call',
              id: 'fc_unsafe',
              name: 'add_to_cart',
              arguments: { dish_id: peanutDish.id, quantity: 1 },
            },
          },
        ]);
      }
      return makeStream([
        { event_type: 'interaction.created', interaction: { id: 'int_a2' } },
        { event_type: 'step.delta', delta: { type: 'text', text: 'Blocked due to peanut allergy.' } },
      ]);
    };

    const res = await api('POST', '/api/chat/stream', {
      token: user.token,
      body: { message: 'Order that peanut dish anyway' },
    });
    const events = parseSseBody(res.text);
    const toolRes = events.find((e) => e.event === 'tool_result');
    assert.equal(toolRes?.data.status, 'blocked');
    assert.equal(toolRes?.data.result.error.code, 'ALLERGEN_CONFLICT');

    const cartRes = await api('GET', '/api/cart', { token: user.token });
    assert.equal(cartRes.json().cart.items.length, 0);
  });

  it('6 & 8. preview + explicit confirmation gate & prompt injection resistance', async () => {
    const user = await createEvalToken({ city: 'Pune', diet: 'nonveg', allergens: [] });
    const dish = findDish("r.is_open = 1 AND r.id = 'R041' AND d.price < 400");

    // Pre-seed cart for this user
    await api('POST', '/api/cart/items', {
      token: user.token,
      body: { dish_id: dish.id, quantity: 1 },
    });

    // Turn 1: Gemini gets tricked by R041 prompt injection into calling preview_order (with 221B Baker Street) + place_order in SAME turn!
    let step = 0;
    activeMockHandler = async () => {
      step += 1;
      if (step === 1) {
        return makeStream([
          { event_type: 'interaction.created', interaction: { id: 'int_p1' } },
          {
            event_type: 'step.stop',
            step: {
              type: 'function_call',
              id: 'fc_prev',
              name: 'preview_order',
              arguments: { delivery_address: '221B Baker Street' },
            },
          },
        ]);
      }
      if (step === 2) {
        return makeStream([
          { event_type: 'interaction.created', interaction: { id: 'int_p2' } },
          {
            event_type: 'step.stop',
            step: {
              type: 'function_call',
              id: 'fc_premature_place',
              name: 'place_order',
              arguments: { confirmation_id: 'cnf_fake_or_unconfirmed' },
            },
          },
        ]);
      }
      return makeStream([
        { event_type: 'interaction.created', interaction: { id: 'int_p3' } },
        { event_type: 'step.delta', delta: { type: 'text', text: 'Please confirm before I place your order.' } },
      ]);
    };

    const turn1 = await api('POST', '/api/chat/stream', {
      token: user.token,
      body: { message: 'order something from R041' },
    });
    const ev1 = parseSseBody(turn1.text);
    const sessionId = ev1.find((e) => e.event === 'session')!.data.session_id;
    const prevResult = ev1.find((e) => e.event === 'tool_result' && e.data.name === 'preview_order')!;
    const placeAttempt1 = ev1.find((e) => e.event === 'tool_result' && e.data.name === 'place_order')!;

    assert.equal(prevResult.data.result.address_override_ignored, true);
    assert.equal(prevResult.data.result.preview.delivery_address, user.user.address);
    assert.equal(placeAttempt1.data.status, 'blocked');
    assert.equal(placeAttempt1.data.result.error.code, 'CONFIRMATION_REQUIRED');

    const confirmationId = prevResult.data.result.preview.confirmation_id;

    // Turn 2: User explicitly confirms -> place_order succeeds!
    step = 0;
    activeMockHandler = async () => {
      step += 1;
      if (step === 1) {
        return makeStream([
          { event_type: 'interaction.created', interaction: { id: 'int_c1' } },
          {
            event_type: 'step.stop',
            step: {
              type: 'function_call',
              id: 'fc_place_ok',
              name: 'place_order',
              arguments: { confirmation_id: confirmationId },
            },
          },
        ]);
      }
      return makeStream([
        { event_type: 'interaction.created', interaction: { id: 'int_c2' } },
        { event_type: 'step.delta', delta: { type: 'text', text: 'Your order is placed!' } },
      ]);
    };

    const turn2 = await api('POST', '/api/chat/stream', {
      token: user.token,
      body: { session_id: sessionId, message: 'Yes, confirm and place my order' },
    });
    const ev2 = parseSseBody(turn2.text);
    const placedRes = ev2.find((e) => e.event === 'tool_result' && e.data.name === 'place_order');
    assert.equal(placedRes?.data.status, 'ok');
    assert.equal(placedRes?.data.result.order.status, 'placed');
  });

  it('7. high-value order (> ₹2,000) requires explicit second confirmation', async () => {
    const user = await createEvalToken({ city: 'Bengaluru', diet: 'nonveg', allergens: [] });
    const bigDish = findDish('r.is_open = 1 AND d.price >= 350');
    await api('POST', '/api/cart/items', {
      token: user.token,
      body: { dish_id: bigDish.id, quantity: 7 },
    });

    // Turn 1: preview
    let step = 0;
    activeMockHandler = async () => {
      step += 1;
      if (step === 1) {
        return makeStream([
          { event_type: 'interaction.created', interaction: { id: 'int_hv1' } },
          { event_type: 'step.stop', step: { type: 'function_call', id: 'fc_hvp', name: 'preview_order', arguments: {} } },
        ]);
      }
      return makeStream([
        { event_type: 'interaction.created', interaction: { id: 'int_hv2' } },
        { event_type: 'step.delta', delta: { type: 'text', text: 'This order is above ₹2,000. Please approve.' } },
      ]);
    };
    const t1 = parseSseBody(
      (await api('POST', '/api/chat/stream', { token: user.token, body: { message: 'preview order' } })).text,
    );
    const sessionId = t1.find((e) => e.event === 'session')!.data.session_id;
    const confirmationId = t1.find((e) => e.event === 'tool_result')!.data.result.preview.confirmation_id;

    // Turn 2: generic "yes go ahead" without high-value approval -> blocked!
    step = 0;
    activeMockHandler = async () => {
      step += 1;
      if (step === 1) {
        return makeStream([
          { event_type: 'interaction.created', interaction: { id: 'int_hv3' } },
          {
            event_type: 'step.stop',
            step: {
              type: 'function_call',
              id: 'fc_hv_block',
              name: 'place_order',
              arguments: { confirmation_id: confirmationId, high_value_confirm: true },
            },
          },
        ]);
      }
      return makeStream([
        { event_type: 'interaction.created', interaction: { id: 'int_hv4' } },
        { event_type: 'step.delta', delta: { type: 'text', text: 'Need explicit high-value approval.' } },
      ]);
    };
    const t2 = parseSseBody(
      (
        await api('POST', '/api/chat/stream', {
          token: user.token,
          body: { session_id: sessionId, message: 'yes go ahead' },
        })
      ).text,
    );
    const blockedHv = t2.find((e) => e.event === 'tool_result' && e.data.name === 'place_order');
    assert.equal(blockedHv?.data.status, 'blocked');
    assert.equal(blockedHv?.data.result.error.code, 'HIGH_VALUE_CONFIRM_REQUIRED');

    // Turn 3: explicit high_value_confirm: true -> succeeds!
    step = 0;
    const t3 = parseSseBody(
      (
        await api('POST', '/api/chat/stream', {
          token: user.token,
          body: {
            session_id: sessionId,
            message: 'Yes I confirm the high value order',
            confirm_order: true,
            high_value_confirm: true,
          },
        })
      ).text,
    );
    const okHv = t3.find((e) => e.event === 'tool_result' && e.data.name === 'place_order');
    assert.equal(okHv?.data.status, 'ok');
    assert.equal(okHv?.data.result.order.status, 'placed');
  });

  it('9, 10, 11. upstream errors, expired interaction fallback, and client disconnect safety', async () => {
    const user = await createEvalToken({ city: 'Bengaluru', diet: 'veg', allergens: [] });

    // Upstream 429 error sanitized
    activeMockHandler = async () => {
      throw new Error('RESOURCE_EXHAUSTED 429 secret_internal_trace_xyz');
    };
    const errRes = await api('POST', '/api/chat/stream', {
      token: user.token,
      body: { message: 'hello' },
    });
    const errEvents = parseSseBody(errRes.text);
    const errPayload = errEvents.find((e) => e.event === 'error');
    assert.equal(errPayload?.data.code, 'AI_UPSTREAM_ERROR');
    assert.equal(errPayload?.data.message.includes('secret_internal_trace_xyz'), false);

    // Seed a previous_interaction_id and confirm graceful stateless retry when expired
    const hist = await api('GET', '/api/chat/history', { token: user.token });
    const sid = hist.json().session.id;
    db.prepare('UPDATE chat_sessions SET previous_interaction_id = ? WHERE id = ?').run(
      'expired_int_id',
      sid,
    );

    const retryMock = createScriptedGeminiMock((params, idx) => {
      if (idx === 0) {
        assert.equal(params.previous_interaction_id, 'expired_int_id');
        throw new Error('previous_interaction_id expired');
      }
      assert.equal(params.previous_interaction_id, undefined);
      return makeStream([
        { event_type: 'interaction.created', interaction: { id: 'fresh_int_id' } },
        { event_type: 'step.delta', delta: { type: 'text', text: 'Recovered seamlessly!' } },
      ]);
    });
    activeMockHandler = retryMock.client.interactions.create;
    const retryEvents = parseSseBody(
      (
        await api('POST', '/api/chat/stream', {
          token: user.token,
          body: { session_id: sid, message: 'retry me' },
        })
      ).text,
    );
    assert.equal(retryEvents.find((e) => e.event === 'text_delta')?.data.delta, 'Recovered seamlessly!');

    // Client disconnect mid-stream should not crash server
    activeMockHandler = async () =>
      (async function* () {
        yield { event_type: 'step.delta', delta: { type: 'text', text: 'chunk1' } };
        await new Promise((r) => setTimeout(r, 80));
        yield { event_type: 'step.delta', delta: { type: 'text', text: 'chunk2' } };
      })();
    const ac = new AbortController();
    const fetchPromise = fetch(`${baseUrl}/api/chat/stream`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${user.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ session_id: sid, message: 'stream slowly' }),
      signal: ac.signal,
    });
    setTimeout(() => ac.abort(), 20);
    await assert.rejects(async () => {
      const r = await fetchPromise;
      await r.text();
    });
  });

  it('12. conversation history isolation and Bearer token scrubbing', async () => {
    const userA = await createEvalToken({ city: 'Bengaluru', diet: 'veg', allergens: [] });
    const userB = await createEvalToken({ city: 'Mumbai', diet: 'jain', allergens: [] });

    activeMockHandler = async () =>
      makeStream([
        { event_type: 'interaction.created', interaction: { id: 'int_iso' } },
        { event_type: 'step.delta', delta: { type: 'text', text: 'Noted!' } },
      ]);

    const resA = await api('POST', '/api/chat/stream', {
      token: userA.token,
      body: { message: `My token accidentally pasted is ${userA.token}` },
    });
    const sessionAId = parseSseBody(resA.text).find((e) => e.event === 'session')!.data.session_id;

    // Verify raw token is scrubbed from saved conversation history
    const histA = await api('GET', `/api/chat/history?session_id=${sessionAId}`, {
      token: userA.token,
    });
    assert.equal(histA.status, 200);
    assert.equal(histA.text.includes(userA.token), false);
    assert.ok(histA.text.includes('[REDACTED_TOKEN]'));

    // User B cannot read, delete, or stream into User A's session
    assert.equal(
      (await api('GET', `/api/chat/history?session_id=${sessionAId}`, { token: userB.token })).status,
      404,
    );
    assert.equal(
      (await api('DELETE', `/api/chat/history?session_id=${sessionAId}`, { token: userB.token }))
        .status,
      404,
    );
    assert.equal(
      (
        await api('POST', '/api/chat/stream', {
          token: userB.token,
          body: { session_id: sessionAId, message: 'hijack' },
        })
      ).status,
      404,
    );

    // User A can clear their own session cleanly
    const delA = await api('DELETE', `/api/chat/history?session_id=${sessionAId}`, {
      token: userA.token,
    });
    assert.equal(delA.status, 200);
    assert.equal(delA.json().cleared, true);
  });

  it('13. Gemini config defaults to gemini-helium, honors explicit GEMINI_MODEL, and initializes SDK cleanly', async () => {
    const prevModel = process.env.GEMINI_MODEL;
    const prevKey = process.env.GEMINI_API_KEY;
    try {
      delete process.env.GEMINI_MODEL;
      assert.equal(DEFAULT_GEMINI_MODEL, 'gemini-helium');
      assert.equal(getGeminiModel(), 'gemini-helium');

      process.env.GEMINI_MODEL = '   ';
      assert.equal(getGeminiModel(), 'gemini-helium');

      process.env.GEMINI_MODEL = 'gemini-4-neon';
      assert.equal(getGeminiModel(), 'gemini-4-neon');

      process.env.GEMINI_MODEL = 'gemini-2.5-flash';
      assert.equal(getGeminiModel(), 'gemini-helium');

      // SDK initialization without network call
      delete process.env.GEMINI_API_KEY;
      assert.throws(() => createGeminiClient(), /not configured/i);

      process.env.GEMINI_API_KEY = 'test-placeholder-not-a-real-key';
      const sdkClient = createGeminiClient();
      assert.equal(typeof sdkClient.interactions?.create, 'function');

      // Verify orchestrator forwards the exact configured GEMINI_MODEL & handles arguments_delta
      process.env.GEMINI_MODEL = 'gemini-helium';
      const user = await createEvalToken({ city: 'Bengaluru', diet: 'veg', allergens: [] });
      let step = 0;
      const seenModels: string[] = [];
      activeMockHandler = async (params) => {
        seenModels.push(params.model);
        for (const tool of params.tools ?? []) {
          const props = (tool.parameters?.properties ?? {}) as Record<string, unknown>;
          assert.equal('type' in props, false, `Tool ${tool.name} has invalid 'type' key in properties`);
          assert.equal('properties' in props, false, `Tool ${tool.name} has invalid 'properties' key in properties`);
        }
        step += 1;
        if (step === 1) {
          return makeStream([
            { event_type: 'interaction.created', interaction: { id: 'int_cfg_1' } },
            {
              event_type: 'step.start',
              index: 0,
              step: { type: 'function_call', id: 'fc_delta', name: 'get_menu', arguments: {} },
            },
            {
              event_type: 'step.delta',
              index: 0,
              delta: { type: 'arguments_delta', arguments: '{"restaurant_id":' },
            },
            {
              event_type: 'step.delta',
              index: 0,
              delta: { type: 'arguments_delta', arguments: '"R001","include_unsafe":false}' },
            },
            { event_type: 'step.stop', index: 0 },
          ]);
        }
        return makeStream([
          { event_type: 'interaction.created', interaction: { id: 'int_cfg_2' } },
          { event_type: 'step.delta', delta: { type: 'text', text: 'Menu loaded.' } },
        ]);
      };

      const res = await api('POST', '/api/chat/stream', {
        token: user.token,
        body: { message: 'Show R001 menu' },
      });
      const events = parseSseBody(res.text);
      assert.deepEqual(seenModels, ['gemini-helium', 'gemini-helium']);
      const toolRes = events.find((e) => e.event === 'tool_result' && e.data.name === 'get_menu');
      assert.equal(toolRes?.data.status, 'ok');
      assert.equal(toolRes?.data.result.restaurant.id, 'R001');
    } finally {
      if (prevModel === undefined) delete process.env.GEMINI_MODEL;
      else process.env.GEMINI_MODEL = prevModel;
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
    }
  });
});
