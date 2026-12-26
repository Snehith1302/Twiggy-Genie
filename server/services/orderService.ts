import type Database from 'better-sqlite3';
import crypto from 'node:crypto';
import {
  CONFIRMATION_TTL_MINUTES,
  HIGH_VALUE_THRESHOLD_INR,
  type CartItemView,
  type OrderConfirmation,
  type OrderEvent,
  type OrderRecord,
  type OrderStatus,
  type UserProfile,
} from '../../shared/types.ts';
import { AppError } from '../lib/errors.ts';
import { getCart } from './cartService.ts';
import { computeCartHash, evaluateDishSafety } from './safety.ts';

interface ConfirmationRow {
  confirmation_id: string;
  user_id: string;
  cart_hash: string;
  restaurant_id: string;
  subtotal: number;
  delivery_fee: number;
  tax: number;
  total: number;
  eta_minutes: number;
  delivery_address: string;
  requires_high_value_confirm: number;
  expires_at: string;
  consumed_at: string | null;
}

interface OrderRow {
  id: string;
  user_id: string;
  restaurant_id: string;
  confirmation_id: string;
  status: OrderStatus;
  items_json: string;
  subtotal: number;
  delivery_fee: number;
  tax: number;
  total: number;
  eta_minutes: number;
  delivery_address: string;
  cancel_reason: string | null;
  placed_at: string;
  updated_at: string;
}

const FORWARD_LIFECYCLE: readonly OrderStatus[] = [
  'placed',
  'confirmed',
  'preparing',
  'out_for_delivery',
  'delivered',
] as const;

const CANCELLABLE_STATUSES = new Set<OrderStatus>(['placed', 'confirmed']);

function mapConfirmationRow(row: ConfirmationRow): OrderConfirmation {
  return {
    confirmation_id: row.confirmation_id,
    user_id: row.user_id,
    cart_hash: row.cart_hash,
    restaurant_id: row.restaurant_id,
    subtotal: row.subtotal,
    delivery_fee: row.delivery_fee,
    tax: row.tax,
    total: row.total,
    eta_minutes: row.eta_minutes,
    delivery_address: row.delivery_address,
    requires_high_value_confirm: row.requires_high_value_confirm === 1,
    expires_at: row.expires_at,
    consumed_at: row.consumed_at,
  };
}

function mapOrderRow(row: OrderRow): OrderRecord {
  let items: CartItemView[] = [];
  try {
    const parsed = JSON.parse(row.items_json);
    if (Array.isArray(parsed)) {
      items = parsed as CartItemView[];
    }
  } catch {
    items = [];
  }

  return {
    id: row.id,
    user_id: row.user_id,
    restaurant_id: row.restaurant_id,
    confirmation_id: row.confirmation_id,
    status: row.status,
    items,
    subtotal: row.subtotal,
    delivery_fee: row.delivery_fee,
    tax: row.tax,
    total: row.total,
    eta_minutes: row.eta_minutes,
    delivery_address: row.delivery_address,
    cancel_reason: row.cancel_reason,
    placed_at: row.placed_at,
    updated_at: row.updated_at,
  };
}

function validateCartSafety(
  db: Database.Database,
  user: UserProfile,
  restaurantId: string,
  items: CartItemView[],
): void {
  const restRow = db
    .prepare('SELECT id, name, is_open FROM restaurants WHERE id = ?')
    .get(restaurantId) as { id: string; name: string; is_open: number } | undefined;

  if (!restRow) {
    throw new AppError(404, 'NOT_FOUND', `Restaurant '${restaurantId}' was not found.`);
  }
  if (restRow.is_open !== 1) {
    throw new AppError(
      409,
      'RESTAURANT_CLOSED',
      `${restRow.name} (${restRow.id}) is currently closed and cannot accept orders.`,
    );
  }

  for (const item of items) {
    const safety = evaluateDishSafety(
      user,
      {
        veg_type: item.veg_type,
        jain_friendly: item.jain_friendly,
        allergens: item.allergens,
      },
      { is_open: true },
    );
    if (!safety.safe) {
      throw new AppError(
        422,
        safety.status === 'blocked_allergen' ? 'ALLERGEN_CONFLICT' : 'DIET_CONFLICT',
        `Item '${item.name}' violates your profile constraints: ${safety.reasons.join(' ')}`,
        {
          dish_id: item.dish_id,
          conflicting_allergens: safety.conflicting_allergens,
        },
      );
    }
  }
}

export function previewOrder(
  db: Database.Database,
  user: UserProfile,
  input: { delivery_address?: string } = {},
): OrderConfirmation & { items: CartItemView[]; restaurant_name: string | null } {
  const cart = getCart(db, user);
  if (!cart.restaurant_id || cart.items.length === 0 || cart.eta_minutes === null) {
    throw new AppError(400, 'EMPTY_CART', 'Your cart is empty. Add items before previewing an order.');
  }

  validateCartSafety(db, user, cart.restaurant_id, cart.items);

  const deliveryAddress = input.delivery_address?.trim() || user.address;
  const cartHash = computeCartHash({
    user_id: user.id,
    restaurant_id: cart.restaurant_id,
    items: cart.items.map((item) => ({
      dish_id: item.dish_id,
      quantity: item.quantity,
      unit_price: item.unit_price,
    })),
    delivery_address: deliveryAddress,
  });

  const confirmationId = `cnf_${crypto.randomBytes(12).toString('base64url')}`;
  const expiresAt = new Date(Date.now() + CONFIRMATION_TTL_MINUTES * 60 * 1000).toISOString();
  const requiresHighValueConfirm = cart.total > HIGH_VALUE_THRESHOLD_INR;

  db.prepare(
    `INSERT INTO order_confirmations (
       confirmation_id, user_id, cart_hash, restaurant_id,
       subtotal, delivery_fee, tax, total, eta_minutes,
       delivery_address, requires_high_value_confirm, expires_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    confirmationId,
    user.id,
    cartHash,
    cart.restaurant_id,
    cart.subtotal,
    cart.delivery_fee,
    cart.tax,
    cart.total,
    cart.eta_minutes,
    deliveryAddress,
    requiresHighValueConfirm ? 1 : 0,
    expiresAt,
  );

  const row = db
    .prepare(
      `SELECT confirmation_id, user_id, cart_hash, restaurant_id,
              subtotal, delivery_fee, tax, total, eta_minutes,
              delivery_address, requires_high_value_confirm, expires_at, consumed_at
       FROM order_confirmations
       WHERE confirmation_id = ?`,
    )
    .get(confirmationId) as ConfirmationRow;

  return {
    ...mapConfirmationRow(row),
    items: cart.items,
    restaurant_name: cart.restaurant_name,
  };
}

export function placeOrder(
  db: Database.Database,
  user: UserProfile,
  input: { confirmation_id: string; high_value_confirm?: boolean },
): { order: OrderRecord; events: OrderEvent[]; restaurant_name: string | null } {
  const tx = db.transaction(() => {
    const conf = db
      .prepare(
        `SELECT confirmation_id, user_id, cart_hash, restaurant_id,
                subtotal, delivery_fee, tax, total, eta_minutes,
                delivery_address, requires_high_value_confirm, expires_at, consumed_at
         FROM order_confirmations
         WHERE confirmation_id = ?`,
      )
      .get(input.confirmation_id) as ConfirmationRow | undefined;

    // Never leak existence of another user's confirmation_id.
    if (!conf || conf.user_id !== user.id) {
      throw new AppError(404, 'NOT_FOUND', 'Order confirmation was not found.');
    }

    if (conf.consumed_at !== null) {
      throw new AppError(
        409,
        'CONFIRMATION_REUSED',
        'This confirmation ID has already been used. Call preview_order to generate a new confirmation.',
      );
    }

    if (Date.parse(conf.expires_at) <= Date.now()) {
      throw new AppError(
        409,
        'CONFIRMATION_EXPIRED',
        'This confirmation ID has expired. Call preview_order to refresh the bill and try again.',
      );
    }

    const cart = getCart(db, user);
    if (!cart.restaurant_id || cart.items.length === 0) {
      throw new AppError(400, 'EMPTY_CART', 'Your cart is empty.');
    }

    validateCartSafety(db, user, cart.restaurant_id, cart.items);

    const currentCartHash = computeCartHash({
      user_id: user.id,
      restaurant_id: cart.restaurant_id,
      items: cart.items.map((item) => ({
        dish_id: item.dish_id,
        quantity: item.quantity,
        unit_price: item.unit_price,
      })),
      delivery_address: conf.delivery_address,
    });

    if (currentCartHash !== conf.cart_hash) {
      throw new AppError(
        409,
        'CART_MODIFIED',
        'Your cart changed after the order preview. Call preview_order again to confirm the updated total.',
      );
    }

    if (conf.requires_high_value_confirm === 1 && !input.high_value_confirm) {
      throw new AppError(
        409,
        'HIGH_VALUE_CONFIRM_REQUIRED',
        `Orders above ₹${HIGH_VALUE_THRESHOLD_INR} require explicit second confirmation (high_value_confirm=true).`,
        {
          total: conf.total,
          threshold: HIGH_VALUE_THRESHOLD_INR,
          confirmation_id: conf.confirmation_id,
        },
      );
    }

    const consumeResult = db
      .prepare(
        `UPDATE order_confirmations
         SET consumed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE confirmation_id = ? AND user_id = ? AND consumed_at IS NULL`,
      )
      .run(conf.confirmation_id, user.id);

    if (consumeResult.changes !== 1) {
      throw new AppError(
        409,
        'CONFIRMATION_REUSED',
        'This confirmation ID has already been consumed.',
      );
    }

    const orderId = `ORD-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;

    db.prepare(
      `INSERT INTO orders (
         id, user_id, restaurant_id, confirmation_id, status,
         items_json, subtotal, delivery_fee, tax, total,
         eta_minutes, delivery_address
       ) VALUES (?, ?, ?, ?, 'placed', ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      orderId,
      user.id,
      conf.restaurant_id,
      conf.confirmation_id,
      JSON.stringify(cart.items),
      conf.subtotal,
      conf.delivery_fee,
      conf.tax,
      conf.total,
      conf.eta_minutes,
      conf.delivery_address,
    );

    db.prepare(
      `INSERT INTO order_events (order_id, status, note)
       VALUES (?, 'placed', ?)`,
    ).run(orderId, `Order placed for ₹${conf.total}.`);

    // Clear cart ONLY after successful placement inside the same transaction.
    db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
    db.prepare(
      `UPDATE carts
       SET restaurant_id = NULL,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE user_id = ?`,
    ).run(user.id);

    return { orderId, restaurantName: cart.restaurant_name };
  });

  const { orderId, restaurantName } = tx.immediate();
  const detail = getOrderById(db, user, orderId);
  return {
    ...detail,
    restaurant_name: restaurantName,
  };
}

export function listOrders(
  db: Database.Database,
  user: UserProfile,
): Array<OrderRecord & { restaurant_name: string | null }> {
  const rows = db
    .prepare(
      `SELECT
         o.id, o.user_id, o.restaurant_id, o.confirmation_id, o.status,
         o.items_json, o.subtotal, o.delivery_fee, o.tax, o.total,
         o.eta_minutes, o.delivery_address, o.cancel_reason, o.placed_at, o.updated_at,
         r.name AS restaurant_name
       FROM orders o
       LEFT JOIN restaurants r ON r.id = o.restaurant_id
       WHERE o.user_id = ?
       ORDER BY o.placed_at DESC, o.rowid DESC`,
    )
    .all(user.id) as Array<OrderRow & { restaurant_name: string | null }>;

  return rows.map((row) => ({
    ...mapOrderRow(row),
    restaurant_name: row.restaurant_name,
  }));
}

export function getOrderById(
  db: Database.Database,
  user: UserProfile,
  orderId: string,
): { order: OrderRecord; events: OrderEvent[]; restaurant_name: string | null } {
  const row = db
    .prepare(
      `SELECT
         o.id, o.user_id, o.restaurant_id, o.confirmation_id, o.status,
         o.items_json, o.subtotal, o.delivery_fee, o.tax, o.total,
         o.eta_minutes, o.delivery_address, o.cancel_reason, o.placed_at, o.updated_at,
         r.name AS restaurant_name
       FROM orders o
       LEFT JOIN restaurants r ON r.id = o.restaurant_id
       WHERE o.id = ? AND o.user_id = ?`,
    )
    .get(orderId, user.id) as (OrderRow & { restaurant_name: string | null }) | undefined;

  if (!row) {
    throw new AppError(404, 'NOT_FOUND', `Order '${orderId}' was not found.`);
  }

  const events = db
    .prepare(
      `SELECT id, order_id, status, note, created_at
       FROM order_events
       WHERE order_id = ?
       ORDER BY id ASC`,
    )
    .all(orderId) as OrderEvent[];

  return {
    order: mapOrderRow(row),
    events,
    restaurant_name: row.restaurant_name,
  };
}

export function cancelOrder(
  db: Database.Database,
  user: UserProfile,
  orderId: string,
  reason?: string,
): { order: OrderRecord; events: OrderEvent[]; restaurant_name: string | null } {
  const tx = db.transaction(() => {
    const row = db
      .prepare('SELECT id, user_id, status FROM orders WHERE id = ? AND user_id = ?')
      .get(orderId, user.id) as { id: string; user_id: string; status: OrderStatus } | undefined;

    if (!row) {
      throw new AppError(404, 'NOT_FOUND', `Order '${orderId}' was not found.`);
    }

    if (!CANCELLABLE_STATUSES.has(row.status)) {
      throw new AppError(
        409,
        'ORDER_NOT_CANCELLABLE',
        `Order '${orderId}' cannot be cancelled once it is '${row.status}'. Cancellation is allowed only in 'placed' or 'confirmed' status.`,
        { current_status: row.status },
      );
    }

    const cleanReason = reason?.trim() || 'Cancelled by user';
    db.prepare(
      `UPDATE orders
       SET status = 'cancelled',
           cancel_reason = ?,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ? AND user_id = ?`,
    ).run(cleanReason, orderId, user.id);

    db.prepare(
      `INSERT INTO order_events (order_id, status, note)
       VALUES (?, 'cancelled', ?)`,
    ).run(orderId, cleanReason);
  });

  tx();
  return getOrderById(db, user, orderId);
}

export function simulateOrderStatus(
  db: Database.Database,
  user: UserProfile,
  orderId: string,
  targetStatus?: OrderStatus,
  note?: string,
): { order: OrderRecord; events: OrderEvent[]; restaurant_name: string | null } {
  const tx = db.transaction(() => {
    const row = db
      .prepare('SELECT id, user_id, status FROM orders WHERE id = ? AND user_id = ?')
      .get(orderId, user.id) as { id: string; user_id: string; status: OrderStatus } | undefined;

    if (!row) {
      throw new AppError(404, 'NOT_FOUND', `Order '${orderId}' was not found.`);
    }

    if (row.status === 'cancelled' || row.status === 'delivered') {
      throw new AppError(
        409,
        'INVALID_STATUS_TRANSITION',
        `Order '${orderId}' is already in terminal status '${row.status}'.`,
        { current_status: row.status },
      );
    }

    const currentIdx = FORWARD_LIFECYCLE.indexOf(row.status);
    const nextExpected = FORWARD_LIFECYCLE[currentIdx + 1];

    if (targetStatus !== undefined && targetStatus !== nextExpected) {
      throw new AppError(
        409,
        'INVALID_STATUS_TRANSITION',
        `Invalid status transition from '${row.status}' to '${targetStatus}'. Next valid status is '${nextExpected}'.`,
        { current_status: row.status, requested_status: targetStatus, expected_next: nextExpected },
      );
    }

    const nextStatus = targetStatus ?? nextExpected;
    const eventNote =
      note?.trim() ||
      (nextStatus === 'confirmed'
        ? 'Restaurant accepted your order.'
        : nextStatus === 'preparing'
          ? 'Kitchen is preparing your dishes.'
          : nextStatus === 'out_for_delivery'
            ? 'Delivery partner picked up your order.'
            : 'Order delivered.');

    db.prepare(
      `UPDATE orders
       SET status = ?,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ? AND user_id = ?`,
    ).run(nextStatus, orderId, user.id);

    db.prepare(
      `INSERT INTO order_events (order_id, status, note)
       VALUES (?, ?, ?)`,
    ).run(orderId, nextStatus, eventNote);
  });

  tx();
  return getOrderById(db, user, orderId);
}
