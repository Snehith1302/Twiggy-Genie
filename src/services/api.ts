import type {
  Allergen,
  ApiTokenSummary,
  CartItemView,
  CartView,
  ChatMessage,
  DietType,
  OrderConfirmation,
  OrderEvent,
  OrderRecord,
  OrderStatus,
  PublicUserProfile,
  UserProfile,
  VegType,
} from '../../shared/types.ts';

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface RuntimeConfig {
  app_url: string;
  mcp_url: string;
  ai_configured: boolean;
  model: string;
  high_value_threshold_inr: number;
}

export interface StarterPrompt {
  id: number;
  text: string;
  city: string;
  diet: string;
  allergens: string[];
}

export interface ExtendedCart extends CartView {
  budget_status: 'no_budget' | 'within_budget' | 'over_budget';
  budget_limit: number | null;
}

export interface DishSafety {
  safe: boolean;
  status: 'safe' | 'blocked_closed' | 'blocked_allergen' | 'blocked_diet';
  conflicting_allergens: Allergen[];
  reasons: string[];
}

export interface DishItem {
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
  eta_minutes: number;
  safety: DishSafety;
}

export interface RestaurantCardData {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  untrusted_description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  distance_km: number;
  min_eta_minutes: number | null;
  safe_dish_count: number;
  sample_dishes: DishItem[];
}

export interface RestaurantMenuResponse {
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    description: string;
    untrusted_description: string;
    rating: number;
    open_hours: string;
    is_open: boolean;
    price_band: number;
    distance_km: number;
  };
  dishes: DishItem[];
  total: number;
  filtered_out_unsafe: number;
}

export interface OrderPreviewPayload extends OrderConfirmation {
  items: CartItemView[];
  restaurant_name: string | null;
}

export interface OrderDetailPayload {
  order: OrderRecord;
  events: OrderEvent[];
  restaurant_name: string | null;
}

export interface OrderListItem extends OrderRecord {
  restaurant_name: string | null;
}

export interface RestaurantQueryParams {
  city?: string;
  cuisine?: string;
  q?: string;
  open_only?: boolean;
  veg_only?: boolean;
  jain_only?: boolean;
  exclude_allergens?: Allergen[];
  max_spice?: number;
  max_price?: number;
  max_eta?: number;
  limit?: number;
}

export interface ChatSessionResponse {
  id: string;
  user_id: string;
  messages: ChatMessage[];
  updated_at: string;
}

async function requestJson<T>(
  path: string,
  options: {
    method?: string;
    token?: string | null;
    body?: unknown;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(path, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  if (text) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new ApiClientError(res.status, 'PARSE_ERROR', 'Unexpected response format from server.');
    }
  }

  if (!res.ok) {
    const errObj = (parsed.error ?? {}) as {
      code?: string;
      message?: string;
      details?: Record<string, unknown>;
    };
    throw new ApiClientError(
      res.status,
      errObj.code ?? 'REQUEST_FAILED',
      errObj.message ?? `Request failed (${res.status})`,
      errObj.details,
    );
  }

  return parsed as T;
}

export const api = {
  getConfig: () => requestJson<RuntimeConfig>('/api/config'),

  getStarterPrompts: () => requestJson<{ prompts: StarterPrompt[] }>('/api/starter-prompts'),

  listProfiles: () => requestJson<{ profiles: PublicUserProfile[] }>('/api/profiles'),

  createDemoSession: (profileId: string, label = 'Genie Web Session') =>
    requestJson<{ token: string; token_meta: ApiTokenSummary; user: UserProfile }>(
      '/api/auth/session',
      {
        method: 'POST',
        body: { profile_id: profileId, label },
      },
    ),

  getMe: (token: string) => requestJson<{ user: UserProfile }>('/api/me', { token }),

  updateMe: (
    token: string,
    patch: {
      address?: string;
      diet?: DietType;
      allergens?: Allergen[];
      budget_default?: number | null;
      spice_max?: number;
    },
  ) =>
    requestJson<{ user: UserProfile }>('/api/me', {
      method: 'PATCH',
      token,
      body: patch,
    }),

  listTokens: (token: string) =>
    requestJson<{ tokens: ApiTokenSummary[] }>('/api/tokens', { token }),

  mintToken: (token: string, label: string) =>
    requestJson<{ token: string; token_meta: ApiTokenSummary }>('/api/tokens', {
      method: 'POST',
      token,
      body: { label },
    }),

  revokeToken: (token: string, tokenId: string) =>
    requestJson<{ token: ApiTokenSummary }>(`/api/tokens/${encodeURIComponent(tokenId)}`, {
      method: 'DELETE',
      token,
    }),

  searchRestaurants: (token: string | null, params: RestaurantQueryParams) => {
    const search = new URLSearchParams();
    if (params.city) search.set('city', params.city);
    if (params.cuisine) search.set('cuisine', params.cuisine);
    if (params.q) search.set('q', params.q);
    if (params.open_only !== undefined) search.set('open_only', String(params.open_only));
    if (params.veg_only) search.set('veg_only', 'true');
    if (params.jain_only) search.set('jain_only', 'true');
    if (params.exclude_allergens && params.exclude_allergens.length > 0) {
      search.set('exclude_allergens', params.exclude_allergens.join(','));
    }
    if (params.max_spice !== undefined) search.set('max_spice', String(params.max_spice));
    if (params.max_price !== undefined) search.set('max_price', String(params.max_price));
    if (params.max_eta !== undefined) search.set('max_eta', String(params.max_eta));
    if (params.limit !== undefined) search.set('limit', String(params.limit));
    const qs = search.toString();
    return requestJson<{
      restaurants: RestaurantCardData[];
      total: number;
      applied_allergens: Allergen[];
    }>(`/api/restaurants${qs ? `?${qs}` : ''}`, { token });
  },

  getRestaurantMenu: (
    token: string | null,
    restaurantId: string,
    filters: {
      q?: string;
      veg_type?: VegType;
      jain_only?: boolean;
      max_spice?: number;
      include_unsafe?: boolean;
      sort?: 'rating_desc' | 'price_asc' | 'price_desc' | 'eta_asc';
    } = {},
  ) => {
    const search = new URLSearchParams();
    if (filters.q) search.set('q', filters.q);
    if (filters.veg_type) search.set('veg_type', filters.veg_type);
    if (filters.jain_only) search.set('jain_only', 'true');
    if (filters.max_spice !== undefined) search.set('max_spice', String(filters.max_spice));
    if (filters.include_unsafe !== undefined) {
      search.set('include_unsafe', String(filters.include_unsafe));
    }
    if (filters.sort) search.set('sort', filters.sort);
    const qs = search.toString();
    return requestJson<RestaurantMenuResponse>(
      `/api/restaurants/${encodeURIComponent(restaurantId)}/menu${qs ? `?${qs}` : ''}`,
      { token },
    );
  },

  getCart: (token: string) => requestJson<{ cart: ExtendedCart }>('/api/cart', { token }),

  addCartItem: (
    token: string,
    input: { dish_id: string; quantity: number; replace_cart?: boolean },
  ) =>
    requestJson<{ cart: ExtendedCart }>('/api/cart/items', {
      method: 'POST',
      token,
      body: input,
    }),

  updateCartItem: (token: string, dishId: string, quantity: number) =>
    requestJson<{ cart: ExtendedCart }>(`/api/cart/items/${encodeURIComponent(dishId)}`, {
      method: 'PATCH',
      token,
      body: { quantity },
    }),

  removeCartItem: (token: string, dishId: string) =>
    requestJson<{ cart: ExtendedCart }>(`/api/cart/items/${encodeURIComponent(dishId)}`, {
      method: 'DELETE',
      token,
    }),

  clearCart: (token: string) =>
    requestJson<{ cart: ExtendedCart }>('/api/cart', {
      method: 'DELETE',
      token,
    }),

  previewOrder: (token: string) =>
    requestJson<{ preview: OrderPreviewPayload }>('/api/orders/preview', {
      method: 'POST',
      token,
      body: {},
    }),

  placeOrder: (token: string, confirmationId: string, highValueConfirm = false) =>
    requestJson<OrderDetailPayload>('/api/orders', {
      method: 'POST',
      token,
      body: {
        confirmation_id: confirmationId,
        high_value_confirm: highValueConfirm,
      },
    }),

  listOrders: (token: string) =>
    requestJson<{ orders: OrderListItem[] }>('/api/orders', { token }),

  getOrder: (token: string, orderId: string) =>
    requestJson<OrderDetailPayload>(`/api/orders/${encodeURIComponent(orderId)}`, { token }),

  cancelOrder: (token: string, orderId: string, reason?: string) =>
    requestJson<OrderDetailPayload>(`/api/orders/${encodeURIComponent(orderId)}/cancel`, {
      method: 'POST',
      token,
      body: reason ? { reason } : {},
    }),

  simulateOrder: (token: string, orderId: string, status?: OrderStatus) =>
    requestJson<OrderDetailPayload>(`/api/orders/${encodeURIComponent(orderId)}/simulate`, {
      method: 'POST',
      token,
      body: status ? { status } : {},
    }),

  getChatHistory: (token: string, sessionId?: string) => {
    const qs = sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : '';
    return requestJson<{ session: ChatSessionResponse }>(`/api/chat/history${qs}`, { token });
  },

  clearChatHistory: (token: string, sessionId?: string) => {
    const qs = sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : '';
    return requestJson<{ cleared: boolean }>(`/api/chat/history${qs}`, {
      method: 'DELETE',
      token,
    });
  },
};
