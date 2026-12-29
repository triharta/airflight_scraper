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
        submitted_at TEXT,
        origin TEXT NOT NULL DEFAULT 'scrape'
      );
    `);
    const columns = db.prepare('PRAGMA table_info(flights)').all().map((column) => column.name);
    if (!columns.includes('origin')) {
      db.exec("ALTER TABLE flights ADD COLUMN origin TEXT NOT NULL DEFAULT 'scrape'");
    }
  }
  return db;
}

const FIELDS = ['registration', 'pic', 'sicPob', 'route', 'remark'];
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function normalizeFlight(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { error: 'Body harus berupa objek JSON' };
  }
  const date = typeof input.date === 'string' ? input.date.trim() : '';
  const parsedDate = new Date(`${date}T00:00:00Z`);
  if (!DATE_PATTERN.test(date) || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) {
    return { error: 'Tanggal wajib diisi dengan format YYYY-MM-DD' };
  }

  const flight = { date };
  for (const field of FIELDS) {
    const value = input[field] ?? '';
    if (typeof value !== 'string') return { error: `Field ${field} harus berupa string` };
    flight[field] = value.trim();
  }
  if (!flight.registration && !flight.route) {
    return { error: 'Isi minimal registrasi atau rute' };
  }

  const submittedAt = input.submittedAt ?? '';
  if (typeof submittedAt !== 'string') return { error: 'Field submittedAt harus berupa string' };
  flight.submittedAt = submittedAt.trim() || null;
  return { flight };
}

function toFlight(row) {
  const flight = {
    id: row.id,
    date: row.date,
    registration: row.registration,
    pic: row.pic,
    sicPob: row.sic_pob,
    route: row.route,
    remark: row.remark,
    origin: row.origin
  };
  if (row.submitted_at) flight.submittedAt = row.submitted_at;
  return flight;
}

const SELECT_FLIGHT = 'SELECT id, date, registration, pic, sic_pob, route, remark, submitted_at, origin FROM flights';

export function createFlight(flight) {
  const result = getDb()
    .prepare("INSERT INTO flights (date, registration, pic, sic_pob, route, remark, submitted_at, origin) VALUES (?, ?, ?, ?, ?, ?, ?, 'manual')")
    .run(flight.date, flight.registration, flight.pic, flight.sicPob, flight.route, flight.remark, flight.submittedAt);
  return readFlight(Number(result.lastInsertRowid));
}

export function updateFlight(id, flight) {
  // Edited rows become manual so the next scrape does not overwrite them.
  const result = getDb()
    .prepare("UPDATE flights SET date = ?, registration = ?, pic = ?, sic_pob = ?, route = ?, remark = ?, submitted_at = ?, origin = 'manual' WHERE id = ?")
    .run(flight.date, flight.registration, flight.pic, flight.sicPob, flight.route, flight.remark, flight.submittedAt, id);
  return result.changes > 0 ? readFlight(id) : null;
}

export function deleteFlight(id) {
  return getDb().prepare('DELETE FROM flights WHERE id = ?').run(id).changes > 0;
}

export function saveFlights({ updatedAt, source, flights }) {
  const conn = getDb();
  conn.exec('BEGIN');
  try {
    conn.exec("DELETE FROM flights WHERE origin = 'scrape'");
    const insert = conn.prepare(
      "INSERT INTO flights (date, registration, pic, sic_pob, route, remark, submitted_at, origin) VALUES (?, ?, ?, ?, ?, ?, ?, 'scrape')"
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
  const flights = conn.prepare(`${SELECT_FLIGHT} ORDER BY id`).all().map(toFlight);
  if (!meta.updatedAt && flights.length === 0) return null;
  return { updatedAt: meta.updatedAt ?? null, source: meta.source ?? null, flights };
}

export function readFlight(id) {
  const row = getDb().prepare(`${SELECT_FLIGHT} WHERE id = ?`).get(id);
  return row ? toFlight(row) : null;
}

export function closeDb() {
  db?.close();
  db = undefined;
}
