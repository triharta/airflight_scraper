import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { authenticateRequest, getGoogleClientId } from './auth.js';
import {
  closeDb,
  createFlight,
  createFlightHour,
  createServiceLog,
  deleteFlight,
  deleteFlightHour,
  deleteServiceLog,
  getTodayDate,
  listFlightHours,
  listServiceLogs,
  normalizeFlight,
  normalizeFlightHour,
  normalizeServiceLog,
  readFlights,
  updateFlight,
  updateFlightHour,
  updateServiceLog
} from './db.js';
import { root } from './env.js';
import { groupByDate, scrape } from './scraper.js';

const apiKey = process.env.API_KEY;
if (!apiKey) {
  console.error('API_KEY belum diset di .env. Server tidak dijalankan.');
  process.exit(1);
}

const port = Number(process.env.PORT || 3000);
const scrapeIntervalMs = Number(process.env.SCRAPE_INTERVAL_MS) || 5 * 60 * 1000;
const headers = {
  'Content-Type': 'application/json; charset=utf-8',
  'Access-Control-Allow-Origin': '*'
};

function send(response, status, body) {
  response.writeHead(status, headers);
  response.end(JSON.stringify(body));
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let raw = '';
    request.setEncoding('utf8');
    request.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) {
        reject(new Error('Body terlalu besar'));
        request.destroy();
      }
    });
    request.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Body bukan JSON yang valid'));
      }
    });
    request.on('error', reject);
  });
}

function parseId(value) {
  return /^\d+$/.test(value) ? Number(value) : null;
}

let scraping = null;

function runScrape() {
  scraping ??= scrape().finally(() => { scraping = null; });
  return scraping;
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);

  if (request.method === 'OPTIONS') {
    response.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key'
    });
    response.end();
    return;
  }

  try {
    if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      const uiPath = path.join(root, 'public', 'index.html');
      if (existsSync(uiPath)) {
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        response.end(readFileSync(uiPath, 'utf8'));
        return;
      }
    }

    if (request.method === 'GET' && url.pathname === '/health') {
      send(response, 200, { ok: true });
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/auth/config') {
      send(response, 200, {
        googleClientId: getGoogleClientId(),
        authRequired: true
      });
      return;
    }

    let currentUser = null;
    if (url.pathname.startsWith('/api/')) {
      currentUser = await authenticateRequest(request, apiKey);
      if (!currentUser) {
        send(response, 401, {
          error: 'Autentikasi diperlukan. Login dengan Google atau kirim API key yang valid.'
        });
        return;
      }
    }

    if (request.method === 'GET' && url.pathname === '/api/auth/me') {
      send(response, 200, currentUser);
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/flights') {
      const today = getTodayDate();
      const isAdmin = Boolean(currentUser?.isAdmin);
      const data = readFlights({ onlyDate: isAdmin ? null : today });
      if (!data) {
        send(response, 404, { error: 'Belum ada data. Panggil POST /api/scrape terlebih dahulu.' });
        return;
      }
      send(response, 200, {
        updatedAt: data.updatedAt,
        source: data.source,
        retentionDays: null,
        isAdmin,
        today,
        scope: isAdmin ? 'all' : 'today',
        total: data.flights.length,
        flightsByDate: groupByDate(data.flights)
      });
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/flights') {
      const { flight, error } = normalizeFlight(await readJson(request));
      if (error) {
        send(response, 400, { error });
        return;
      }
      send(response, 201, createFlight(flight));
      return;
    }

    const flightMatch = url.pathname.match(/^\/api\/flights\/([^/]+)$/);
    if (flightMatch && (request.method === 'PUT' || request.method === 'DELETE')) {
      const id = parseId(flightMatch[1]);
      if (id === null) {
        send(response, 400, { error: 'ID harus berupa angka' });
        return;
      }
      if (request.method === 'DELETE') {
        if (!deleteFlight(id)) {
          send(response, 404, { error: 'Penerbangan tidak ditemukan' });
          return;
        }
        send(response, 200, { ok: true });
        return;
      }
      const { flight, error } = normalizeFlight(await readJson(request));
      if (error) {
        send(response, 400, { error });
        return;
      }
      const updated = updateFlight(id, flight);
      if (!updated) {
        send(response, 404, { error: 'Penerbangan tidak ditemukan' });
        return;
      }
      send(response, 200, updated);
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/scrape') {
      send(response, 200, await runScrape());
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/flight-hours') {
      const onlyDate = currentUser?.isAdmin ? null : getTodayDate();
      send(response, 200, listFlightHours({ onlyDate }));
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/flight-hours') {
      const { entry, error } = normalizeFlightHour(await readJson(request));
      if (error) {
        send(response, 400, { error });
        return;
      }
      send(response, 201, createFlightHour(entry, currentUser?.email ?? null));
      return;
    }

    const hourMatch = url.pathname.match(/^\/api\/flight-hours\/([^/]+)$/);
    if (hourMatch && (request.method === 'PUT' || request.method === 'DELETE')) {
      const id = parseId(hourMatch[1]);
      if (id === null) {
        send(response, 400, { error: 'ID harus berupa angka' });
        return;
      }
      if (request.method === 'DELETE') {
        if (!deleteFlightHour(id)) {
          send(response, 404, { error: 'Log jam terbang tidak ditemukan' });
          return;
        }
        send(response, 200, { ok: true });
        return;
      }
      const { entry, error } = normalizeFlightHour(await readJson(request));
      if (error) {
        send(response, 400, { error });
        return;
      }
      const updated = updateFlightHour(id, entry);
      if (!updated) {
        send(response, 404, { error: 'Log jam terbang tidak ditemukan' });
        return;
      }
      send(response, 200, updated);
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/service-logs') {
      const onlyDate = currentUser?.isAdmin ? null : getTodayDate();
      send(response, 200, listServiceLogs({ onlyDate }));
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/service-logs') {
      const { entry, error } = normalizeServiceLog(await readJson(request));
      if (error) {
        send(response, 400, { error });
        return;
      }
      send(response, 201, createServiceLog(entry, currentUser?.email ?? null));
      return;
    }

    const serviceMatch = url.pathname.match(/^\/api\/service-logs\/([^/]+)$/);
    if (serviceMatch && (request.method === 'PUT' || request.method === 'DELETE')) {
      const id = parseId(serviceMatch[1]);
      if (id === null) {
        send(response, 400, { error: 'ID harus berupa angka' });
        return;
      }
      if (request.method === 'DELETE') {
        if (!deleteServiceLog(id)) {
          send(response, 404, { error: 'Log service tidak ditemukan' });
          return;
        }
        send(response, 200, { ok: true });
        return;
      }
      const { entry, error } = normalizeServiceLog(await readJson(request));
      if (error) {
        send(response, 400, { error });
        return;
      }
      const updated = updateServiceLog(id, entry);
      if (!updated) {
        send(response, 404, { error: 'Log service tidak ditemukan' });
        return;
      }
      send(response, 200, updated);
      return;
    }

    send(response, 404, { error: 'Endpoint tidak ditemukan' });
  } catch (error) {
    console.error(error);
    const status = error.message === 'Body bukan JSON yang valid' || error.message === 'Body terlalu besar' ? 400 : 500;
    send(response, status, { error: error.message });
  }
});

setInterval(() => {
  runScrape()
    .then((result) => console.log(`Scrape berkala: ${result.total} penerbangan`))
    .catch((error) => console.error(`Scrape berkala gagal: ${error.message}`));
}, scrapeIntervalMs);

server.listen(port, () => {
  console.log(`Scraper server berjalan di http://localhost:${port}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close();
    closeDb();
    process.exit(0);
  });
}
