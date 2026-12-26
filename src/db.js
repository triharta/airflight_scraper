import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { root } from './env.js';

export const DB_PATH = process.env.DB_PATH
  ? path.resolve(root, process.env.DB_PATH)
  : path.join(root, 'data', 'flights.db');

let db;

function getDb() {
  if (!db) {
    mkdirSync(path.dirname(DB_PATH), { recursive: true });
    db = new DatabaseSync(DB_PATH);
    db.exec(`
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS flights (
        id INTEGER PRIMARY KEY,
        date TEXT NOT NULL,
        registration TEXT NOT NULL,
        pic TEXT NOT NULL,
        sic_pob TEXT NOT NULL,
        route TEXT NOT NULL,
        remark TEXT NOT NULL,
        submitted_at TEXT
      );
    `);
  }
  return db;
}

export function saveFlights({ updatedAt, source, flights }) {
  const conn = getDb();
  conn.exec('BEGIN');
  try {
    conn.exec('DELETE FROM flights');
    const insert = conn.prepare(
      'INSERT INTO flights (date, registration, pic, sic_pob, route, remark, submitted_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    for (const f of flights) {
      insert.run(f.date, f.registration, f.pic, f.sicPob, f.route, f.remark, f.submittedAt ?? null);
    }
    const setMeta = conn.prepare(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    );
    setMeta.run('updatedAt', updatedAt);
    setMeta.run('source', source);
    conn.exec('COMMIT');
  } catch (error) {
    conn.exec('ROLLBACK');
    throw error;
  }
}

export function readFlights() {
  const conn = getDb();
  const meta = Object.fromEntries(conn.prepare('SELECT key, value FROM meta').all().map((r) => [r.key, r.value]));
  if (!meta.updatedAt) return null;
  const flights = conn
    .prepare('SELECT date, registration, pic, sic_pob, route, remark, submitted_at FROM flights ORDER BY id')
    .all()
    .map((r) => {
      const flight = {
        date: r.date,
        registration: r.registration,
        pic: r.pic,
        sicPob: r.sic_pob,
        route: r.route,
        remark: r.remark
      };
      if (r.submitted_at) flight.submittedAt = r.submitted_at;
      return flight;
    });
  return { updatedAt: meta.updatedAt, source: meta.source, flights };
}

export function closeDb() {
  db?.close();
  db = undefined;
}
