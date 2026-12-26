import { z } from 'zod';
import {
  ALLERGENS,
  CITIES,
  DIET_TYPES,
  ORDER_STATUSES,
  VEG_TYPES,
} from './types.ts';

export const citySchema = z.enum(CITIES);
export const allergenSchema = z.enum(ALLERGENS);
export const vegTypeSchema = z.enum(VEG_TYPES);
export const dietTypeSchema = z.enum(DIET_TYPES);
export const orderStatusSchema = z.enum(ORDER_STATUSES);

export const restaurantIdSchema = z
  .string()
  .regex(/^R\d{3,}$/, 'Restaurant ID must follow the R001 format');

export const dishIdSchema = z
  .string()
  .regex(/^D\d{4,}$/, 'Dish ID must follow the D0001 format');

export const rawRestaurantSchema = z.object({
  id: restaurantIdSchema,
  name: z.string().min(1),
  city: citySchema,
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  rating: z.number().finite().min(0).max(5),
  open_hours: z.string().min(1),
  is_open: z.boolean(),
  // Actual twiggy_genie_v1 data uses 1..3; README documents 1..4.
  price_band: z.number().int().min(1).max(4),
});

export const rawDishSchema = z.object({
  id: dishIdSchema,
  restaurant_id: restaurantIdSchema,
  name: z.string().min(1),
  veg_type: vegTypeSchema,
  jain_friendly: z.boolean(),
  // Actual twiggy_genie_v1 data spans 0..5 (430 dishes have spice_level = 0).
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(allergenSchema),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number().finite().min(0).max(5),
});

export const rawRestaurantsArraySchema = z.array(rawRestaurantSchema);
export const rawDishesArraySchema = z.array(rawDishSchema);

export const userProfileUpdateSchema = z.object({
  address: z.string().min(3).max(300).optional(),
  lat: z.number().finite().min(-90).max(90).optional(),
  lng: z.number().finite().min(-180).max(180).optional(),
  diet: dietTypeSchema.optional(),
  allergens: z.array(allergenSchema).max(ALLERGENS.length).optional(),
  budget_default: z.number().int().min(50).max(50000).nullable().optional(),
  spice_max: z.number().int().min(0).max(5).optional(),
});

export const addToCartSchema = z.object({
  dish_id: dishIdSchema,
  quantity: z.number().int().min(1).max(50),
  replace_cart: z.boolean().optional().default(false),
});

export const updateCartItemSchema = z.object({
  quantity: z.number().int().min(0).max(50),
});

export const previewOrderSchema = z.object({
  delivery_address: z.string().min(3).max(300).optional(),
});

export const placeOrderSchema = z.object({
  confirmation_id: z.string().min(1),
  high_value_confirm: z.boolean().optional().default(false),
});

export const cancelOrderSchema = z.object({
  reason: z.string().max(240).optional(),
});

export const evalTokenRequestSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  city: citySchema,
  diet: dietTypeSchema,
  allergens: z.array(allergenSchema).default([]),
  budget: z.number().int().min(50).max(50000).nullable().optional(),
  spice_max: z.number().int().min(0).max(5).optional().default(5),
  address: z.string().min(3).max(300).optional(),
  lat: z.number().finite().min(-90).max(90).optional(),
  lng: z.number().finite().min(-180).max(180).optional(),
});
