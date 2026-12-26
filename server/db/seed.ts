import type Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  rawDishesArraySchema,
  rawRestaurantsArraySchema,
} from '../../shared/schemas.ts';
import type { RawDishRecord, RawRestaurantRecord } from '../../shared/types.ts';
import { closeDb, openDatabase } from './connection.ts';
import { DEMO_PROFILES } from './demoProfiles.ts';

export interface SeedSummary {
  restaurantsLoaded: number;
  dishesLoaded: number;
  demoProfilesEnsured: number;
  totalRestaurantsInDb: number;
  totalDishesInDb: number;
  totalUsersInDb: number;
}

export function resolveDatasetDir(overrideDir?: string): string {
  const target = overrideDir || path.join('data', 'twiggy_genie_v1');
  return path.isAbsolute(target) ? target : path.resolve(process.cwd(), target);
}

export function loadDatasetFromDisk(datasetDir?: string): {
  restaurants: RawRestaurantRecord[];
  dishes: RawDishRecord[];
} {
  const baseDir = resolveDatasetDir(datasetDir);
  const restaurantsPath = path.join(baseDir, 'restaurants.json');
  const dishesPath = path.join(baseDir, 'dishes.json');

  if (!fs.existsSync(restaurantsPath) || !fs.existsSync(dishesPath)) {
    throw new Error(
      `Dataset files not found in ${baseDir}. Expected restaurants.json and dishes.json.`,
    );
  }

  const rawRestaurants = JSON.parse(fs.readFileSync(restaurantsPath, 'utf8'));
  const rawDishes = JSON.parse(fs.readFileSync(dishesPath, 'utf8'));

  const restaurants = rawRestaurantsArraySchema.parse(rawRestaurants);
  const dishes = rawDishesArraySchema.parse(rawDishes);

  return { restaurants, dishes };
}

export function seedDatabase(
  db: Database.Database,
  datasetDir?: string,
): SeedSummary {
  const { restaurants, dishes } = loadDatasetFromDisk(datasetDir);

  const upsertRestaurant = db.prepare(`
    INSERT INTO restaurants (
      id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band
    ) VALUES (
      @id, @name, @city, @cuisine, @description, @lat, @lng, @rating, @open_hours, @is_open, @price_band
    )
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      city = excluded.city,
      cuisine = excluded.cuisine,
      description = excluded.description,
      lat = excluded.lat,
      lng = excluded.lng,
      rating = excluded.rating,
      open_hours = excluded.open_hours,
      is_open = excluded.is_open,
      price_band = excluded.price_band
  `);

  const upsertDish = db.prepare(`
    INSERT INTO dishes (
      id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens_json, price, prep_minutes, rating
    ) VALUES (
      @id, @restaurant_id, @name, @veg_type, @jain_friendly, @spice_level, @allergens_json, @price, @prep_minutes, @rating
    )
    ON CONFLICT(id) DO UPDATE SET
      restaurant_id = excluded.restaurant_id,
      name = excluded.name,
      veg_type = excluded.veg_type,
      jain_friendly = excluded.jain_friendly,
      spice_level = excluded.spice_level,
      allergens_json = excluded.allergens_json,
      price = excluded.price,
      prep_minutes = excluded.prep_minutes,
      rating = excluded.rating
  `);

  const insertDemoUser = db.prepare(`
    INSERT OR IGNORE INTO users (
      id, name, email, city, address, lat, lng, diet, allergens_json, budget_default, spice_max
    ) VALUES (
      @id, @name, @email, @city, @address, @lat, @lng, @diet, @allergens_json, @budget_default, @spice_max
    )
  `);

  const runSeedTransaction = db.transaction(() => {
    for (const r of restaurants) {
      upsertRestaurant.run({
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        description: r.description,
        lat: r.lat,
        lng: r.lng,
        rating: r.rating,
        open_hours: r.open_hours,
        is_open: r.is_open ? 1 : 0,
        price_band: r.price_band,
      });
    }

    for (const d of dishes) {
      upsertDish.run({
        id: d.id,
        restaurant_id: d.restaurant_id,
        name: d.name,
        veg_type: d.veg_type,
        jain_friendly: d.jain_friendly ? 1 : 0,
        spice_level: d.spice_level,
        allergens_json: JSON.stringify(d.allergens),
        price: d.price,
        prep_minutes: d.prep_minutes,
        rating: d.rating,
      });
    }

    for (const profile of DEMO_PROFILES) {
      insertDemoUser.run({
        id: profile.id,
        name: profile.name,
        email: profile.email,
        city: profile.city,
        address: profile.address,
        lat: profile.lat,
        lng: profile.lng,
        diet: profile.diet,
        allergens_json: JSON.stringify(profile.allergens),
        budget_default: profile.budget_default,
        spice_max: profile.spice_max,
      });
    }
  });

  runSeedTransaction();

  const totalRestaurantsInDb = (
    db.prepare('SELECT COUNT(*) AS count FROM restaurants').get() as { count: number }
  ).count;
  const totalDishesInDb = (
    db.prepare('SELECT COUNT(*) AS count FROM dishes').get() as { count: number }
  ).count;
  const totalUsersInDb = (
    db.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number }
  ).count;

  return {
    restaurantsLoaded: restaurants.length,
    dishesLoaded: dishes.length,
    demoProfilesEnsured: DEMO_PROFILES.length,
    totalRestaurantsInDb,
    totalDishesInDb,
    totalUsersInDb,
  };
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const db = openDatabase();
  try {
    const summary = seedDatabase(db);
    console.log('Seed completed successfully:');
    console.log(`  Restaurants loaded: ${summary.restaurantsLoaded} (DB total: ${summary.totalRestaurantsInDb})`);
    console.log(`  Dishes loaded:      ${summary.dishesLoaded} (DB total: ${summary.totalDishesInDb})`);
    console.log(`  Demo profiles:      ${summary.demoProfilesEnsured} ensured (DB total: ${summary.totalUsersInDb})`);
  } finally {
    db.close();
    closeDb();
  }
}
