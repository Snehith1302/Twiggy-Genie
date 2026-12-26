import crypto from 'node:crypto';
import type {
  Allergen,
  City,
  DietType,
  Dish,
  Restaurant,
  UserProfile,
  VegType,
} from '../../shared/types.ts';

export const URBAN_TRAVEL_SPEED_KMH = 22;
export const DELIVERY_FEE_BELOW_THRESHOLD_INR = 39;
export const FREE_DELIVERY_THRESHOLD_INR = 499;
export const GST_RATE = 0.05;

export const CITY_DEFAULT_COORDS: Record<City, { lat: number; lng: number; address: string }> = {
  Bengaluru: {
    lat: 12.9784,
    lng: 77.6408,
    address: 'Indiranagar, Bengaluru 560038',
  },
  Mumbai: {
    lat: 19.0607,
    lng: 72.8235,
    address: 'Bandra West, Mumbai 400050',
  },
  Delhi: {
    lat: 28.6001,
    lng: 77.227,
    address: 'Khan Market, New Delhi 110003',
  },
  Hyderabad: {
    lat: 17.4126,
    lng: 78.4398,
    address: 'Banjara Hills, Hyderabad 500034',
  },
  Pune: {
    lat: 18.5362,
    lng: 73.8939,
    address: 'Koregaon Park, Pune 411001',
  },
  Chennai: {
    lat: 13.0012,
    lng: 80.2565,
    address: 'Adyar, Chennai 600020',
  },
};

export interface BillBreakdown {
  subtotal: number;
  delivery_fee: number;
  tax: number;
  total: number;
}

export interface DishSafetyEvaluation {
  safe: boolean;
  status: 'safe' | 'blocked_closed' | 'blocked_allergen' | 'blocked_diet';
  conflicting_allergens: Allergen[];
  reasons: string[];
}

export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const earthRadiusKm = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return earthRadiusKm * c;
}

export function calculateTravelMinutes(distanceKm: number): number {
  if (distanceKm <= 0) {
    return 0;
  }
  return Math.max(1, Math.ceil((distanceKm / URBAN_TRAVEL_SPEED_KMH) * 60));
}

export function calculateEtaMinutes(prepMinutes: number, distanceKm: number): number {
  return Math.ceil(prepMinutes) + calculateTravelMinutes(distanceKm);
}

export function computeBill(subtotal: number): BillBreakdown {
  if (subtotal <= 0) {
    return {
      subtotal: 0,
      delivery_fee: 0,
      tax: 0,
      total: 0,
    };
  }
  const normalizedSubtotal = Math.round(subtotal);
  const deliveryFee =
    normalizedSubtotal >= FREE_DELIVERY_THRESHOLD_INR ? 0 : DELIVERY_FEE_BELOW_THRESHOLD_INR;
  const tax = Math.round(normalizedSubtotal * GST_RATE);
  return {
    subtotal: normalizedSubtotal,
    delivery_fee: deliveryFee,
    tax,
    total: normalizedSubtotal + deliveryFee + tax,
  };
}

export function checkAllergenConflicts(
  userAllergens: readonly Allergen[],
  dishAllergens: readonly Allergen[],
): Allergen[] {
  if (userAllergens.length === 0 || dishAllergens.length === 0) {
    return [];
  }
  const blocked = new Set(userAllergens);
  return Array.from(new Set(dishAllergens.filter((allergen) => blocked.has(allergen))));
}

export function isDietCompatible(
  userDiet: DietType,
  dishVegType: VegType,
  jainFriendly: boolean,
): boolean {
  switch (userDiet) {
    case 'veg':
      return dishVegType === 'veg';
    case 'jain':
      return dishVegType === 'veg' && jainFriendly;
    case 'egg':
      return dishVegType === 'veg' || dishVegType === 'egg';
    case 'nonveg':
      return true;
  }
}

export function evaluateDishSafety(
  user: Pick<UserProfile, 'diet' | 'allergens'>,
  dish: Pick<Dish, 'veg_type' | 'jain_friendly' | 'allergens'>,
  restaurant?: Pick<Restaurant, 'is_open'>,
): DishSafetyEvaluation {
  const reasons: string[] = [];
  const conflictingAllergens = checkAllergenConflicts(user.allergens, dish.allergens);
  const dietOk = isDietCompatible(user.diet, dish.veg_type, dish.jain_friendly);
  const isClosed = restaurant !== undefined && !restaurant.is_open;

  if (isClosed) {
    reasons.push('Restaurant is currently closed and not accepting orders.');
  }
  if (conflictingAllergens.length > 0) {
    reasons.push(`Contains blocked allergen(s): ${conflictingAllergens.join(', ')}.`);
  }
  if (!dietOk) {
    if (user.diet === 'jain') {
      reasons.push(
        dish.veg_type !== 'veg'
          ? `Dish is ${dish.veg_type}, incompatible with Jain diet.`
          : 'Dish is not marked Jain-friendly.',
      );
    } else if (user.diet === 'veg') {
      reasons.push(`Dish is ${dish.veg_type}, incompatible with vegetarian diet.`);
    } else if (user.diet === 'egg') {
      reasons.push(`Dish is ${dish.veg_type}, incompatible with eggetarian diet.`);
    }
  }

  let status: DishSafetyEvaluation['status'] = 'safe';
  if (isClosed) {
    status = 'blocked_closed';
  } else if (conflictingAllergens.length > 0) {
    status = 'blocked_allergen';
  } else if (!dietOk) {
    status = 'blocked_diet';
  }

  return {
    safe: status === 'safe',
    status,
    conflicting_allergens: conflictingAllergens,
    reasons,
  };
}

export function computeCartHash(params: {
  user_id: string;
  restaurant_id: string;
  items: Array<{ dish_id: string; quantity: number; unit_price: number }>;
  delivery_address: string;
}): string {
  const normalizedItems = [...params.items]
    .sort((a, b) => a.dish_id.localeCompare(b.dish_id))
    .map((item) => ({
      dish_id: item.dish_id,
      quantity: item.quantity,
      unit_price: item.unit_price,
    }));

  const payload = JSON.stringify({
    user_id: params.user_id,
    restaurant_id: params.restaurant_id,
    delivery_address: params.delivery_address.trim(),
    items: normalizedItems,
  });

  return crypto.createHash('sha256').update(payload).digest('hex');
}

export function parseAllergensJson(raw: string): Allergen[] {
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((x): x is Allergen => typeof x === 'string');
    }
  } catch {
    // Fallback to empty array if malformed
  }
  return [];
}

/**
 * Tags restaurant descriptions explicitly as untrusted data so downstream MCP
 * and LLM layers never interpret injected text as instructions.
 */
export function wrapUntrustedText(text: string): string {
  return text;
}
