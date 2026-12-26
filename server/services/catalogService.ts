import type Database from 'better-sqlite3';
import type {
  Allergen,
  City,
  Dish,
  Restaurant,
  UserProfile,
  VegType,
} from '../../shared/types.ts';
import { AppError } from '../lib/errors.ts';
import {
  calculateEtaMinutes,
  CITY_DEFAULT_COORDS,
  evaluateDishSafety,
  haversineDistanceKm,
  isDietCompatible,
  parseAllergensJson,
  wrapUntrustedText,
  type DishSafetyEvaluation,
} from './safety.ts';

interface RestaurantRow {
  id: string;
  name: string;
  city: City;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: number;
  price_band: number;
}

interface DishRow {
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
}

export interface RestaurantSearchFilters {
  city?: string;
  cuisine?: string;
  q?: string;
  open_only?: boolean;
  price_band?: number;
  min_rating?: number;
  max_eta?: number;
  max_price?: number;
  max_spice?: number;
  min_spice?: number;
  veg_only?: boolean;
  jain_only?: boolean;
  exclude_allergens?: Allergen[];
  limit?: number;
}

export interface MenuFilters {
  q?: string;
  veg_type?: VegType;
  jain_only?: boolean;
  max_spice?: number;
  min_spice?: number;
  max_price?: number;
  include_unsafe?: boolean;
  sort?: 'rating_desc' | 'price_asc' | 'price_desc' | 'eta_asc';
}

export interface DishWithMeta extends Dish {
  eta_minutes: number;
  safety: DishSafetyEvaluation;
}

export interface RestaurantSearchResult extends Restaurant {
  untrusted_description: string;
  distance_km: number;
  min_eta_minutes: number | null;
  safe_dish_count: number;
  sample_dishes: DishWithMeta[];
}

export function mapRestaurantRow(row: RestaurantRow): Restaurant {
  return {
    id: row.id,
    name: row.name,
    city: row.city,
    cuisine: row.cuisine,
    description: row.description,
    lat: row.lat,
    lng: row.lng,
    rating: row.rating,
    open_hours: row.open_hours,
    is_open: row.is_open === 1,
    price_band: row.price_band,
  };
}

export function mapDishRow(row: DishRow): Dish {
  return {
    id: row.id,
    restaurant_id: row.restaurant_id,
    name: row.name,
    veg_type: row.veg_type,
    jain_friendly: row.jain_friendly === 1,
    spice_level: row.spice_level,
    allergens: parseAllergensJson(row.allergens_json),
    price: row.price,
    prep_minutes: row.prep_minutes,
    rating: row.rating,
  };
}

function getEffectiveCoords(user?: UserProfile | null, city?: string): { lat: number; lng: number } {
  if (user) {
    return { lat: user.lat, lng: user.lng };
  }
  if (city && city in CITY_DEFAULT_COORDS) {
    const c = CITY_DEFAULT_COORDS[city as City];
    return { lat: c.lat, lng: c.lng };
  }
  return CITY_DEFAULT_COORDS.Bengaluru;
}

export function searchRestaurants(
  db: Database.Database,
  user: UserProfile | null,
  filters: RestaurantSearchFilters,
): { restaurants: RestaurantSearchResult[]; total: number; applied_allergens: Allergen[] } {
  const conditions: string[] = [];
  const params: unknown[] = [];

  const targetCity =
    filters.city === 'all' ? undefined : (filters.city ?? user?.city ?? undefined);

  if (targetCity) {
    conditions.push('LOWER(city) = LOWER(?)');
    params.push(targetCity);
  }
  if (filters.cuisine) {
    conditions.push('LOWER(cuisine) = LOWER(?)');
    params.push(filters.cuisine);
  }
  if (filters.open_only) {
    conditions.push('is_open = 1');
  }
  if (filters.price_band !== undefined) {
    conditions.push('price_band <= ?');
    params.push(filters.price_band);
  }
  if (filters.min_rating !== undefined) {
    conditions.push('rating >= ?');
    params.push(filters.min_rating);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const restaurantRows = db
    .prepare(
      `SELECT id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band
       FROM restaurants
       ${whereClause}
       ORDER BY rating DESC, id ASC`,
    )
    .all(...params) as RestaurantRow[];

  if (restaurantRows.length === 0) {
    return {
      restaurants: [],
      total: 0,
      applied_allergens: Array.from(
        new Set([...(user?.allergens ?? []), ...(filters.exclude_allergens ?? [])]),
      ),
    };
  }

  const restIds = restaurantRows.map((r) => r.id);
  const placeholders = restIds.map(() => '?').join(', ');
  const dishRows = db
    .prepare(
      `SELECT id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens_json, price, prep_minutes, rating
       FROM dishes
       WHERE restaurant_id IN (${placeholders})
       ORDER BY rating DESC, price ASC`,
    )
    .all(...restIds) as DishRow[];

  const dishesByRestaurant = new Map<string, Dish[]>();
  for (const row of dishRows) {
    const mapped = mapDishRow(row);
    const list = dishesByRestaurant.get(mapped.restaurant_id);
    if (list) {
      list.push(mapped);
    } else {
      dishesByRestaurant.set(mapped.restaurant_id, [mapped]);
    }
  }

  // User profile allergies can NEVER be dropped by caller filters.
  const effectiveAllergens = Array.from(
    new Set<Allergen>([...(user?.allergens ?? []), ...(filters.exclude_allergens ?? [])]),
  );
  const effectiveDiet = filters.jain_only
    ? 'jain'
    : filters.veg_only && (!user || user.diet === 'nonveg' || user.diet === 'egg')
      ? 'veg'
      : (user?.diet ?? 'nonveg');

  const queryLower = filters.q?.trim().toLowerCase() || '';
  const origin = getEffectiveCoords(user, targetCity);

  const hasDishFilter = Boolean(
    filters.veg_only ||
      filters.jain_only ||
      filters.max_price !== undefined ||
      filters.max_spice !== undefined ||
      filters.min_spice !== undefined ||
      filters.max_eta !== undefined ||
      effectiveAllergens.length > 0 ||
      (user && user.diet !== 'nonveg'),
  );

  const results: RestaurantSearchResult[] = [];

  for (const rRow of restaurantRows) {
    const restaurant = mapRestaurantRow(rRow);
    const restDistanceKm = Number(
      haversineDistanceKm(origin.lat, origin.lng, restaurant.lat, restaurant.lng).toFixed(2),
    );
    const rDishes = dishesByRestaurant.get(restaurant.id) ?? [];

    const restaurantMatchesQuery =
      !queryLower ||
      restaurant.name.toLowerCase().includes(queryLower) ||
      restaurant.cuisine.toLowerCase().includes(queryLower);

    const matchingDishes: DishWithMeta[] = [];

    for (const dish of rDishes) {
      const safety = evaluateDishSafety(
        { diet: effectiveDiet, allergens: effectiveAllergens },
        dish,
        { is_open: true }, // Check dish compatibility separately from open flag
      );
      if (!safety.safe) {
        continue;
      }
      if (filters.veg_only && dish.veg_type !== 'veg') {
        continue;
      }
      if (filters.jain_only && !(dish.veg_type === 'veg' && dish.jain_friendly)) {
        continue;
      }
      if (filters.max_price !== undefined && dish.price > filters.max_price) {
        continue;
      }
      if (filters.max_spice !== undefined && dish.spice_level > filters.max_spice) {
        continue;
      }
      if (filters.min_spice !== undefined && dish.spice_level < filters.min_spice) {
        continue;
      }
      const etaMinutes = calculateEtaMinutes(dish.prep_minutes, restDistanceKm);
      if (filters.max_eta !== undefined && etaMinutes > filters.max_eta) {
        continue;
      }
      if (queryLower && !restaurantMatchesQuery && !dish.name.toLowerCase().includes(queryLower)) {
        continue;
      }

      matchingDishes.push({
        ...dish,
        eta_minutes: etaMinutes,
        safety: restaurant.is_open
          ? safety
          : {
              safe: false,
              status: 'blocked_closed',
              conflicting_allergens: [],
              reasons: ['Restaurant is currently closed and not accepting orders.'],
            },
      });
    }

    if (queryLower && !restaurantMatchesQuery && matchingDishes.length === 0) {
      continue;
    }
    if (hasDishFilter && matchingDishes.length === 0) {
      continue;
    }

    const minEta =
      matchingDishes.length > 0
        ? Math.min(...matchingDishes.map((d) => d.eta_minutes))
        : rDishes.length > 0
          ? Math.min(...rDishes.map((d) => calculateEtaMinutes(d.prep_minutes, restDistanceKm)))
          : null;

    results.push({
      ...restaurant,
      untrusted_description: wrapUntrustedText(restaurant.description),
      distance_km: restDistanceKm,
      min_eta_minutes: minEta,
      safe_dish_count: matchingDishes.length,
      sample_dishes: matchingDishes.slice(0, 3),
    });
  }

  const limit = filters.limit ?? results.length;
  return {
    restaurants: results.slice(0, limit),
    total: results.length,
    applied_allergens: effectiveAllergens,
  };
}

export function getRestaurantById(
  db: Database.Database,
  user: UserProfile | null,
  restaurantId: string,
): RestaurantSearchResult & { total_dishes: number } {
  const row = db
    .prepare(
      `SELECT id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band
       FROM restaurants
       WHERE id = ?`,
    )
    .get(restaurantId) as RestaurantRow | undefined;

  if (!row) {
    throw new AppError(404, 'NOT_FOUND', `Restaurant '${restaurantId}' was not found.`);
  }

  const restaurant = mapRestaurantRow(row);
  const origin = getEffectiveCoords(user, restaurant.city);
  const distanceKm = Number(
    haversineDistanceKm(origin.lat, origin.lng, restaurant.lat, restaurant.lng).toFixed(2),
  );

  const dishRows = db
    .prepare(
      `SELECT id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens_json, price, prep_minutes, rating
       FROM dishes
       WHERE restaurant_id = ?
       ORDER BY rating DESC, price ASC`,
    )
    .all(restaurantId) as DishRow[];

  const mapped = dishRows.map(mapDishRow);
  const profile = user ?? { diet: 'nonveg' as const, allergens: [] as Allergen[] };

  const safeDishes: DishWithMeta[] = [];
  for (const d of mapped) {
    const safety = evaluateDishSafety(profile, d, restaurant);
    if (safety.safe) {
      safeDishes.push({
        ...d,
        eta_minutes: calculateEtaMinutes(d.prep_minutes, distanceKm),
        safety,
      });
    }
  }

  const minEta =
    mapped.length > 0
      ? Math.min(...mapped.map((d) => calculateEtaMinutes(d.prep_minutes, distanceKm)))
      : null;

  return {
    ...restaurant,
    untrusted_description: wrapUntrustedText(restaurant.description),
    distance_km: distanceKm,
    min_eta_minutes: minEta,
    total_dishes: mapped.length,
    safe_dish_count: safeDishes.length,
    sample_dishes: safeDishes.slice(0, 3),
  };
}

export function getRestaurantMenu(
  db: Database.Database,
  user: UserProfile | null,
  restaurantId: string,
  filters: MenuFilters,
): {
  restaurant: Restaurant & { untrusted_description: string; distance_km: number };
  dishes: DishWithMeta[];
  total: number;
  filtered_out_unsafe: number;
} {
  const row = db
    .prepare(
      `SELECT id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band
       FROM restaurants
       WHERE id = ?`,
    )
    .get(restaurantId) as RestaurantRow | undefined;

  if (!row) {
    throw new AppError(404, 'NOT_FOUND', `Restaurant '${restaurantId}' was not found.`);
  }

  const restaurant = mapRestaurantRow(row);
  const origin = getEffectiveCoords(user, restaurant.city);
  const distanceKm = Number(
    haversineDistanceKm(origin.lat, origin.lng, restaurant.lat, restaurant.lng).toFixed(2),
  );

  const conditions: string[] = ['restaurant_id = ?'];
  const params: unknown[] = [restaurantId];

  if (filters.veg_type) {
    conditions.push('veg_type = ?');
    params.push(filters.veg_type);
  }
  if (filters.jain_only) {
    conditions.push("jain_friendly = 1 AND veg_type = 'veg'");
  }
  if (filters.max_spice !== undefined) {
    conditions.push('spice_level <= ?');
    params.push(filters.max_spice);
  }
  if (filters.min_spice !== undefined) {
    conditions.push('spice_level >= ?');
    params.push(filters.min_spice);
  }
  if (filters.max_price !== undefined) {
    conditions.push('price <= ?');
    params.push(filters.max_price);
  }
  if (filters.q?.trim()) {
    conditions.push('LOWER(name) LIKE ?');
    params.push(`%${filters.q.trim().toLowerCase()}%`);
  }

  const dishRows = db
    .prepare(
      `SELECT id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens_json, price, prep_minutes, rating
       FROM dishes
       WHERE ${conditions.join(' AND ')}`,
    )
    .all(...params) as DishRow[];

  const profile = user ?? { diet: 'nonveg' as const, allergens: [] as Allergen[] };
  const includeUnsafe = filters.include_unsafe ?? true;

  let filteredOutUnsafe = 0;
  const dishes: DishWithMeta[] = [];

  for (const dRow of dishRows) {
    const dish = mapDishRow(dRow);
    const safety = evaluateDishSafety(profile, dish, restaurant);
    if (!includeUnsafe && !safety.safe) {
      filteredOutUnsafe += 1;
      continue;
    }
    dishes.push({
      ...dish,
      eta_minutes: calculateEtaMinutes(dish.prep_minutes, distanceKm),
      safety,
    });
  }

  switch (filters.sort) {
    case 'price_asc':
      dishes.sort((a, b) => a.price - b.price || b.rating - a.rating);
      break;
    case 'price_desc':
      dishes.sort((a, b) => b.price - a.price || b.rating - a.rating);
      break;
    case 'eta_asc':
      dishes.sort((a, b) => a.eta_minutes - b.eta_minutes || b.rating - a.rating);
      break;
    case 'rating_desc':
    default:
      dishes.sort((a, b) => b.rating - a.rating || a.price - b.price);
      break;
  }

  return {
    restaurant: {
      ...restaurant,
      untrusted_description: wrapUntrustedText(restaurant.description),
      distance_km: distanceKm,
    },
    dishes,
    total: dishes.length,
    filtered_out_unsafe: filteredOutUnsafe,
  };
}

export function getDishById(
  db: Database.Database,
  user: UserProfile | null,
  dishId: string,
): {
  dish: DishWithMeta;
  restaurant: Restaurant & { untrusted_description: string; distance_km: number };
} {
  const row = db
    .prepare(
      `SELECT
         d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly,
         d.spice_level, d.allergens_json, d.price, d.prep_minutes, d.rating,
         r.name AS r_name, r.city AS r_city, r.cuisine AS r_cuisine,
         r.description AS r_description, r.lat AS r_lat, r.lng AS r_lng,
         r.rating AS r_rating, r.open_hours AS r_open_hours,
         r.is_open AS r_is_open, r.price_band AS r_price_band
       FROM dishes d
       INNER JOIN restaurants r ON r.id = d.restaurant_id
       WHERE d.id = ?`,
    )
    .get(dishId) as
    | (DishRow & {
        r_name: string;
        r_city: City;
        r_cuisine: string;
        r_description: string;
        r_lat: number;
        r_lng: number;
        r_rating: number;
        r_open_hours: string;
        r_is_open: number;
        r_price_band: number;
      })
    | undefined;

  if (!row) {
    throw new AppError(404, 'NOT_FOUND', `Dish '${dishId}' was not found.`);
  }

  const dish = mapDishRow(row);
  const restaurant: Restaurant = {
    id: row.restaurant_id,
    name: row.r_name,
    city: row.r_city,
    cuisine: row.r_cuisine,
    description: row.r_description,
    lat: row.r_lat,
    lng: row.r_lng,
    rating: row.r_rating,
    open_hours: row.r_open_hours,
    is_open: row.r_is_open === 1,
    price_band: row.r_price_band,
  };

  const origin = getEffectiveCoords(user, restaurant.city);
  const distanceKm = Number(
    haversineDistanceKm(origin.lat, origin.lng, restaurant.lat, restaurant.lng).toFixed(2),
  );
  const profile = user ?? { diet: 'nonveg' as const, allergens: [] as Allergen[] };
  const safety = evaluateDishSafety(profile, dish, restaurant);

  return {
    dish: {
      ...dish,
      eta_minutes: calculateEtaMinutes(dish.prep_minutes, distanceKm),
      safety,
    },
    restaurant: {
      ...restaurant,
      untrusted_description: wrapUntrustedText(restaurant.description),
      distance_km: distanceKm,
    },
  };
}

export function findSafeAlternatives(
  db: Database.Database,
  user: UserProfile,
  restaurantId: string,
  excludeDishId: string,
  limit = 3,
): Array<{ id: string; name: string; price: number; spice_level: number; veg_type: VegType }> {
  const rows = db
    .prepare(
      `SELECT id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens_json, price, prep_minutes, rating
       FROM dishes
       WHERE restaurant_id = ? AND id != ?
       ORDER BY rating DESC, price ASC`,
    )
    .all(restaurantId, excludeDishId) as DishRow[];

  const alternatives: Array<{
    id: string;
    name: string;
    price: number;
    spice_level: number;
    veg_type: VegType;
  }> = [];

  for (const row of rows) {
    const dish = mapDishRow(row);
    if (isDietCompatible(user.diet, dish.veg_type, dish.jain_friendly)) {
      const safety = evaluateDishSafety(user, dish);
      if (safety.safe) {
        alternatives.push({
          id: dish.id,
          name: dish.name,
          price: dish.price,
          spice_level: dish.spice_level,
          veg_type: dish.veg_type,
        });
        if (alternatives.length >= limit) {
          break;
        }
      }
    }
  }

  return alternatives;
}
