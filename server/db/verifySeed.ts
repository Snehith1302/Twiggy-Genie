import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openDatabase } from './connection.ts';
import { DEMO_PROFILES } from './demoProfiles.ts';
import { REQUIRED_TABLES } from './schema.ts';
import { resolveDatasetDir, seedDatabase } from './seed.ts';

function main(): void {
  const db = openDatabase();
  try {
    const journalMode = db.pragma('journal_mode', { simple: true });
    const foreignKeys = db.pragma('foreign_keys', { simple: true });
    assert.equal(String(journalMode).toLowerCase(), 'wal', 'Expected WAL journal mode');
    assert.equal(Number(foreignKeys), 1, 'Expected foreign_keys = ON');

    // Verify all 10 required tables exist
    const existingTables = new Set(
      (
        db
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
          .all() as Array<{ name: string }>
      ).map((row) => row.name),
    );
    for (const table of REQUIRED_TABLES) {
      assert.ok(existingTables.has(table), `Missing required table: ${table}`);
    }

    // Run seed once
    const firstRun = seedDatabase(db);
    assert.equal(firstRun.totalRestaurantsInDb, 120, 'Expected 120 restaurants after first seed');
    assert.equal(firstRun.totalDishesInDb, 3000, 'Expected 3000 dishes after first seed');
    assert.ok(firstRun.totalUsersInDb >= DEMO_PROFILES.length, 'Expected demo profiles to exist');

    // Run seed a second time to verify idempotency
    const secondRun = seedDatabase(db);
    assert.equal(secondRun.totalRestaurantsInDb, 120, 'Duplicate restaurants detected on re-seed');
    assert.equal(secondRun.totalDishesInDb, 3000, 'Duplicate dishes detected on re-seed');
    assert.equal(
      secondRun.totalUsersInDb,
      firstRun.totalUsersInDb,
      'Duplicate users detected on re-seed',
    );

    // Unique ID checks
    const uniqueRestaurants = (
      db.prepare('SELECT COUNT(DISTINCT id) AS count FROM restaurants').get() as { count: number }
    ).count;
    const uniqueDishes = (
      db.prepare('SELECT COUNT(DISTINCT id) AS count FROM dishes').get() as { count: number }
    ).count;
    assert.equal(uniqueRestaurants, 120, 'Restaurant IDs are not unique');
    assert.equal(uniqueDishes, 3000, 'Dish IDs are not unique');

    // Compare ID sets and counts directly against raw JSON
    const dsDir = resolveDatasetDir();
    const rawRestaurants = JSON.parse(
      fs.readFileSync(path.join(dsDir, 'restaurants.json'), 'utf8'),
    ) as Array<{ id: string; is_open: boolean; description: string }>;
    const rawDishes = JSON.parse(
      fs.readFileSync(path.join(dsDir, 'dishes.json'), 'utf8'),
    ) as Array<{ id: string; spice_level: number; allergens: string[] }>;

    const dbRestaurants = db
      .prepare('SELECT id, is_open, description FROM restaurants ORDER BY id ASC')
      .all() as Array<{ id: string; is_open: number; description: string }>;
    const rawRestById = new Map(rawRestaurants.map((r) => [r.id, r]));
    for (const row of dbRestaurants) {
      const source = rawRestById.get(row.id);
      assert.ok(source, `Unexpected restaurant ID in DB: ${row.id}`);
      assert.equal(row.is_open === 1, source.is_open, `is_open mismatch for ${row.id}`);
      assert.equal(
        row.description,
        source.description,
        `description mutated for ${row.id}`,
      );
    }

    // Spice level range 0..5 exact match
    const spiceRows = db
      .prepare(
        'SELECT spice_level, COUNT(*) AS count FROM dishes GROUP BY spice_level ORDER BY spice_level ASC',
      )
      .all() as Array<{ spice_level: number; count: number }>;
    const spiceMap = Object.fromEntries(spiceRows.map((r) => [r.spice_level, r.count]));
    const expectedSpice: Record<number, number> = {};
    for (const d of rawDishes) {
      expectedSpice[d.spice_level] = (expectedSpice[d.spice_level] ?? 0) + 1;
    }
    assert.deepEqual(spiceMap, expectedSpice, 'Spice level distribution mismatch');
    for (let lvl = 0; lvl <= 5; lvl += 1) {
      assert.ok((spiceMap[lvl] ?? 0) > 0, `Expected dishes with spice_level=${lvl}`);
    }

    // Allergen JSON array integrity
    const dishAllergenRows = db
      .prepare('SELECT id, allergens_json FROM dishes')
      .all() as Array<{ id: string; allergens_json: string }>;
    let dishesWithAllergens = 0;
    const rawDishById = new Map(rawDishes.map((d) => [d.id, d]));
    for (const row of dishAllergenRows) {
      const parsed = JSON.parse(row.allergens_json);
      assert.ok(Array.isArray(parsed), `Allergens not an array for ${row.id}`);
      const expected = rawDishById.get(row.id)?.allergens;
      assert.deepEqual(parsed, expected, `Allergen array mismatch for ${row.id}`);
      if (parsed.length > 0) dishesWithAllergens += 1;
    }

    // Foreign key integrity check
    const fkViolations = db.pragma('foreign_key_check') as unknown[];
    assert.equal(fkViolations.length, 0, `Foreign key violations found: ${JSON.stringify(fkViolations)}`);

    // Closed restaurants check
    const closedCount = (
      db.prepare('SELECT COUNT(*) AS count FROM restaurants WHERE is_open = 0').get() as {
        count: number;
      }
    ).count;

    // Demo profiles coverage check
    const userCities = (
      db.prepare('SELECT DISTINCT city FROM users ORDER BY city ASC').all() as Array<{
        city: string;
      }>
    ).map((r) => r.city);

    console.log('=== Phase 1 Verification Passed ===');
    console.log(`  SQLite mode:          journal_mode=${journalMode}, foreign_keys=${foreignKeys}`);
    console.log(`  Tables verified:      ${REQUIRED_TABLES.length} / ${REQUIRED_TABLES.length}`);
    console.log(`  Restaurants:          ${uniqueRestaurants} unique (${closedCount} closed)`);
    console.log(`  Dishes:               ${uniqueDishes} unique (${dishesWithAllergens} with >=1 allergen)`);
    console.log(`  Spice distribution:   ${JSON.stringify(spiceMap)}`);
    console.log(`  Foreign key errors:   ${fkViolations.length}`);
    console.log(`  Demo user cities:     ${userCities.join(', ')}`);
    console.log(`  Idempotency re-seed:  PASS (${secondRun.totalRestaurantsInDb} restaurants, ${secondRun.totalDishesInDb} dishes, ${secondRun.totalUsersInDb} users)`);
  } finally {
    db.close();
  }
}

main();
