import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { applySchema } from './schema.ts';

let singletonDb: Database.Database | null = null;
let singletonPath: string | null = null;

export function resolveDbPath(overridePath?: string): string {
  const configured = overridePath?.trim() || process.env.TWIGGY_DB_PATH?.trim();
  if (configured === ':memory:') {
    return ':memory:';
  }
  const target = configured || path.join('data', 'twiggy.sqlite');
  return path.isAbsolute(target) ? target : path.resolve(process.cwd(), target);
}

export function openDatabase(overridePath?: string): Database.Database {
  const dbPath = resolveDbPath(overridePath);

  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('synchronous = NORMAL');
  db.pragma('busy_timeout = 5000');

  applySchema(db);
  return db;
}

export function getDb(overridePath?: string): Database.Database {
  const resolved = resolveDbPath(overridePath);
  if (singletonDb && singletonDb.open && singletonPath === resolved) {
    return singletonDb;
  }
  if (singletonDb && singletonDb.open) {
    singletonDb.close();
  }
  singletonDb = openDatabase(resolved);
  singletonPath = resolved;
  return singletonDb;
}

export function closeDb(): void {
  if (singletonDb && singletonDb.open) {
    singletonDb.close();
  }
  singletonDb = null;
  singletonPath = null;
}
