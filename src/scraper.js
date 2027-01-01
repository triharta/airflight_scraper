import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DB_PATH, RETENTION_DAYS, readFlights, saveFlights } from './db.js';
import './env.js';

export const DEFAULT_SOURCE_URL =
  'https://docs.google.com/spreadsheets/d/13E6xGnze5UXyjkfHFpuWPZJni0Q4-DeYlEE7Bzkazmg/gviz/tq?tqx=out:csv&gid=1809431020';

const MONTHS = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12
};

const COLUMNS = {
  submittedAt: ['timestamp'],
  date: ['tanggal penerbangan'],
  registration: ['registrasi'],
  pic: ['pic'],
  sicPob: ['sic/pob'],
  route: ['rute penerbangan'],
  remark: ['remark']
};

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const input = text.replace(/^\uFEFF/, '');

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"') {
        if (input[i + 1] === '"') { cell += '"'; i += 1; }
        else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i += 1;
      row.push(cell); cell = '';
      if (row.some((value) => value.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }

  if (cell !== '' || row.length > 0) {
    row.push(cell);
    if (row.some((value) => value.trim() !== '')) rows.push(row);
  }
  return rows;
}

export function parseDate(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';

  let match = text.match(/^(\d{1,2})[-\s]([A-Za-z]{3})[-\s](\d{2,4})$/);
  if (match) {
    const month = MONTHS[match[2].toLowerCase()];
    if (month) {
      const year = match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3]);
      return `${year}-${String(month).padStart(2, '0')}-${match[1].padStart(2, '0')}`;
    }
  }

  match = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (match) return `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`;

  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  return text;
}

export function toCsvUrl(input) {
  let url;
  try { url = new URL(input); } catch { return input; }
  if (url.hostname !== 'docs.google.com' || !url.pathname.includes('/spreadsheets/d/')) return input;
  if (
    url.pathname.includes('/gviz/') ||
    url.pathname.endsWith('/export') ||
    url.pathname.endsWith('/pub')
  ) {
    return input;
  }
  const id = url.pathname.split('/spreadsheets/d/')[1].split('/')[0];
  const hashGid = new URLSearchParams(url.hash.replace(/^#/, '')).get('gid');
  const gid = url.searchParams.get('gid') || hashGid || '0';
  return `https://docs.google.com/spreadsheets/d/${id}/gviz/tq?tqx=out:csv&gid=${gid}`;
}

const SPREADSHEET_ERROR = /^#(VALUE!|REF!|N\/A|NAME\?|DIV\/0!|NUM!|NULL!|ERROR!)$/i;

export function parseFlights(csvText) {
  const rows = parseCsv(csvText);
  if (rows.length === 0) return [];

  // A broken IMPORTRANGE/QUERY leaves #VALUE!/#REF! in the header row; treat it
  // as a failed scrape instead of returning [] and wiping the stored flights.
  const errorCell = rows[0].find((cell) => SPREADSHEET_ERROR.test(cell.trim()));
  if (errorCell) {
    throw new Error(`Spreadsheet mengembalikan error ${errorCell.trim()}. Periksa formula dan akses sheet.`);
  }
  if (rows.length < 2) return [];

  const headers = rows[0].map((header) => header.trim().toLowerCase());
  const map = {};
  for (const [field, names] of Object.entries(COLUMNS)) {
    map[field] = names.map((name) => headers.indexOf(name)).find((index) => index >= 0) ?? -1;
  }
  if (map.date < 0) throw new Error('Kolom "Tanggal Penerbangan" tidak ditemukan di spreadsheet');

  const cell = (row, index) => (index >= 0 ? (row[index] ?? '').trim() : '');
  const flights = [];
  for (const row of rows.slice(1)) {
    const date = parseDate(cell(row, map.date));
    const registration = cell(row, map.registration);
    const route = cell(row, map.route);
    if (!date || (!registration && !route)) continue;

    const flight = {
      date,
      registration,
      pic: cell(row, map.pic),
      sicPob: cell(row, map.sicPob),
      route,
      remark: cell(row, map.remark)
    };
    const submittedAt = cell(row, map.submittedAt);
    if (submittedAt) flight.submittedAt = submittedAt;
    flights.push(flight);
  }
  return flights;
}

export function groupByDate(flights) {
  const grouped = {};
  for (const flight of flights) (grouped[flight.date] ??= []).push(flight);
  return Object.fromEntries(
    Object.entries(grouped).sort(([a], [b]) => a.localeCompare(b))
  );
}

export async function scrape(sourceUrl = process.env.GOOGLE_SHEETS_CSV_URL || DEFAULT_SOURCE_URL) {
  const csvUrl = toCsvUrl(sourceUrl);
  const response = await fetch(csvUrl, { redirect: 'follow' });
  if (!response.ok) {
    throw new Error(`Gagal mengambil spreadsheet (${response.status} ${response.statusText}). Pastikan sheet dapat diakses.`);
  }

  const flights = parseFlights(await response.text());
  const updatedAt = new Date().toISOString();
  saveFlights({ updatedAt, source: csvUrl, flights });
  const stored = readFlights();
  const allFlights = stored?.flights ?? flights;
  return {
    updatedAt,
    source: csvUrl,
    retentionDays: RETENTION_DAYS,
    total: allFlights.length,
    flightsByDate: groupByDate(allFlights)
  };
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  scrape()
    .then((result) => {
      console.log(`Tersimpan ${result.total} penerbangan ke ${DB_PATH}`);
    })
    .catch((error) => {
      console.error(`Scrape gagal: ${error.message}`);
      process.exitCode = 1;
    });
}
