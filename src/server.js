import { timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import { closeDb, readFlights } from './db.js';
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

function isAuthorized(request) {
  const provided = request.headers['x-api-key'] || (request.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (typeof provided !== 'string') return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(apiKey);
  return a.length === b.length && timingSafeEqual(a, b);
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
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key'
    });
    response.end();
    return;
  }

  try {
    if (request.method === 'GET' && url.pathname === '/health') {
      send(response, 200, { ok: true });
      return;
    }

    if (url.pathname.startsWith('/api/') && !isAuthorized(request)) {
      send(response, 401, { error: 'API key tidak valid. Kirim header Authorization: Bearer <API_KEY> atau X-API-Key.' });
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/flights') {
      const data = readFlights();
      if (!data) {
        send(response, 404, { error: 'Belum ada data. Panggil POST /api/scrape terlebih dahulu.' });
        return;
      }
      send(response, 200, {
        updatedAt: data.updatedAt,
        source: data.source,
        total: data.flights.length,
        flightsByDate: groupByDate(data.flights)
      });
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/scrape') {
      send(response, 200, await runScrape());
      return;
    }

    send(response, 404, { error: 'Endpoint tidak ditemukan' });
  } catch (error) {
    console.error(error);
    send(response, 500, { error: error.message });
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
