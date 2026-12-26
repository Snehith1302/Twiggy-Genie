import type Database from 'better-sqlite3';
import type {
  CartItemView,
  CartView,
  UserProfile,
  VegType,
} from '../../shared/types.ts';
import { AppError } from '../lib/errors.ts';
import { findSafeAlternatives } from './catalogService.ts';
import {
  calculateEtaMinutes,
  computeBill,
  evaluateDishSafety,
  haversineDistanceKm,
  parseAllergensJson,
} from './safety.ts';

interface CartMetaRow {
  user_id: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  restaurant_lat: number | null;
  restaurant_lng: number | null;
  restaurant_is_open: number | null;
  updated_at: string | null;
}

interface CartItemJoinRow {
  dish_id: string;
  quantity: number;
  unit_price_snapshot: number;
  name: string;
  veg_type: VegType;
  jain_friendly: number;
  spice_level: number;
  allergens_json: string;
  current_price: number;
  prep_minutes: number;
}

interface DishWithRestaurantRow {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: number;
  spice_level: number;
  allergens_json: string;
  price: number;
  prep_minutes: number;
  rating: number;
  restaurant_name: string;
  restaurant_is_open: number;
}

export interface ExtendedCartView extends CartView {
  budget_status: 'no_budget' | 'within_budget' | 'over_budget';
  budget_limit: number | null;
}

export function getCart(db: Database.Database, user: UserProfile): ExtendedCartView {
  const cartRow = db
    .prepare(
      `SELECT
         c.user_id,
         c.restaurant_id,
         c.updated_at,
         r.name AS restaurant_name,
         r.lat AS restaurant_lat,
         r.lng AS restaurant_lng,
         r.is_open AS restaurant_is_open
       FROM carts c
       LEFT JOIN restaurants r ON r.id = c.restaurant_id
       WHERE c.user_id = ?`,
    )
    .get(user.id) as CartMetaRow | undefined;

  if (!cartRow || !cartRow.restaurant_id) {
    return {
      user_id: user.id,
      restaurant_id: null,
      restaurant_name: null,
      items: [],
      subtotal: 0,
      delivery_fee: 0,
      tax: 0,
      total: 0,
      eta_minutes: null,
      updated_at: cartRow?.updated_at ?? null,
      budget_status: 'no_budget',
      budget_limit: user.budget_default,
    };
  }

  const itemRows = db
    .prepare(
      `SELECT
         ci.dish_id,
         ci.quantity,
         ci.unit_price_snapshot,
         d.name,
         d.veg_type,
         d.jain_friendly,
         d.spice_level,
         d.allergens_json,
         d.price AS current_price,
         d.prep_minutes
       FROM cart_items ci
       INNER JOIN dishes d ON d.id = ci.dish_id
       WHERE ci.user_id = ?
       ORDER BY ci.added_at ASC, ci.dish_id ASC`,
    )
    .all(user.id) as CartItemJoinRow[];

  if (itemRows.length === 0) {
    return {
      user_id: user.id,
      restaurant_id: null,
      restaurant_name: null,
      items: [],
      subtotal: 0,
      delivery_fee: 0,
      tax: 0,
      total: 0,
      eta_minutes: null,
      updated_at: cartRow.updated_at,
      budget_status: 'no_budget',
      budget_limit: user.budget_default,
    };
  }

  const items: CartItemView[] = itemRows.map((row) => {
    const unitPrice = row.current_price;
    return {
      dish_id: row.dish_id,
      name: row.name,
      veg_type: row.veg_type,
      jain_friendly: row.jain_friendly === 1,
      spice_level: row.spice_level,
      allergens: parseAllergensJson(row.allergens_json),
      quantity: row.quantity,
      unit_price: unitPrice,
      line_total: unitPrice * row.quantity,
      prep_minutes: row.prep_minutes,
    };
  });

  const subtotal = items.reduce((sum, item) => sum + item.line_total, 0);
  const bill = computeBill(subtotal);
  const maxPrepMinutes = Math.max(...items.map((item) => item.prep_minutes));
  const distanceKm =
    cartRow.restaurant_lat !== null && cartRow.restaurant_lng !== null
      ? haversineDistanceKm(user.lat, user.lng, cartRow.restaurant_lat, cartRow.restaurant_lng)
      : 0;
  const etaMinutes = calculateEtaMinutes(maxPrepMinutes, distanceKm);

  const budgetStatus: ExtendedCartView['budget_status'] =
    user.budget_default === null
      ? 'no_budget'
      : bill.total <= user.budget_default
        ? 'within_budget'
        : 'over_budget';

  return {
    user_id: user.id,
    restaurant_id: cartRow.restaurant_id,
    restaurant_name: cartRow.restaurant_name,
    items,
    subtotal: bill.subtotal,
    delivery_fee: bill.delivery_fee,
    tax: bill.tax,
    total: bill.total,
    eta_minutes: etaMinutes,
    updated_at: cartRow.updated_at,
    budget_status: budgetStatus,
    budget_limit: user.budget_default,
  };
}

export function addToCart(
  db: Database.Database,
  user: UserProfile,
  input: { dish_id: string; quantity: number; replace_cart?: boolean },
): ExtendedCartView {
  const tx = db.transaction(() => {
    const dishRow = db
      .prepare(
        `SELECT
           d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly,
           d.spice_level, d.allergens_json, d.price, d.prep_minutes, d.rating,
           r.name AS restaurant_name, r.is_open AS restaurant_is_open
         FROM dishes d
         INNER JOIN restaurants r ON r.id = d.restaurant_id
         WHERE d.id = ?`,
      )
      .get(input.dish_id) as DishWithRestaurantRow | undefined;

    if (!dishRow) {
      throw new AppError(404, 'NOT_FOUND', `Dish '${input.dish_id}' was not found.`);
    }

    const dishAllergens = parseAllergensJson(dishRow.allergens_json);
    const safety = evaluateDishSafety(
      user,
      {
        veg_type: dishRow.veg_type,
        jain_friendly: dishRow.jain_friendly === 1,
        allergens: dishAllergens,
      },
      { is_open: dishRow.restaurant_is_open === 1 },
    );

    if (!safety.safe) {
      if (safety.status === 'blocked_closed') {
        throw new AppError(
          409,
          'RESTAURANT_CLOSED',
          `${dishRow.restaurant_name} (${dishRow.restaurant_id}) is currently closed and cannot accept orders.`,
          {
            restaurant_id: dishRow.restaurant_id,
            restaurant_name: dishRow.restaurant_name,
          },
        );
      }

      const alternatives = findSafeAlternatives(db, user, dishRow.restaurant_id, dishRow.id, 3);

      if (safety.status === 'blocked_allergen') {
        throw new AppError(
          422,
          'ALLERGEN_CONFLICT',
          `${dishRow.name} contains allergen(s) blocked by your profile: ${safety.conflicting_allergens.join(', ')}.`,
          {
            dish_id: dishRow.id,
            dish_name: dishRow.name,
            conflicting_allergens: safety.conflicting_allergens,
            safe_alternatives: alternatives,
          },
        );
      }

      throw new AppError(
        422,
        'DIET_CONFLICT',
        safety.reasons.join(' '),
        {
          dish_id: dishRow.id,
          dish_name: dishRow.name,
          user_diet: user.diet,
          dish_veg_type: dishRow.veg_type,
          jain_friendly: dishRow.jain_friendly === 1,
          safe_alternatives: alternatives,
        },
      );
    }

    const existingCart = db
      .prepare('SELECT user_id, restaurant_id FROM carts WHERE user_id = ?')
      .get(user.id) as { user_id: string; restaurant_id: string | null } | undefined;

    const existingItemCount = (
      db
        .prepare('SELECT COUNT(*) AS count FROM cart_items WHERE user_id = ?')
        .get(user.id) as { count: number }
    ).count;

    if (
      existingCart &&
      existingCart.restaurant_id !== null &&
      existingItemCount > 0 &&
      existingCart.restaurant_id !== dishRow.restaurant_id
    ) {
      if (!input.replace_cart) {
        const currentRest = db
          .prepare('SELECT id, name FROM restaurants WHERE id = ?')
          .get(existingCart.restaurant_id) as { id: string; name: string } | undefined;
        throw new AppError(
          409,
          'CART_RESTAURANT_CONFLICT',
          `Your cart already contains items from ${currentRest?.name ?? existingCart.restaurant_id}. Pass replace_cart=true to switch to ${dishRow.restaurant_name}.`,
          {
            current_restaurant_id: existingCart.restaurant_id,
            current_restaurant_name: currentRest?.name ?? existingCart.restaurant_id,
            requested_restaurant_id: dishRow.restaurant_id,
            requested_restaurant_name: dishRow.restaurant_name,
          },
        );
      }

      db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
    }

    db.prepare(
      `INSERT INTO carts (user_id, restaurant_id, updated_at)
       VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
       ON CONFLICT(user_id) DO UPDATE SET
         restaurant_id = excluded.restaurant_id,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
    ).run(user.id, dishRow.restaurant_id);

    const existingItem = db
      .prepare('SELECT quantity FROM cart_items WHERE user_id = ? AND dish_id = ?')
      .get(user.id, dishRow.id) as { quantity: number } | undefined;

    const nextQuantity = (existingItem?.quantity ?? 0) + input.quantity;
    if (nextQuantity > 50) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Quantity per dish cannot exceed 50.');
    }

    db.prepare(
      `INSERT INTO cart_items (user_id, dish_id, quantity, unit_price_snapshot)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id, dish_id) DO UPDATE SET
         quantity = excluded.quantity,
         unit_price_snapshot = excluded.unit_price_snapshot`,
    ).run(user.id, dishRow.id, nextQuantity, dishRow.price);
  });

  tx();
  return getCart(db, user);
}

export function updateCartItemQuantity(
  db: Database.Database,
  user: UserProfile,
  dishId: string,
  quantity: number,
): ExtendedCartView {
  const tx = db.transaction(() => {
    const existing = db
      .prepare('SELECT quantity FROM cart_items WHERE user_id = ? AND dish_id = ?')
      .get(user.id, dishId) as { quantity: number } | undefined;

    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', `Dish '${dishId}' is not in your cart.`);
    }

    if (quantity === 0) {
      db.prepare('DELETE FROM cart_items WHERE user_id = ? AND dish_id = ?').run(user.id, dishId);
    } else {
      const priceRow = db
        .prepare('SELECT price FROM dishes WHERE id = ?')
        .get(dishId) as { price: number };
      db.prepare(
        `UPDATE cart_items
         SET quantity = ?, unit_price_snapshot = ?
         WHERE user_id = ? AND dish_id = ?`,
      ).run(quantity, priceRow.price, user.id, dishId);
    }

    const remaining = (
      db
        .prepare('SELECT COUNT(*) AS count FROM cart_items WHERE user_id = ?')
        .get(user.id) as { count: number }
    ).count;

    db.prepare(
      `UPDATE carts
       SET restaurant_id = CASE WHEN ? = 0 THEN NULL ELSE restaurant_id END,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE user_id = ?`,
    ).run(remaining, user.id);
  });

  tx();
  return getCart(db, user);
}

export function removeCartItem(
  db: Database.Database,
  user: UserProfile,
  dishId: string,
): ExtendedCartView {
  return updateCartItemQuantity(db, user, dishId, 0);
}

export function clearCart(db: Database.Database, user: UserProfile): ExtendedCartView {
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
    db.prepare(
      `INSERT INTO carts (user_id, restaurant_id, updated_at)
       VALUES (?, NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
       ON CONFLICT(user_id) DO UPDATE SET
         restaurant_id = NULL,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
    ).run(user.id);
  });

  tx();
  return getCart(db, user);
}
