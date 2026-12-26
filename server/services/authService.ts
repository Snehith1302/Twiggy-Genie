import type Database from 'better-sqlite3';
import crypto from 'node:crypto';
import type {
  Allergen,
  ApiTokenSummary,
  City,
  DietType,
  PublicUserProfile,
  UserProfile,
} from '../../shared/types.ts';
import { AppError } from '../lib/errors.ts';
import { CITY_DEFAULT_COORDS, parseAllergensJson } from './safety.ts';

interface UserRow {
  id: string;
  name: string;
  email: string;
  city: City;
  address: string;
  lat: number;
  lng: number;
  diet: DietType;
  allergens_json: string;
  budget_default: number | null;
  spice_max: number;
  created_at: string;
}

interface TokenRow {
  id: string;
  user_id: string;
  label: string;
  token_prefix: string;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export function generateRawToken(): string {
  return `twg_${crypto.randomBytes(24).toString('base64url')}`;
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function extractBearerToken(authorizationHeader?: string | string[]): string | null {
  if (!authorizationHeader || Array.isArray(authorizationHeader)) {
    return null;
  }
  const match = /^Bearer\s+([^\s]+)$/i.exec(authorizationHeader.trim());
  return match ? match[1] : null;
}

function mapUserRow(row: UserRow): UserProfile {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    city: row.city,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    diet: row.diet,
    allergens: parseAllergensJson(row.allergens_json),
    budget_default: row.budget_default,
    spice_max: row.spice_max,
    created_at: row.created_at,
  };
}

function mapPublicUserRow(row: UserRow): PublicUserProfile {
  return {
    id: row.id,
    name: row.name,
    city: row.city,
    diet: row.diet,
    allergens: parseAllergensJson(row.allergens_json),
    budget_default: row.budget_default,
    spice_max: row.spice_max,
  };
}

function mapTokenRow(row: TokenRow): ApiTokenSummary {
  return {
    id: row.id,
    user_id: row.user_id,
    label: row.label,
    token_prefix: row.token_prefix,
    last_used_at: row.last_used_at,
    revoked_at: row.revoked_at,
    created_at: row.created_at,
  };
}

export function listPublicDemoProfiles(db: Database.Database): PublicUserProfile[] {
  const rows = db
    .prepare(
      `SELECT id, name, email, city, address, lat, lng, diet, allergens_json, budget_default, spice_max, created_at
       FROM users
       WHERE email LIKE '%.demo@twiggy.local'
       ORDER BY created_at ASC, name ASC`,
    )
    .all() as UserRow[];

  return rows.map(mapPublicUserRow);
}

export function mintTokenForUser(
  db: Database.Database,
  userId: string,
  label: string,
): { token: string; token_meta: ApiTokenSummary } {
  const rawToken = generateRawToken();
  const tokenHash = hashToken(rawToken);
  const tokenId = `tok_${crypto.randomBytes(12).toString('base64url')}`;
  const tokenPrefix = rawToken.slice(0, 10);
  const trimmedLabel = label.trim().slice(0, 80) || 'API Token';

  db.prepare(
    `INSERT INTO api_tokens (id, user_id, label, token_prefix, token_hash)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(tokenId, userId, trimmedLabel, tokenPrefix, tokenHash);

  const row = db
    .prepare(
      `SELECT id, user_id, label, token_prefix, last_used_at, revoked_at, created_at
       FROM api_tokens
       WHERE id = ?`,
    )
    .get(tokenId) as TokenRow;

  return {
    token: rawToken,
    token_meta: mapTokenRow(row),
  };
}

export function createDemoSession(
  db: Database.Database,
  profileId: string,
  label = 'Web Session',
): { token: string; token_meta: ApiTokenSummary; user: UserProfile } {
  const row = db
    .prepare(
      `SELECT id, name, email, city, address, lat, lng, diet, allergens_json, budget_default, spice_max, created_at
       FROM users
       WHERE id = ? AND email LIKE '%.demo@twiggy.local'`,
    )
    .get(profileId) as UserRow | undefined;

  if (!row) {
    throw new AppError(404, 'NOT_FOUND', `Demo profile '${profileId}' was not found.`);
  }

  const minted = mintTokenForUser(db, row.id, label);
  return {
    ...minted,
    user: mapUserRow(row),
  };
}

export function createEvalUserAndToken(
  db: Database.Database,
  input: {
    name?: string;
    city: City;
    diet: DietType;
    allergens: Allergen[];
    budget?: number | null;
    spice_max?: number;
    address?: string;
    lat?: number;
    lng?: number;
  },
): { token: string; token_meta: ApiTokenSummary; user: UserProfile } {
  const suffix = crypto.randomBytes(8).toString('hex');
  const userId = `eval_${suffix}`;
  const email = `${userId}@eval.twiggy.local`;
  const defaults = CITY_DEFAULT_COORDS[input.city];
  const dedupedAllergens = Array.from(new Set(input.allergens));

  const createTx = db.transaction(() => {
    db.prepare(
      `INSERT INTO users (id, name, email, city, address, lat, lng, diet, allergens_json, budget_default, spice_max)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      userId,
      input.name?.trim() || `Eval User ${suffix.slice(0, 6)}`,
      email,
      input.city,
      input.address?.trim() || defaults.address,
      input.lat ?? defaults.lat,
      input.lng ?? defaults.lng,
      input.diet,
      JSON.stringify(dedupedAllergens),
      input.budget ?? null,
      input.spice_max ?? 5,
    );

    return mintTokenForUser(db, userId, 'Eval Token');
  });

  const minted = createTx();
  const userRow = db
    .prepare(
      `SELECT id, name, email, city, address, lat, lng, diet, allergens_json, budget_default, spice_max, created_at
       FROM users
       WHERE id = ?`,
    )
    .get(userId) as UserRow;

  return {
    ...minted,
    user: mapUserRow(userRow),
  };
}

export function authenticateToken(db: Database.Database, rawToken: string): UserProfile | null {
  if (!rawToken || !rawToken.startsWith('twg_')) {
    return null;
  }

  const tokenHash = hashToken(rawToken);
  const row = db
    .prepare(
      `SELECT
         t.id AS token_id,
         u.id, u.name, u.email, u.city, u.address, u.lat, u.lng,
         u.diet, u.allergens_json, u.budget_default, u.spice_max, u.created_at
       FROM api_tokens t
       INNER JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = ? AND t.revoked_at IS NULL`,
    )
    .get(tokenHash) as (UserRow & { token_id: string }) | undefined;

  if (!row) {
    return null;
  }

  db.prepare(
    `UPDATE api_tokens
     SET last_used_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`,
  ).run(row.token_id);

  return mapUserRow(row);
}

export function listTokensForUser(db: Database.Database, userId: string): ApiTokenSummary[] {
  const rows = db
    .prepare(
      `SELECT id, user_id, label, token_prefix, last_used_at, revoked_at, created_at
       FROM api_tokens
       WHERE user_id = ?
       ORDER BY created_at DESC`,
    )
    .all(userId) as TokenRow[];

  return rows.map(mapTokenRow);
}

export function revokeTokenForUser(
  db: Database.Database,
  userId: string,
  tokenId: string,
): ApiTokenSummary {
  const result = db
    .prepare(
      `UPDATE api_tokens
       SET revoked_at = COALESCE(revoked_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
       WHERE id = ? AND user_id = ?`,
    )
    .run(tokenId, userId);

  if (result.changes === 0) {
    throw new AppError(404, 'NOT_FOUND', `Token '${tokenId}' was not found.`);
  }

  const row = db
    .prepare(
      `SELECT id, user_id, label, token_prefix, last_used_at, revoked_at, created_at
       FROM api_tokens
       WHERE id = ? AND user_id = ?`,
    )
    .get(tokenId, userId) as TokenRow;

  return mapTokenRow(row);
}

export function getUserById(db: Database.Database, userId: string): UserProfile {
  const row = db
    .prepare(
      `SELECT id, name, email, city, address, lat, lng, diet, allergens_json, budget_default, spice_max, created_at
       FROM users
       WHERE id = ?`,
    )
    .get(userId) as UserRow | undefined;

  if (!row) {
    throw new AppError(404, 'NOT_FOUND', 'User not found.');
  }
  return mapUserRow(row);
}

export function updateUserProfile(
  db: Database.Database,
  userId: string,
  patch: {
    address?: string;
    lat?: number;
    lng?: number;
    diet?: DietType;
    allergens?: Allergen[];
    budget_default?: number | null;
    spice_max?: number;
  },
): UserProfile {
  const existing = getUserById(db, userId);
  const nextAddress = patch.address?.trim() ?? existing.address;
  const nextLat = patch.lat ?? existing.lat;
  const nextLng = patch.lng ?? existing.lng;
  const nextDiet = patch.diet ?? existing.diet;
  const nextAllergens =
    patch.allergens !== undefined
      ? Array.from(new Set(patch.allergens))
      : existing.allergens;
  const nextBudget =
    patch.budget_default !== undefined ? patch.budget_default : existing.budget_default;
  const nextSpiceMax = patch.spice_max ?? existing.spice_max;

  db.prepare(
    `UPDATE users
     SET address = ?, lat = ?, lng = ?, diet = ?, allergens_json = ?, budget_default = ?, spice_max = ?
     WHERE id = ?`,
  ).run(
    nextAddress,
    nextLat,
    nextLng,
    nextDiet,
    JSON.stringify(nextAllergens),
    nextBudget,
    nextSpiceMax,
    userId,
  );

  return getUserById(db, userId);
}
