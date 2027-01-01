import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { root } from './env.js';

export const DB_PATH = process.env.DB_PATH
  ? path.resolve(root, process.env.DB_PATH)
  : path.join(root, 'data', 'flights.db');

export const RETENTION_DAYS = null;

export function getTodayDate(now = new Date()) {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getRetentionCutoffDate(retentionDays = 30, now = new Date()) {
  const cutoff = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  cutoff.setUTCDate(cutoff.getUTCDate() - Math.max(1, retentionDays));
  return cutoff.toISOString().slice(0, 10);
}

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
      CREATE TABLE IF NOT EXISTS flight_hours (
        id INTEGER PRIMARY KEY,
        date TEXT NOT NULL,
        registration TEXT NOT NULL,
        pic TEXT NOT NULL,
        sic TEXT NOT NULL DEFAULT '',
        route TEXT NOT NULL DEFAULT '',
        block_off TEXT NOT NULL DEFAULT '',
        block_on TEXT NOT NULL DEFAULT '',
        duration_hours REAL NOT NULL,
        remarks TEXT NOT NULL DEFAULT '',
        created_by TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS service_logs (
        id INTEGER PRIMARY KEY,
        date TEXT NOT NULL,
        registration TEXT NOT NULL,
        service_type TEXT NOT NULL,
        aircraft_hours REAL NOT NULL DEFAULT 0,
        next_due_hours REAL,
        technician TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'selesai',
        notes TEXT NOT NULL DEFAULT '',
        created_by TEXT,
        created_at TEXT NOT NULL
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

export function pruneExpiredFlights(retentionDays = RETENTION_DAYS, now = new Date()) {
  const cutoff = getRetentionCutoffDate(retentionDays, now);
  const result = getDb()
    .prepare("DELETE FROM flights WHERE date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date < ?")
    .run(cutoff);
  return Number(result.changes || 0);
}

export function saveFlights({ updatedAt, source, flights }) {
  const conn = getDb();
  const incomingDates = [...new Set(flights.map((f) => f.date))];

  conn.exec('BEGIN');
  try {
    const deleteByDate = conn.prepare("DELETE FROM flights WHERE origin = 'scrape' AND date = ?");
    for (const date of incomingDates) {
      deleteByDate.run(date);
    }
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
    setMeta.run('retentionDays', 'forever');
    conn.exec('COMMIT');
  } catch (error) {
    conn.exec('ROLLBACK');
    throw error;
  }
}

export function readFlights({ onlyDate = null } = {}) {
  const conn = getDb();
  const meta = Object.fromEntries(conn.prepare('SELECT key, value FROM meta').all().map((r) => [r.key, r.value]));
  const rows = onlyDate
    ? conn.prepare(`${SELECT_FLIGHT} WHERE date = ? ORDER BY date DESC, id ASC`).all(onlyDate)
    : conn.prepare(`${SELECT_FLIGHT} ORDER BY date DESC, id ASC`).all();
  const flights = rows.map(toFlight);
  if (!meta.updatedAt && flights.length === 0 && !onlyDate) return null;
  return {
    updatedAt: meta.updatedAt ?? null,
    source: meta.source ?? null,
    retentionDays: null,
    flights
  };
}

export function readFlight(id) {
  const row = getDb().prepare(`${SELECT_FLIGHT} WHERE id = ?`).get(id);
  return row ? toFlight(row) : null;
}

function isValidIsoDate(date) {
  const parsed = new Date(`${date}T00:00:00Z`);
  return DATE_PATTERN.test(date) && !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

export function normalizeFlightHour(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { error: 'Body harus berupa objek JSON' };
  }
  const date = typeof input.date === 'string' ? input.date.trim() : '';
  if (!isValidIsoDate(date)) return { error: 'Tanggal wajib diisi dengan format YYYY-MM-DD' };

  const registration = typeof input.registration === 'string' ? input.registration.trim() : '';
  const pic = typeof input.pic === 'string' ? input.pic.trim() : '';
  if (!registration) return { error: 'Registrasi pesawat wajib diisi' };
  if (!pic) return { error: 'PIC wajib diisi' };

  const durationHours = Number(input.durationHours);
  if (!Number.isFinite(durationHours) || durationHours <= 0 || durationHours > 24) {
    return { error: 'Durasi jam terbang harus berupa angka > 0 dan <= 24' };
  }

  return {
    entry: {
      date,
      registration,
      pic,
      sic: typeof input.sic === 'string' ? input.sic.trim() : '',
      route: typeof input.route === 'string' ? input.route.trim() : '',
      blockOff: typeof input.blockOff === 'string' ? input.blockOff.trim() : '',
      blockOn: typeof input.blockOn === 'string' ? input.blockOn.trim() : '',
      durationHours: Math.round(durationHours * 100) / 100,
      remarks: typeof input.remarks === 'string' ? input.remarks.trim() : ''
    }
  };
}

function toFlightHour(row) {
  return {
    id: row.id,
    date: row.date,
    registration: row.registration,
    pic: row.pic,
    sic: row.sic,
    route: row.route,
    blockOff: row.block_off,
    blockOn: row.block_on,
    durationHours: row.duration_hours,
    remarks: row.remarks,
    createdBy: row.created_by ?? null,
    createdAt: row.created_at
  };
}

export function listFlightHours({ onlyDate = null } = {}) {
  const rows = (
    onlyDate
      ? getDb().prepare('SELECT * FROM flight_hours WHERE date = ? ORDER BY date DESC, id DESC').all(onlyDate)
      : getDb().prepare('SELECT * FROM flight_hours ORDER BY date DESC, id DESC').all()
  ).map(toFlightHour);
  const totalHoursByRegistration = {};
  let totalHours = 0;
  for (const row of rows) {
    totalHours += row.durationHours;
    totalHoursByRegistration[row.registration] =
      Math.round(((totalHoursByRegistration[row.registration] || 0) + row.durationHours) * 100) / 100;
  }
  return {
    total: rows.length,
    totalHours: Math.round(totalHours * 100) / 100,
    totalHoursByRegistration,
    entries: rows
  };
}

export function createFlightHour(entry, createdBy = null) {
  const now = new Date().toISOString();
  const result = getDb()
    .prepare(
      'INSERT INTO flight_hours (date, registration, pic, sic, route, block_off, block_on, duration_hours, remarks, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .run(
      entry.date,
      entry.registration,
      entry.pic,
      entry.sic,
      entry.route,
      entry.blockOff,
      entry.blockOn,
      entry.durationHours,
      entry.remarks,
      createdBy,
      now
    );
  const row = getDb().prepare('SELECT * FROM flight_hours WHERE id = ?').get(Number(result.lastInsertRowid));
  return toFlightHour(row);
}

export function updateFlightHour(id, entry) {
  const result = getDb()
    .prepare(
      'UPDATE flight_hours SET date = ?, registration = ?, pic = ?, sic = ?, route = ?, block_off = ?, block_on = ?, duration_hours = ?, remarks = ? WHERE id = ?'
    )
    .run(
      entry.date,
      entry.registration,
      entry.pic,
      entry.sic,
      entry.route,
      entry.blockOff,
      entry.blockOn,
      entry.durationHours,
      entry.remarks,
      id
    );
  if (result.changes === 0) return null;
  const row = getDb().prepare('SELECT * FROM flight_hours WHERE id = ?').get(id);
  return toFlightHour(row);
}

export function deleteFlightHour(id) {
  return getDb().prepare('DELETE FROM flight_hours WHERE id = ?').run(id).changes > 0;
}

const VALID_SERVICE_STATUS = new Set(['terjadwal', 'proses', 'selesai']);

export function normalizeServiceLog(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { error: 'Body harus berupa objek JSON' };
  }
  const date = typeof input.date === 'string' ? input.date.trim() : '';
  if (!isValidIsoDate(date)) return { error: 'Tanggal wajib diisi dengan format YYYY-MM-DD' };

  const registration = typeof input.registration === 'string' ? input.registration.trim() : '';
  const serviceType = typeof input.serviceType === 'string' ? input.serviceType.trim() : '';
  if (!registration) return { error: 'Registrasi pesawat wajib diisi' };
  if (!serviceType) return { error: 'Jenis service wajib diisi' };

  const aircraftHours = Number(input.aircraftHours ?? 0);
  if (!Number.isFinite(aircraftHours) || aircraftHours < 0) {
    return { error: 'Jam terbang pesawat harus berupa angka >= 0' };
  }

  let nextDueHours = null;
  if (input.nextDueHours !== undefined && input.nextDueHours !== null && input.nextDueHours !== '') {
    nextDueHours = Number(input.nextDueHours);
    if (!Number.isFinite(nextDueHours) || nextDueHours < 0) {
      return { error: 'Target jam service berikutnya harus berupa angka >= 0' };
    }
  }

  const status = typeof input.status === 'string' ? input.status.trim().toLowerCase() : 'selesai';
  if (!VALID_SERVICE_STATUS.has(status)) {
    return { error: 'Status service harus terjadwal, proses, atau selesai' };
  }

  return {
    entry: {
      date,
      registration,
      serviceType,
      aircraftHours: Math.round(aircraftHours * 100) / 100,
      nextDueHours: nextDueHours === null ? null : Math.round(nextDueHours * 100) / 100,
      technician: typeof input.technician === 'string' ? input.technician.trim() : '',
      status,
      notes: typeof input.notes === 'string' ? input.notes.trim() : ''
    }
  };
}

function toServiceLog(row) {
  return {
    id: row.id,
    date: row.date,
    registration: row.registration,
    serviceType: row.service_type,
    aircraftHours: row.aircraft_hours,
    nextDueHours: row.next_due_hours,
    technician: row.technician,
    status: row.status,
    notes: row.notes,
    createdBy: row.created_by ?? null,
    createdAt: row.created_at
  };
}

export function listServiceLogs({ onlyDate = null } = {}) {
  const entries = (
    onlyDate
      ? getDb().prepare('SELECT * FROM service_logs WHERE date = ? ORDER BY date DESC, id DESC').all(onlyDate)
      : getDb().prepare('SELECT * FROM service_logs ORDER BY date DESC, id DESC').all()
  ).map(toServiceLog);
  return { total: entries.length, entries };
}

export function createServiceLog(entry, createdBy = null) {
  const now = new Date().toISOString();
  const result = getDb()
    .prepare(
      'INSERT INTO service_logs (date, registration, service_type, aircraft_hours, next_due_hours, technician, status, notes, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .run(
      entry.date,
      entry.registration,
      entry.serviceType,
      entry.aircraftHours,
      entry.nextDueHours,
      entry.technician,
      entry.status,
      entry.notes,
      createdBy,
      now
    );
  const row = getDb().prepare('SELECT * FROM service_logs WHERE id = ?').get(Number(result.lastInsertRowid));
  return toServiceLog(row);
}

export function updateServiceLog(id, entry) {
  const result = getDb()
    .prepare(
      'UPDATE service_logs SET date = ?, registration = ?, service_type = ?, aircraft_hours = ?, next_due_hours = ?, technician = ?, status = ?, notes = ? WHERE id = ?'
    )
    .run(
      entry.date,
      entry.registration,
      entry.serviceType,
      entry.aircraftHours,
      entry.nextDueHours,
      entry.technician,
      entry.status,
      entry.notes,
      id
    );
  if (result.changes === 0) return null;
  const row = getDb().prepare('SELECT * FROM service_logs WHERE id = ?').get(id);
  return toServiceLog(row);
}

export function deleteServiceLog(id) {
  return getDb().prepare('DELETE FROM service_logs WHERE id = ?').run(id).changes > 0;
}

export function closeDb() {
  db?.close();
  db = undefined;
}
