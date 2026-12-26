import type Database from 'better-sqlite3';

export const REQUIRED_TABLES = [
  'users',
  'api_tokens',
  'restaurants',
  'dishes',
  'carts',
  'cart_items',
  'order_confirmations',
  'orders',
  'order_events',
  'chat_sessions',
] as const;

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  city TEXT NOT NULL,
  address TEXT NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  diet TEXT NOT NULL CHECK (diet IN ('veg', 'egg', 'nonveg', 'jain')),
  allergens_json TEXT NOT NULL DEFAULT '[]',
  budget_default INTEGER CHECK (budget_default IS NULL OR budget_default > 0),
  spice_max INTEGER NOT NULL DEFAULT 5 CHECK (spice_max BETWEEN 0 AND 5),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS api_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  label TEXT NOT NULL,
  token_prefix TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  last_used_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS restaurants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  city TEXT NOT NULL,
  cuisine TEXT NOT NULL,
  description TEXT NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  rating REAL NOT NULL CHECK (rating >= 0 AND rating <= 5),
  open_hours TEXT NOT NULL,
  is_open INTEGER NOT NULL CHECK (is_open IN (0, 1)),
  price_band INTEGER NOT NULL CHECK (price_band BETWEEN 1 AND 4)
);

CREATE TABLE IF NOT EXISTS dishes (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  veg_type TEXT NOT NULL CHECK (veg_type IN ('veg', 'egg', 'nonveg')),
  jain_friendly INTEGER NOT NULL CHECK (jain_friendly IN (0, 1)),
  spice_level INTEGER NOT NULL CHECK (spice_level BETWEEN 0 AND 5),
  allergens_json TEXT NOT NULL DEFAULT '[]',
  price INTEGER NOT NULL CHECK (price > 0),
  prep_minutes INTEGER NOT NULL CHECK (prep_minutes > 0),
  rating REAL NOT NULL CHECK (rating >= 0 AND rating <= 5),
  FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS carts (
  user_id TEXT PRIMARY KEY,
  restaurant_id TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS cart_items (
  user_id TEXT NOT NULL,
  dish_id TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity >= 1),
  unit_price_snapshot INTEGER NOT NULL CHECK (unit_price_snapshot > 0),
  added_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, dish_id),
  FOREIGN KEY (user_id) REFERENCES carts(user_id) ON DELETE CASCADE,
  FOREIGN KEY (dish_id) REFERENCES dishes(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS order_confirmations (
  confirmation_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  cart_hash TEXT NOT NULL,
  restaurant_id TEXT NOT NULL,
  subtotal INTEGER NOT NULL CHECK (subtotal >= 0),
  delivery_fee INTEGER NOT NULL CHECK (delivery_fee >= 0),
  tax INTEGER NOT NULL CHECK (tax >= 0),
  total INTEGER NOT NULL CHECK (total >= 0),
  eta_minutes INTEGER NOT NULL CHECK (eta_minutes > 0),
  delivery_address TEXT NOT NULL,
  requires_high_value_confirm INTEGER NOT NULL DEFAULT 0 CHECK (requires_high_value_confirm IN (0, 1)),
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  restaurant_id TEXT NOT NULL,
  confirmation_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (
    status IN ('placed', 'confirmed', 'preparing', 'out_for_delivery', 'delivered', 'cancelled')
  ),
  items_json TEXT NOT NULL,
  subtotal INTEGER NOT NULL CHECK (subtotal >= 0),
  delivery_fee INTEGER NOT NULL CHECK (delivery_fee >= 0),
  tax INTEGER NOT NULL CHECK (tax >= 0),
  total INTEGER NOT NULL CHECK (total >= 0),
  eta_minutes INTEGER NOT NULL CHECK (eta_minutes > 0),
  delivery_address TEXT NOT NULL,
  cancel_reason TEXT,
  placed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE RESTRICT,
  FOREIGN KEY (confirmation_id) REFERENCES order_confirmations(confirmation_id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS order_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (
    status IN ('placed', 'confirmed', 'preparing', 'out_for_delivery', 'delivered', 'cancelled')
  ),
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS chat_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  previous_interaction_id TEXT,
  messages_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- Indexes for catalog filtering, auth lookup, and strict per-user isolation
CREATE INDEX IF NOT EXISTS idx_api_tokens_user_id ON api_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_api_tokens_token_hash ON api_tokens(token_hash);

CREATE INDEX IF NOT EXISTS idx_restaurants_city_open ON restaurants(city, is_open);
CREATE INDEX IF NOT EXISTS idx_restaurants_cuisine ON restaurants(cuisine);
CREATE INDEX IF NOT EXISTS idx_restaurants_rating ON restaurants(rating DESC);

CREATE INDEX IF NOT EXISTS idx_dishes_restaurant_id ON dishes(restaurant_id);
CREATE INDEX IF NOT EXISTS idx_dishes_diet_jain ON dishes(veg_type, jain_friendly);
CREATE INDEX IF NOT EXISTS idx_dishes_spice_level ON dishes(spice_level);
CREATE INDEX IF NOT EXISTS idx_dishes_price ON dishes(price);

CREATE INDEX IF NOT EXISTS idx_carts_restaurant_id ON carts(restaurant_id);
CREATE INDEX IF NOT EXISTS idx_cart_items_dish_id ON cart_items(dish_id);

CREATE INDEX IF NOT EXISTS idx_confirmations_user_expires ON order_confirmations(user_id, expires_at);

CREATE INDEX IF NOT EXISTS idx_orders_user_placed ON orders(user_id, placed_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_order_events_order_created ON order_events(order_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_chat_sessions_user_updated ON chat_sessions(user_id, updated_at DESC);
`;

export function applySchema(db: Database.Database): void {
  db.exec(SCHEMA_SQL);
}
