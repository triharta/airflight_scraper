# API Documentation — Air Flight Scraper

HTTP API untuk mengambil data penerbangan hasil scrape spreadsheet Google Sheets.

- **Base URL**: `http://localhost:3000` (port mengikuti env `PORT`, default `3000`)
- **Format**: semua respons `application/json; charset=utf-8`
- **CORS**: `Access-Control-Allow-Origin: *` di semua respons; preflight `OPTIONS` dijawab `204` dengan `Access-Control-Allow-Methods: GET, POST, OPTIONS` dan `Access-Control-Allow-Headers: Content-Type`
- **Autentikasi**: semua endpoint `/api/*` wajib header `Authorization: Bearer <API_KEY>` atau `X-API-Key: <API_KEY>`. `/health` tetap publik. Server menolak start jika `API_KEY` kosong. Tanpa/tidak cocok → `401`.

## Menjalankan

```powershell
Copy-Item .env.example .env
npm start          # menjalankan server HTTP
npm run scrape     # scrape sekali via CLI, tulis ke SQLite
```

| Env | Default | Keterangan |
| --- | --- | --- |
| `PORT` | `3000` | Port server HTTP |
| `API_KEY` | (wajib) | Kunci untuk `/api/*` |
| `DB_PATH` | `data/flights.db` | File SQLite; relatif terhadap root proyek. Satu VM bisa menjalankan beberapa instance dengan `PORT` dan `DB_PATH` berbeda |
| `SCRAPE_INTERVAL_MS` | `300000` (5 menit) | Interval scrape otomatis saat server berjalan; scrape pertama baru jalan setelah interval pertama |
| `GOOGLE_SHEETS_CSV_URL` | URL gviz spreadsheet di `.env.example` | URL CSV (gviz/export) atau URL edit Google Sheets (otomatis dikonversi ke CSV gviz) |

## Endpoints

### `GET /health`

Cek server hidup.

**Respons `200`**

```json
{ "ok": true }
```

### `GET /api/flights`

Mengembalikan data hasil scrape terakhir dari SQLite. Tidak ada parameter query; filter per tanggal dilakukan di sisi klien lewat key `flightsByDate`.

**Respons `200`**

```json
{
  "updatedAt": "2026-12-25T02:49:50.208Z",
  "source": "https://docs.google.com/spreadsheets/d/13E6xGnze5UXyjkfHFpuWPZJni0Q4-DeYlEE7Bzkazmg/gviz/tq?tqx=out:csv&gid=1809431020",
  "total": 15,
  "flightsByDate": {
    "2026-12-26": [
      {
        "date": "2026-12-26",
        "registration": "124",
        "pic": "19",
        "sicPob": "",
        "route": "ADI - 00 SOUTH - ADI",
        "remark": "Normal Flight",
        "submittedAt": "12/25/2026 7:41:56"
      }
    ]
  }
}
```

**Respons `401`** — API key tidak ada / tidak cocok:

```json
{ "error": "API key tidak valid. Kirim header Authorization: Bearer <API_KEY> atau X-API-Key." }
```

**Respons `404`** — database belum berisi data (belum pernah scrape):

```json
{ "error": "Belum ada data. Panggil POST /api/scrape terlebih dahulu." }
```

**Respons `500`** — error lain (mis. file JSON rusak):

```json
{ "error": "<pesan error>" }
```

### `POST /api/scrape`

Menjalankan scrape ulang dari spreadsheet, menimpa data di SQLite, lalu mengembalikan hasilnya. Tidak butuh body request.

Jika scrape sedang berjalan, request lain akan menunggu scrape yang sama (tidak ada scrape paralel) dan menerima hasil yang sama.

**Respons `200`** — objek yang sama dengan respons `GET /api/flights` (lihat skema di bawah).

**Respons `500`** — scrape gagal:

```json
{ "error": "Gagal mengambil spreadsheet (403 Forbidden). Pastikan sheet dapat diakses." }
```

Pesan error lain yang mungkin:

- `Kolom "Tanggal Penerbangan" tidak ditemukan di spreadsheet` — header spreadsheet tidak sesuai.
- Pesan error jaringan dari `fetch`.

### Endpoint tidak dikenal

**Respons `404`**

```json
{ "error": "Endpoint tidak ditemukan" }
```

## Skema Data

### `FlightResult`

| Field | Tipe | Keterangan |
| --- | --- | --- |
| `updatedAt` | string (ISO 8601) | Waktu scrape dijalankan |
| `source` | string | URL CSV yang benar-benar di-fetch |
| `total` | number | Jumlah seluruh penerbangan |
| `flightsByDate` | object `{ "YYYY-MM-DD": Flight[] }` | Penerbangan dikelompokkan per tanggal, key terurut naik |

### `Flight`

| Field | Tipe | Sumber kolom spreadsheet | Keterangan |
| --- | --- | --- | --- |
| `date` | string | `Tanggal Penerbangan` | `YYYY-MM-DD`. Format input yang dikenali: `dd-MMM-yy` (mis. `26-Dec-26`), `dd/MM/yyyy`, `dd-MM-yyyy`, `YYYY-MM-DD`; format lain dikembalikan apa adanya |
| `registration` | string | `Registrasi` | |
| `pic` | string | `PIC` | |
| `sicPob` | string | `SIC/POB` | |
| `route` | string | `Rute Penerbangan` | |
| `remark` | string | `Remark` | |
| `submittedAt` | string (opsional) | `Timestamp` | Dihilangkan jika sel kosong |

Semua nilai berupa string dan di-trim di tepi. Baris dilewati jika `date` kosong atau `registration` dan `route` keduanya kosong. Nama kolom dicocokkan case-insensitive; jika ada kolom duplikat, yang dipakai adalah yang pertama.

## Contoh

```powershell
# Cek server
Invoke-RestMethod http://localhost:3000/health

# Ambil data terakhir
Invoke-RestMethod http://localhost:3000/api/flights -Headers @{ Authorization = 'Bearer <API_KEY>' }

# Scrape ulang
Invoke-RestMethod -Method Post http://localhost:3000/api/scrape -Headers @{ Authorization = 'Bearer <API_KEY>' }
```

```bash
curl -H "Authorization: Bearer <API_KEY>" http://localhost:3000/api/flights
curl -X POST -H "Authorization: Bearer <API_KEY>" http://localhost:3000/api/scrape
```
