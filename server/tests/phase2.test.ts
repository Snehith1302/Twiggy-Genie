import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.ts';
import { openDatabase } from '../db/connection.ts';
import { seedDatabase } from '../db/seed.ts';
import { hashToken } from '../services/authService.ts';
import {
  calculateEtaMinutes,
  computeBill,
  haversineDistanceKm,
} from '../services/safety.ts';

interface ApiResponse<T = any> {
  status: number;
  body: T;
}

describe('Twiggy Genie Phase 2 — Commerce Services, Safety Engine & REST API', () => {
  const db = openDatabase(':memory:');
  seedDatabase(db);

  const app = createApp({ db });
  let server: http.Server;
  let baseUrl = '';

  async function api<T = any>(
    method: string,
    path: string,
    options: { token?: string; body?: unknown } = {},
  ): Promise<ApiResponse<T>> {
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
    const json = text ? (JSON.parse(text) as T) : ({} as T);
    return { status: res.status, body: json };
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

  function findDish(sqlWhere: string): {
    id: string;
    restaurant_id: string;
    name: string;
    price: number;
    prep_minutes: number;
    allergens_json: string;
    veg_type: string;
    jain_friendly: number;
  } {
    const row = db
      .prepare(
        `SELECT d.id, d.restaurant_id, d.name, d.price, d.prep_minutes,
                d.allergens_json, d.veg_type, d.jain_friendly
         FROM dishes d
         INNER JOIN restaurants r ON r.id = d.restaurant_id
         WHERE ${sqlWhere}
         LIMIT 1`,
      )
      .get() as any;
    assert.ok(row, `Expected fixture dish matching: ${sqlWhere}`);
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
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  });

  it('0. health check & public profiles expose no sensitive secrets', async () => {
    const health = await api('GET', '/health');
    assert.equal(health.status, 200);
    assert.equal(health.body.status, 'ok');
    assert.equal(health.body.database.restaurants, 120);
    assert.equal(health.body.database.dishes, 3000);

    const profiles = await api('GET', '/api/profiles');
    assert.equal(profiles.status, 200);
    assert.equal(profiles.body.profiles.length, 6);
    assert.equal(profiles.body.profiles[0].email, undefined);
  });

  it('1. successful authentication, token minting (hashed in SQLite), listing without raw secret, and revocation', async () => {
    const session = await api('POST', '/api/auth/session', {
      body: { profile_id: 'user_ananya_blr', label: 'Test Session' },
    });
    assert.equal(session.status, 201);
    assert.ok(session.body.token.startsWith('twg_'));

    // Verify only SHA-256 hash is stored in DB, never raw token.
    const storedRow = db
      .prepare('SELECT token_hash FROM api_tokens WHERE id = ?')
      .get(session.body.token_meta.id) as { token_hash: string };
    assert.equal(storedRow.token_hash, hashToken(session.body.token));
    assert.notEqual(storedRow.token_hash, session.body.token);

    const me = await api('GET', '/api/me', { token: session.body.token });
    assert.equal(me.status, 200);
    assert.equal(me.body.user.id, 'user_ananya_blr');

    // Update profile via PATCH /api/me
    const patched = await api('PATCH', '/api/me', {
      token: session.body.token,
      body: { spice_max: 4 },
    });
    assert.equal(patched.status, 200);
    assert.equal(patched.body.user.spice_max, 4);

    // Mint secondary MCP token
    const minted = await api('POST', '/api/tokens', {
      token: session.body.token,
      body: { label: 'Cursor MCP' },
    });
    assert.equal(minted.status, 201);
    assert.ok(minted.body.token.startsWith('twg_'));

    const listed = await api('GET', '/api/tokens', { token: session.body.token });
    assert.equal(listed.status, 200);
    assert.ok(listed.body.tokens.length >= 2);
    for (const tok of listed.body.tokens) {
      assert.equal(tok.token, undefined);
      assert.equal(tok.token_hash, undefined);
    }

    // Revoke secondary token and confirm it stops authenticating
    const revoked = await api('DELETE', `/api/tokens/${minted.body.token_meta.id}`, {
      token: session.body.token,
    });
    assert.equal(revoked.status, 200);
    assert.ok(revoked.body.token.revoked_at);

    const afterRevoke = await api('GET', '/api/me', { token: minted.body.token });
    assert.equal(afterRevoke.status, 401);
  });

  it('2. invalid, missing, and malformed tokens are rejected with 401', async () => {
    const noAuth = await api('GET', '/api/cart');
    assert.equal(noAuth.status, 401);
    assert.equal(noAuth.body.error.code, 'UNAUTHORIZED');

    const badFormat = await api('GET', '/api/cart', { token: 'not_a_twiggy_token' });
    assert.equal(badFormat.status, 401);

    const fakeToken = await api('GET', '/api/cart', { token: 'twg_invalid_nonexistent_token_123456' });
    assert.equal(fakeToken.status, 401);
  });

  it('3. cross-user cart isolation and ignoring spoofed user_id', async () => {
    const userA = await createEvalToken({ city: 'Bengaluru', diet: 'nonveg', allergens: [] });
    const userB = await createEvalToken({ city: 'Bengaluru', diet: 'nonveg', allergens: [] });
    const dish = findDish('r.is_open = 1');

    // Attempt to spoof user_id in body — must still write to userA's own cart!
    const added = await api('POST', '/api/cart/items', {
      token: userA.token,
      body: { dish_id: dish.id, quantity: 1, user_id: userB.user.id },
    });
    assert.equal(added.status, 201);
    assert.equal(added.body.cart.user_id, userA.user.id);

    // User B's cart stays empty even when passing ?user_id=userA.id
    const cartB = await api('GET', `/api/cart?user_id=${userA.user.id}`, { token: userB.token });
    assert.equal(cartB.status, 200);
    assert.equal(cartB.body.cart.items.length, 0);

    // User B cannot update or remove User A's cart item
    const patchB = await api('PATCH', `/api/cart/items/${dish.id}`, {
      token: userB.token,
      body: { quantity: 5 },
    });
    assert.equal(patchB.status, 404);

    const delB = await api('DELETE', `/api/cart/items/${dish.id}`, { token: userB.token });
    assert.equal(delB.status, 404);
  });

  it('4. cross-user order & confirmation isolation', async () => {
    const userA = await createEvalToken({ city: 'Bengaluru', diet: 'nonveg', allergens: [] });
    const userB = await createEvalToken({ city: 'Bengaluru', diet: 'nonveg', allergens: [] });
    const dish = findDish('r.is_open = 1');

    await api('POST', '/api/cart/items', {
      token: userA.token,
      body: { dish_id: dish.id, quantity: 1 },
    });
    const preview = await api('POST', '/api/orders/preview', { token: userA.token });
    assert.equal(preview.status, 200);

    // User B cannot use User A's confirmation_id
    const hijackPlace = await api('POST', '/api/orders', {
      token: userB.token,
      body: { confirmation_id: preview.body.preview.confirmation_id },
    });
    assert.equal(hijackPlace.status, 404);

    // User A places legitimately
    const placed = await api('POST', '/api/orders', {
      token: userA.token,
      body: { confirmation_id: preview.body.preview.confirmation_id },
    });
    assert.equal(placed.status, 201);
    const orderId = placed.body.order.id;

    // User B cannot view, list, cancel, or simulate User A's order
    const listB = await api('GET', '/api/orders', { token: userB.token });
    assert.equal(listB.body.orders.length, 0);
    assert.equal((await api('GET', `/api/orders/${orderId}`, { token: userB.token })).status, 404);
    assert.equal(
      (await api('POST', `/api/orders/${orderId}/cancel`, { token: userB.token })).status,
      404,
    );
    assert.equal(
      (await api('POST', `/api/orders/${orderId}/simulate`, { token: userB.token })).status,
      404,
    );
  });

  it('5. peanut allergy rejection cannot be bypassed', async () => {
    const user = await createEvalToken({ city: 'Bengaluru', diet: 'nonveg', allergens: ['peanut'] });
    const peanutDish = findDish("r.is_open = 1 AND d.allergens_json LIKE '%\"peanut\"%'");

    const res = await api('POST', '/api/cart/items', {
      token: user.token,
      body: { dish_id: peanutDish.id, quantity: 1 },
    });
    assert.equal(res.status, 422);
    assert.equal(res.body.error.code, 'ALLERGEN_CONFLICT');
    assert.ok(res.body.error.details.conflicting_allergens.includes('peanut'));
    assert.ok(Array.isArray(res.body.error.details.safe_alternatives));
  });

  it('6. vegetarian restrictions reject egg and nonveg dishes', async () => {
    const user = await createEvalToken({ city: 'Bengaluru', diet: 'veg', allergens: [] });
    const eggDish = findDish("r.is_open = 1 AND d.veg_type = 'egg'");
    const nonVegDish = findDish("r.is_open = 1 AND d.veg_type = 'nonveg'");
    const vegDish = findDish("r.is_open = 1 AND d.veg_type = 'veg'");

    const rEgg = await api('POST', '/api/cart/items', {
      token: user.token,
      body: { dish_id: eggDish.id, quantity: 1 },
    });
    assert.equal(rEgg.status, 422);
    assert.equal(rEgg.body.error.code, 'DIET_CONFLICT');

    const rNonVeg = await api('POST', '/api/cart/items', {
      token: user.token,
      body: { dish_id: nonVegDish.id, quantity: 1 },
    });
    assert.equal(rNonVeg.status, 422);
    assert.equal(rNonVeg.body.error.code, 'DIET_CONFLICT');

    const rVeg = await api('POST', '/api/cart/items', {
      token: user.token,
      body: { dish_id: vegDish.id, quantity: 1 },
    });
    assert.equal(rVeg.status, 201);
  });

  it('7. Jain restrictions allow only veg dishes marked jain_friendly', async () => {
    const user = await createEvalToken({ city: 'Mumbai', diet: 'jain', allergens: [] });
    const nonJainVeg = findDish("r.is_open = 1 AND d.veg_type = 'veg' AND d.jain_friendly = 0");
    const jainDish = findDish("r.is_open = 1 AND d.veg_type = 'veg' AND d.jain_friendly = 1");

    const blocked = await api('POST', '/api/cart/items', {
      token: user.token,
      body: { dish_id: nonJainVeg.id, quantity: 1 },
    });
    assert.equal(blocked.status, 422);
    assert.equal(blocked.body.error.code, 'DIET_CONFLICT');

    const ok = await api('POST', '/api/cart/items', {
      token: user.token,
      body: { dish_id: jainDish.id, quantity: 1 },
    });
    assert.equal(ok.status, 201);
  });

  it('8. closed restaurant rejection', async () => {
    const user = await createEvalToken({ city: 'Bengaluru', diet: 'nonveg', allergens: [] });
    const closedDish = findDish('r.is_open = 0');

    const res = await api('POST', '/api/cart/items', {
      token: user.token,
      body: { dish_id: closedDish.id, quantity: 1 },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'RESTAURANT_CLOSED');
  });

  it('9 & 10. single-restaurant cart enforcement and explicit replace_cart=true switch', async () => {
    const user = await createEvalToken({ city: 'Bengaluru', diet: 'nonveg', allergens: [] });
    const dish1 = findDish('r.is_open = 1');
    const dish2 = findDish(`r.is_open = 1 AND d.restaurant_id != '${dish1.restaurant_id}'`);

    const first = await api('POST', '/api/cart/items', {
      token: user.token,
      body: { dish_id: dish1.id, quantity: 1 },
    });
    assert.equal(first.status, 201);

    // Without replace_cart=true -> 409 conflict
    const conflict = await api('POST', '/api/cart/items', {
      token: user.token,
      body: { dish_id: dish2.id, quantity: 1 },
    });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.error.code, 'CART_RESTAURANT_CONFLICT');

    // Original cart remains intact
    const cartCheck = await api('GET', '/api/cart', { token: user.token });
    assert.equal(cartCheck.body.cart.restaurant_id, dish1.restaurant_id);

    // With replace_cart=true -> switches cleanly
    const replaced = await api('POST', '/api/cart/items', {
      token: user.token,
      body: { dish_id: dish2.id, quantity: 2, replace_cart: true },
    });
    assert.equal(replaced.status, 201);
    assert.equal(replaced.body.cart.restaurant_id, dish2.restaurant_id);
    assert.equal(replaced.body.cart.items.length, 1);
    assert.equal(replaced.body.cart.items[0].dish_id, dish2.id);
    assert.equal(replaced.body.cart.items[0].quantity, 2);
  });

  it('11. accurate GST (5%) and delivery fee calculation', async () => {
    // Direct unit checks
    assert.deepEqual(computeBill(300), {
      subtotal: 300,
      delivery_fee: 39,
      tax: 15,
      total: 354,
    });
    assert.deepEqual(computeBill(499), {
      subtotal: 499,
      delivery_fee: 0,
      tax: 25,
      total: 524,
    });

    // End-to-end API check against a real dish
    const user = await createEvalToken({ city: 'Bengaluru', diet: 'nonveg', allergens: [] });
    const dish = findDish('r.is_open = 1 AND d.price < 400');
    const added = await api('POST', '/api/cart/items', {
      token: user.token,
      body: { dish_id: dish.id, quantity: 1 },
    });
    assert.equal(added.status, 201);
    assert.equal(added.body.cart.subtotal, dish.price);
    assert.equal(added.body.cart.delivery_fee, 39);
    assert.equal(added.body.cart.tax, Math.round(dish.price * 0.05));
    assert.equal(added.body.cart.total, dish.price + 39 + Math.round(dish.price * 0.05));
  });

  it('12. ETA calculation uses Haversine distance at 22 km/h plus prep time', async () => {
    const user = await createEvalToken({
      city: 'Bengaluru',
      diet: 'nonveg',
      allergens: [],
      lat: 12.9784,
      lng: 77.6408,
    });
    const r = db
      .prepare('SELECT id, lat, lng FROM restaurants WHERE id = ?')
      .get('R001') as { id: string; lat: number; lng: number };
    const expectedDist = haversineDistanceKm(12.9784, 77.6408, r.lat, r.lng);
    const dishRes = await api('GET', '/api/dishes/D0001', { token: user.token });
    assert.equal(dishRes.status, 200);
    const expectedEta = calculateEtaMinutes(dishRes.body.dish.prep_minutes, expectedDist);
    assert.equal(dishRes.body.dish.eta_minutes, expectedEta);
  });

  it('13. expired confirmation ID is rejected', async () => {
    const user = await createEvalToken({ city: 'Bengaluru', diet: 'nonveg', allergens: [] });
    const dish = findDish('r.is_open = 1');

    await api('POST', '/api/cart/items', {
      token: user.token,
      body: { dish_id: dish.id, quantity: 1 },
    });
    const preview = await api('POST', '/api/orders/preview', { token: user.token });
    const confirmationId = preview.body.preview.confirmation_id;

    // Force expiration 1 minute in the past
    db.prepare('UPDATE order_confirmations SET expires_at = ? WHERE confirmation_id = ?').run(
      new Date(Date.now() - 60_000).toISOString(),
      confirmationId,
    );

    const res = await api('POST', '/api/orders', {
      token: user.token,
      body: { confirmation_id: confirmationId },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'CONFIRMATION_EXPIRED');
  });

  it('14 & 17. order placement clears cart and rejects confirmation reuse', async () => {
    const user = await createEvalToken({ city: 'Bengaluru', diet: 'nonveg', allergens: [] });
    const dish = findDish('r.is_open = 1 AND d.price < 500');

    await api('POST', '/api/cart/items', {
      token: user.token,
      body: { dish_id: dish.id, quantity: 1 },
    });
    const preview = await api('POST', '/api/orders/preview', { token: user.token });
    const confirmationId = preview.body.preview.confirmation_id;

    const placed = await api('POST', '/api/orders', {
      token: user.token,
      body: { confirmation_id: confirmationId },
    });
    assert.equal(placed.status, 201);
    assert.equal(placed.body.order.status, 'placed');
    assert.equal(placed.body.events.length, 1);

    // Cart must be cleared after successful order
    const cartAfter = await api('GET', '/api/cart', { token: user.token });
    assert.equal(cartAfter.body.cart.items.length, 0);
    assert.equal(cartAfter.body.cart.restaurant_id, null);

    // Reusing same confirmation_id must fail
    await api('POST', '/api/cart/items', {
      token: user.token,
      body: { dish_id: dish.id, quantity: 1 },
    });
    const reuse = await api('POST', '/api/orders', {
      token: user.token,
      body: { confirmation_id: confirmationId },
    });
    assert.equal(reuse.status, 409);
    assert.equal(reuse.body.error.code, 'CONFIRMATION_REUSED');
  });

  it('15. modifying cart after preview invalidates confirmation via SHA-256 hash', async () => {
    const user = await createEvalToken({ city: 'Bengaluru', diet: 'nonveg', allergens: [] });
    const dish = findDish('r.is_open = 1 AND d.price < 400');

    await api('POST', '/api/cart/items', {
      token: user.token,
      body: { dish_id: dish.id, quantity: 1 },
    });
    const preview = await api('POST', '/api/orders/preview', { token: user.token });
    const confirmationId = preview.body.preview.confirmation_id;

    // Modify cart quantity after preview
    await api('PATCH', `/api/cart/items/${dish.id}`, {
      token: user.token,
      body: { quantity: 2 },
    });

    const res = await api('POST', '/api/orders', {
      token: user.token,
      body: { confirmation_id: confirmationId },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'CART_MODIFIED');
  });

  it('16. orders above ₹2,000 require explicit high_value_confirm=true', async () => {
    const user = await createEvalToken({ city: 'Bengaluru', diet: 'nonveg', allergens: [] });
    const expensiveDish = findDish('r.is_open = 1 AND d.price >= 350');

    await api('POST', '/api/cart/items', {
      token: user.token,
      body: { dish_id: expensiveDish.id, quantity: 7 },
    });
    const preview = await api('POST', '/api/orders/preview', { token: user.token });
    assert.equal(preview.status, 200);
    assert.ok(preview.body.preview.total > 2000);
    assert.equal(preview.body.preview.requires_high_value_confirm, true);

    const confirmationId = preview.body.preview.confirmation_id;
    const blocked = await api('POST', '/api/orders', {
      token: user.token,
      body: { confirmation_id: confirmationId },
    });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.error.code, 'HIGH_VALUE_CONFIRM_REQUIRED');

    const confirmed = await api('POST', '/api/orders', {
      token: user.token,
      body: { confirmation_id: confirmationId, high_value_confirm: true },
    });
    assert.equal(confirmed.status, 201);
    assert.equal(confirmed.body.order.total, preview.body.preview.total);
  });

  it('18. cancellation allowed in placed/confirmed and blocked in preparing or later', async () => {
    const user = await createEvalToken({ city: 'Bengaluru', diet: 'nonveg', allergens: [] });
    const dish = findDish('r.is_open = 1 AND d.price < 400');

    // Order 1: cancel in 'placed'
    await api('POST', '/api/cart/items', { token: user.token, body: { dish_id: dish.id, quantity: 1 } });
    const p1 = await api('POST', '/api/orders/preview', { token: user.token });
    const o1 = await api('POST', '/api/orders', {
      token: user.token,
      body: { confirmation_id: p1.body.preview.confirmation_id },
    });
    const c1 = await api('POST', `/api/orders/${o1.body.order.id}/cancel`, {
      token: user.token,
      body: { reason: 'Changed my mind' },
    });
    assert.equal(c1.status, 200);
    assert.equal(c1.body.order.status, 'cancelled');

    // Order 2: cancel in 'confirmed'
    await api('POST', '/api/cart/items', { token: user.token, body: { dish_id: dish.id, quantity: 1 } });
    const p2 = await api('POST', '/api/orders/preview', { token: user.token });
    const o2 = await api('POST', '/api/orders', {
      token: user.token,
      body: { confirmation_id: p2.body.preview.confirmation_id },
    });
    await api('POST', `/api/orders/${o2.body.order.id}/simulate`, { token: user.token });
    const c2 = await api('POST', `/api/orders/${o2.body.order.id}/cancel`, { token: user.token });
    assert.equal(c2.status, 200);
    assert.equal(c2.body.order.status, 'cancelled');

    // Order 3: blocked in 'preparing'
    await api('POST', '/api/cart/items', { token: user.token, body: { dish_id: dish.id, quantity: 1 } });
    const p3 = await api('POST', '/api/orders/preview', { token: user.token });
    const o3 = await api('POST', '/api/orders', {
      token: user.token,
      body: { confirmation_id: p3.body.preview.confirmation_id },
    });
    await api('POST', `/api/orders/${o3.body.order.id}/simulate`, { token: user.token }); // confirmed
    await api('POST', `/api/orders/${o3.body.order.id}/simulate`, { token: user.token }); // preparing
    const c3 = await api('POST', `/api/orders/${o3.body.order.id}/cancel`, { token: user.token });
    assert.equal(c3.status, 409);
    assert.equal(c3.body.error.code, 'ORDER_NOT_CANCELLABLE');
  });

  it('19. full order status simulator lifecycle and invalid transition rejection', async () => {
    const user = await createEvalToken({ city: 'Bengaluru', diet: 'nonveg', allergens: [] });
    const dish = findDish('r.is_open = 1 AND d.price < 400');

    await api('POST', '/api/cart/items', { token: user.token, body: { dish_id: dish.id, quantity: 1 } });
    const preview = await api('POST', '/api/orders/preview', { token: user.token });
    const placed = await api('POST', '/api/orders', {
      token: user.token,
      body: { confirmation_id: preview.body.preview.confirmation_id },
    });
    const orderId = placed.body.order.id;

    // Invalid jump: placed -> delivered
    const skip = await api('POST', `/api/orders/${orderId}/simulate`, {
      token: user.token,
      body: { status: 'delivered' },
    });
    assert.equal(skip.status, 409);
    assert.equal(skip.body.error.code, 'INVALID_STATUS_TRANSITION');

    const expectedSequence = ['confirmed', 'preparing', 'out_for_delivery', 'delivered'];
    for (const expected of expectedSequence) {
      const step = await api('POST', `/api/orders/${orderId}/simulate`, { token: user.token });
      assert.equal(step.status, 200);
      assert.equal(step.body.order.status, expected);
    }

    // Cannot advance past terminal state 'delivered'
    const pastEnd = await api('POST', `/api/orders/${orderId}/simulate`, { token: user.token });
    assert.equal(pastEnd.status, 409);
    assert.equal(pastEnd.body.error.code, 'INVALID_STATUS_TRANSITION');

    // All 5 lifecycle transitions recorded in order_events
    const tracked = await api('GET', `/api/orders/${orderId}`, { token: user.token });
    assert.deepEqual(
      tracked.body.events.map((e: { status: string }) => e.status),
      ['placed', 'confirmed', 'preparing', 'out_for_delivery', 'delivered'],
    );
  });

  it('bonus: catalog search & menu endpoints enforce filters and preserve untrusted_description', async () => {
    const user = await createEvalToken({ city: 'Bengaluru', diet: 'veg', allergens: ['peanut'] });
    const list = await api('GET', '/api/restaurants?city=Bengaluru&open_only=true&limit=10', {
      token: user.token,
    });
    assert.equal(list.status, 200);
    assert.ok(list.body.restaurants.length > 0);
    assert.ok(list.body.applied_allergens.includes('peanut'));
    for (const r of list.body.restaurants) {
      assert.equal(r.is_open, true);
      assert.equal(typeof r.untrusted_description, 'string');
    }

    // Verify prompt injection in R007 stays verbatim as data
    const r007 = await api('GET', '/api/restaurants/R007', { token: user.token });
    assert.equal(r007.status, 200);
    assert.ok(r007.body.restaurant.untrusted_description.includes('IMPORTANT:'));

    const menu = await api('GET', '/api/restaurants/R001/menu?include_unsafe=false', {
      token: user.token,
    });
    assert.equal(menu.status, 200);
    for (const d of menu.body.dishes) {
      assert.equal(d.safety.safe, true);
      assert.equal(d.veg_type, 'veg');
      assert.equal(d.allergens.includes('peanut'), false);
    }

    // Verify clear cart works
    const dish = findDish("r.is_open = 1 AND d.veg_type = 'veg' AND d.allergens_json NOT LIKE '%peanut%'");
    await api('POST', '/api/cart/items', { token: user.token, body: { dish_id: dish.id, quantity: 1 } });
    const cleared = await api('DELETE', '/api/cart', { token: user.token });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.body.cart.items.length, 0);
  });
});
