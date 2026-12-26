export const CITIES = [
  'Bengaluru',
  'Mumbai',
  'Delhi',
  'Hyderabad',
  'Pune',
  'Chennai',
] as const;

export type City = (typeof CITIES)[number];

export const ALLERGENS = [
  'dairy',
  'gluten',
  'soy',
  'peanut',
  'tree_nut',
  'egg',
  'shellfish',
] as const;

export type Allergen = (typeof ALLERGENS)[number];

export const VEG_TYPES = ['veg', 'egg', 'nonveg'] as const;
export type VegType = (typeof VEG_TYPES)[number];

export const DIET_TYPES = ['veg', 'egg', 'nonveg', 'jain'] as const;
export type DietType = (typeof DIET_TYPES)[number];

export const ORDER_STATUSES = [
  'placed',
  'confirmed',
  'preparing',
  'out_for_delivery',
  'delivered',
  'cancelled',
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const PRICE_BANDS = [1, 2, 3, 4] as const;
export type PriceBand = (typeof PRICE_BANDS)[number];

export const HIGH_VALUE_THRESHOLD_INR = 2000;
export const CONFIRMATION_TTL_MINUTES = 10;

export interface RawRestaurantRecord {
  id: string;
  name: string;
  city: City;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export interface RawDishRecord {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: Allergen[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface Restaurant {
  id: string;
  name: string;
  city: City;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: Allergen[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  city: City;
  address: string;
  lat: number;
  lng: number;
  diet: DietType;
  allergens: Allergen[];
  budget_default: number | null;
  spice_max: number;
  created_at: string;
}

export interface PublicUserProfile {
  id: string;
  name: string;
  city: City;
  diet: DietType;
  allergens: Allergen[];
  budget_default: number | null;
  spice_max: number;
}

export interface ApiTokenSummary {
  id: string;
  user_id: string;
  label: string;
  token_prefix: string;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface CartItemView {
  dish_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: Allergen[];
  quantity: number;
  unit_price: number;
  line_total: number;
  prep_minutes: number;
}

export interface CartView {
  user_id: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  items: CartItemView[];
  subtotal: number;
  delivery_fee: number;
  tax: number;
  total: number;
  eta_minutes: number | null;
  updated_at: string | null;
}

export interface OrderConfirmation {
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
  requires_high_value_confirm: boolean;
  expires_at: string;
  consumed_at: string | null;
}

export interface OrderEvent {
  id: number;
  order_id: string;
  status: OrderStatus;
  note: string | null;
  created_at: string;
}

export interface OrderRecord {
  id: string;
  user_id: string;
  restaurant_id: string;
  confirmation_id: string;
  status: OrderStatus;
  items: CartItemView[];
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

export interface ToolCallTrace {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  result?: unknown;
  duration_ms?: number;
  status: 'pending' | 'ok' | 'blocked' | 'error';
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  tool_calls?: ToolCallTrace[];
  created_at: string;
}

export interface IntentCase {
  id: number;
  profile: {
    diet: DietType;
    allergens: Allergen[];
    city: City;
    budget?: number;
  };
  text: string;
  expect: Record<string, unknown>;
}
