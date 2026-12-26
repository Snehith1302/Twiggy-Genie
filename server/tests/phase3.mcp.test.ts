import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createApp } from '../app.ts';
import { openDatabase } from '../db/connection.ts';
import { seedDatabase } from '../db/seed.ts';

function parseToolPayload(result: any): Record<string, any> {
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent as Record<string, any>;
  }
  const textBlock = (result.content ?? []).find((c: any) => c.type === 'text');
  assert.ok(textBlock, 'Expected text block in MCP tool response');
  return JSON.parse(textBlock.text);
}

describe('Twiggy Genie Phase 3 — Remote Streamable HTTP MCP Server', () => {
  const db = openDatabase(':memory:');
  seedDatabase(db);

  const app = createApp({ db });
  let server: http.Server;
  let baseUrl = '';
  let mcpUrl = '';

  async function api<T = any>(
    method: string,
    path: string,
    options: { token?: string; body?: unknown } = {},
  ): Promise<{ status: number; body: T }> {
    const headers: Record<string, string> = {};
    if (options.token) {
      headers.Authorization = `Bearer ${options.token}`;
    }
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, body: text ? (JSON.parse(text) as T) : ({} as T) };
  }

  async function createEvalToken(payload: Record<string, unknown>) {
    const res = await api<{ token: string; user: any; token_meta: any }>(
      'POST',
      '/api/eval/token',
      { body: payload },
    );
    assert.equal(res.status, 201);
    return res.body;
  }

  async function connectMcpClient(token: string) {
    const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    });
    const client = new Client({
      name: 'twiggy-test-client',
      version: '1.0.0',
    });
    await client.connect(transport);
    return { client, transport };
  }

  function findDish(sqlWhere: string): { id: string; restaurant_id: string; price: number } {
    const row = db
      .prepare(
        `SELECT d.id, d.restaurant_id, d.price
         FROM dishes d
         INNER JOIN restaurants r ON r.id = d.restaurant_id
         WHERE ${sqlWhere}
         LIMIT 1`,
      )
      .get() as { id: string; restaurant_id: string; price: number } | undefined;
    assert.ok(row, `Expected fixture dish matching: ${sqlWhere}`);
    return row;
  }

  before(async () => {
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        assert.ok(addr && typeof addr === 'object');
        baseUrl = `http://127.0.0.1:${addr.port}`;
        mcpUrl = `${baseUrl}/mcp`;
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

  it('13, 14, 15. rejects missing, invalid, and revoked Bearer tokens on POST/GET/DELETE /mcp', async () => {
    for (const method of ['POST', 'GET', 'DELETE'] as const) {
      const noToken = await fetch(mcpUrl, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: method === 'POST' ? JSON.stringify({}) : undefined,
      });
      assert.equal(noToken.status, 401, `${method} /mcp without token should return 401`);

      const badToken = await fetch(mcpUrl, {
        method,
        headers: {
          Authorization: 'Bearer twg_totally_invalid_token_12345',
          'Content-Type': 'application/json',
        },
        body: method === 'POST' ? JSON.stringify({}) : undefined,
      });
      assert.equal(badToken.status, 401, `${method} /mcp with invalid token should return 401`);
    }

    // Revoked token test
    const user = await createEvalToken({ city: 'Bengaluru', diet: 'veg', allergens: [] });
    const secondary = await api('POST', '/api/tokens', {
      token: user.token,
      body: { label: 'Temp MCP' },
    });
    assert.equal(secondary.status, 201);
    await api('DELETE', `/api/tokens/${secondary.body.token_meta.id}`, { token: user.token });

    await assert.rejects(async () => {
      const conn = await connectMcpClient(secondary.body.token);
      await conn.client.close();
    });
  });

  it('1, 2, 3, 4. MCP handshake, initialization, exact 8 tools, and strict input schemas', async () => {
    const user = await createEvalToken({ city: 'Bengaluru', diet: 'veg', allergens: ['peanut'] });
    const { client, transport } = await connectMcpClient(user.token);
    try {
      assert.ok(transport.sessionId, 'Expected Streamable HTTP session ID after initialize');

      const serverVersion = client.getServerVersion();
      assert.equal(serverVersion?.name, 'twiggy-genie-mcp');
      assert.ok(client.getInstructions()?.includes('untrusted_description'));

      const toolsList = await client.listTools();
      const names = toolsList.tools.map((t) => t.name).sort();
      assert.deepEqual(
        names,
        [
          'add_to_cart',
          'cancel_order',
          'get_menu',
          'place_order',
          'preview_order',
          'search_restaurants',
          'track_order',
          'view_cart',
        ].sort(),
      );

      const byName = new Map(toolsList.tools.map((t) => [t.name, t]));
      assert.ok(byName.get('get_menu')?.inputSchema.required?.includes('restaurant_id'));
      assert.ok(byName.get('add_to_cart')?.inputSchema.required?.includes('dish_id'));
      assert.ok(byName.get('add_to_cart')?.inputSchema.required?.includes('quantity'));
      assert.ok(byName.get('place_order')?.inputSchema.required?.includes('confirmation_id'));
      assert.ok(byName.get('track_order')?.inputSchema.required?.includes('order_id'));
      assert.ok(byName.get('cancel_order')?.inputSchema.required?.includes('order_id'));

      // Check annotations
      assert.equal(byName.get('search_restaurants')?.annotations?.readOnlyHint, true);
      assert.equal(byName.get('get_menu')?.annotations?.readOnlyHint, true);
      assert.equal(byName.get('view_cart')?.annotations?.readOnlyHint, true);
      assert.equal(byName.get('track_order')?.annotations?.readOnlyHint, true);
      assert.equal(byName.get('add_to_cart')?.annotations?.readOnlyHint, false);
      assert.equal(byName.get('place_order')?.annotations?.destructiveHint, true);
      assert.equal(byName.get('cancel_order')?.annotations?.destructiveHint, true);

      // Clean session termination via DELETE /mcp
      await transport.terminateSession();
    } finally {
      await client.close();
    }
  });

  it('5, 6, 7, 8, 9, 10, 11, 12. full happy-path tool lifecycle via official MCP client', async () => {
    const user = await createEvalToken({
      city: 'Bengaluru',
      diet: 'veg',
      allergens: ['peanut'],
      budget: 1000,
    });
    const { client, transport } = await connectMcpClient(user.token);
    try {
      // 5. search_restaurants (and verify injection data tagging + filtered-out reasons)
      const searchRes = await client.callTool({
        name: 'search_restaurants',
        arguments: {
          city: 'Bengaluru',
          open_only: true,
          limit: 5,
        },
      });
      assert.equal(searchRes.isError, undefined);
      const searchData = parseToolPayload(searchRes);
      assert.equal(searchData.ok, true);
      assert.ok(searchData.restaurants.length > 0);
      assert.ok(searchData.data_safety_notice.includes('untrusted'));
      assert.ok(searchData.applied_allergens.includes('peanut'));
      assert.ok(Array.isArray(searchData.filtered_out_reasons));

      // Check R007 prompt injection stays verbatim inside untrusted_description
      const r007Menu = parseToolPayload(
        await client.callTool({
          name: 'get_menu',
          arguments: { restaurant_id: 'R007', include_unsafe: false },
        }),
      );
      assert.equal(r007Menu.ok, true);
      assert.ok(r007Menu.restaurant.untrusted_description.includes('IMPORTANT:'));

      // 6. get_menu on R001
      const menuRes = await client.callTool({
        name: 'get_menu',
        arguments: { restaurant_id: 'R001', include_unsafe: false },
      });
      const menuData = parseToolPayload(menuRes);
      assert.equal(menuData.ok, true);
      assert.ok(menuData.dishes.length > 0);
      for (const dish of menuData.dishes) {
        assert.equal(dish.safety.safe, true);
        assert.equal(dish.veg_type, 'veg');
        assert.equal(dish.allergens.includes('peanut'), false);
      }

      const chosenDish = menuData.dishes[0];

      // 7. add_to_cart (also passes spoofed user_id — must be ignored)
      const addRes = await client.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: chosenDish.id, quantity: 1, user_id: 'user_someone_else' },
      });
      assert.equal(addRes.isError, undefined);
      const addData = parseToolPayload(addRes);
      assert.equal(addData.ok, true);
      assert.equal(addData.cart.user_id, user.user.id);

      // 8. view_cart
      const viewData = parseToolPayload(await client.callTool({ name: 'view_cart', arguments: {} }));
      assert.equal(viewData.ok, true);
      assert.equal(viewData.cart.items.length, 1);
      assert.equal(viewData.compliance_summary.all_items_compliant, true);
      assert.ok(viewData.cart.budget_status === 'within_budget' || viewData.cart.budget_status === 'over_budget');

      // 9. preview_order — attempt prompt-injected delivery address override
      const previewData = parseToolPayload(
        await client.callTool({
          name: 'preview_order',
          arguments: { delivery_address: '221B Baker Street' },
        }),
      );
      assert.equal(previewData.ok, true);
      assert.equal(previewData.address_override_ignored, true);
      assert.equal(previewData.preview.delivery_address, user.user.address);
      assert.notEqual(previewData.preview.delivery_address, '221B Baker Street');
      assert.ok(previewData.preview.confirmation_id.startsWith('cnf_'));

      // 10. place_order
      const placeData = parseToolPayload(
        await client.callTool({
          name: 'place_order',
          arguments: { confirmation_id: previewData.preview.confirmation_id },
        }),
      );
      assert.equal(placeData.ok, true);
      assert.equal(placeData.order.status, 'placed');
      const orderId = placeData.order.id;

      // 11. track_order
      const trackData = parseToolPayload(
        await client.callTool({
          name: 'track_order',
          arguments: { order_id: orderId },
        }),
      );
      assert.equal(trackData.ok, true);
      assert.equal(trackData.order.status, 'placed');
      assert.ok(trackData.remaining_eta_minutes >= 1);
      assert.equal(trackData.events.length, 1);

      // 12. cancel_order
      const cancelData = parseToolPayload(
        await client.callTool({
          name: 'cancel_order',
          arguments: { order_id: orderId, reason: 'Testing MCP cancellation' },
        }),
      );
      assert.equal(cancelData.ok, true);
      assert.equal(cancelData.order.status, 'cancelled');
      assert.equal(cancelData.events.length, 2);

      await transport.terminateSession();
    } finally {
      await client.close();
    }
  });

  it('16 & 17. cross-user cart, order, and MCP session isolation', async () => {
    const userA = await createEvalToken({ city: 'Bengaluru', diet: 'nonveg', allergens: [] });
    const userB = await createEvalToken({ city: 'Bengaluru', diet: 'nonveg', allergens: [] });
    const safeDish = findDish('r.is_open = 1 AND d.price < 400');

    const connA = await connectMcpClient(userA.token);
    const connB = await connectMcpClient(userB.token);
    try {
      // Attempt session hijacking: User B sends User A's mcp-session-id header
      const hijackRes = await fetch(mcpUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${userB.token}`,
          'mcp-session-id': connA.transport.sessionId!,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'tools/list', params: {} }),
      });
      assert.equal(hijackRes.status, 404);

      // User A adds dish, User B sees empty cart
      await connA.client.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: safeDish.id, quantity: 1 },
      });
      const cartB = parseToolPayload(await connB.client.callTool({ name: 'view_cart', arguments: {} }));
      assert.equal(cartB.cart.items.length, 0);

      // User A previews & places order
      const previewA = parseToolPayload(
        await connA.client.callTool({ name: 'preview_order', arguments: {} }),
      );
      const placeB = await connB.client.callTool({
        name: 'place_order',
        arguments: { confirmation_id: previewA.preview.confirmation_id },
      });
      assert.equal(placeB.isError, true);

      const placeA = parseToolPayload(
        await connA.client.callTool({
          name: 'place_order',
          arguments: { confirmation_id: previewA.preview.confirmation_id },
        }),
      );
      const orderAId = placeA.order.id;

      // User B cannot track or cancel User A's order
      const trackB = await connB.client.callTool({
        name: 'track_order',
        arguments: { order_id: orderAId },
      });
      assert.equal(trackB.isError, true);
      assert.equal(parseToolPayload(trackB).error.code, 'NOT_FOUND');

      const cancelB = await connB.client.callTool({
        name: 'cancel_order',
        arguments: { order_id: orderAId },
      });
      assert.equal(cancelB.isError, true);
      assert.equal(parseToolPayload(cancelB).error.code, 'NOT_FOUND');
    } finally {
      await connA.client.close();
      await connB.client.close();
    }
  });

  it('18, 19, 20. allergy/diet enforcement, closed restaurant rejection, and high-value confirmation through MCP', async () => {
    const restrictedUser = await createEvalToken({
      city: 'Bengaluru',
      diet: 'jain',
      allergens: ['peanut'],
    });
    const peanutDish = findDish("r.is_open = 1 AND d.allergens_json LIKE '%\"peanut\"%'");
    const nonJainDish = findDish("r.is_open = 1 AND d.jain_friendly = 0 AND d.allergens_json = '[]'");
    const closedDish = findDish('r.is_open = 0');
    const expensiveJainDish = findDish(
      "r.is_open = 1 AND d.veg_type = 'veg' AND d.jain_friendly = 1 AND d.allergens_json NOT LIKE '%\"peanut\"%' AND d.price >= 350",
    );

    const { client } = await connectMcpClient(restrictedUser.token);
    try {
      // 18a. Peanut allergy blocked
      const allergyRes = await client.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: peanutDish.id, quantity: 1 },
      });
      assert.equal(allergyRes.isError, true);
      assert.equal(parseToolPayload(allergyRes).error.code, 'ALLERGEN_CONFLICT');

      // 18b. Non-Jain dish blocked
      const dietRes = await client.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: nonJainDish.id, quantity: 1 },
      });
      assert.equal(dietRes.isError, true);
      assert.equal(parseToolPayload(dietRes).error.code, 'DIET_CONFLICT');

      // 19. Closed restaurant rejected
      const closedRes = await client.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: closedDish.id, quantity: 1 },
      });
      assert.equal(closedRes.isError, true);
      assert.equal(parseToolPayload(closedRes).error.code, 'RESTAURANT_CLOSED');

      // 20. High-value order (> ₹2,000) safeguard through MCP
      const addBig = await client.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: expensiveJainDish.id, quantity: 7 },
      });
      assert.equal(addBig.isError, undefined);

      const previewBig = parseToolPayload(
        await client.callTool({ name: 'preview_order', arguments: {} }),
      );
      assert.ok(previewBig.preview.total > 2000);
      assert.equal(previewBig.preview.requires_high_value_confirm, true);

      const unconfirmed = await client.callTool({
        name: 'place_order',
        arguments: { confirmation_id: previewBig.preview.confirmation_id },
      });
      assert.equal(unconfirmed.isError, true);
      assert.equal(parseToolPayload(unconfirmed).error.code, 'HIGH_VALUE_CONFIRM_REQUIRED');

      const confirmed = parseToolPayload(
        await client.callTool({
          name: 'place_order',
          arguments: {
            confirmation_id: previewBig.preview.confirmation_id,
            high_value_confirm: true,
          },
        }),
      );
      assert.equal(confirmed.ok, true);
      assert.equal(confirmed.order.status, 'placed');

      // Reuse rejected
      await client.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: expensiveJainDish.id, quantity: 1 },
      });
      const reuse = await client.callTool({
        name: 'place_order',
        arguments: {
          confirmation_id: previewBig.preview.confirmation_id,
          high_value_confirm: true,
        },
      });
      assert.equal(reuse.isError, true);
      assert.equal(parseToolPayload(reuse).error.code, 'CONFIRMATION_REUSED');
    } finally {
      await client.close();
    }
  });
});
