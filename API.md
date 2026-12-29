# API Documentation — Air Flight Scraper

HTTP API untuk mengambil data penerbangan hasil scrape spreadsheet Google Sheets.

- **Base URL**: `http://localhost:3000` (port mengikuti env `PORT`, default `3000`)
- **Format**: semua respons `application/json; charset=utf-8`
- **CORS**: `Access-Control-Allow-Origin: *` di semua respons; preflight `OPTIONS` dijawab `204` dengan `Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS` dan `Access-Control-Allow-Headers: Content-Type, Authorization, X-API-Key`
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

Mengembalikan semua penerbangan dari SQLite (hasil scrape dan input manual). Tidak ada parameter query; filter per tanggal dilakukan di sisi klien lewat key `flightsByDate`. Setiap item punya `id` dan `origin` (`"scrape"` atau `"manual"`).

**Respons `200`**

```json
{
  "updatedAt": "2026-12-25T02:49:50.208Z",
  "source": "https://docs.google.com/spreadsheets/d/13E6xGnze5UXyjkfHFpuWPZJni0Q4-DeYlEE7Bzkazmg/gviz/tq?tqx=out:csv&gid=1809431020",
  "total": 15,
  "flightsByDate": {
    "2026-12-26": [
      {
        "id": 1,
        "date": "2026-12-26",
        "registration": "124",
        "pic": "19",
        "sicPob": "",
        "route": "ADI - 00 SOUTH - ADI",
        "remark": "Normal Flight",
        "submittedAt": "12/25/2026 7:41:56",
        "origin": "scrape"
      }
    ]
  }
}
```

**Respons `401`** — API key tidak ada / tidak cocok:

```json
{ "error": "API key tidak valid. Kirim header Authorization: Bearer <API_KEY> atau X-API-Key." }
```

**Respons `404`** — database belum berisi data:

```json
{ "error": "Belum ada data. Panggil POST /api/scrape terlebih dahulu." }
```

**Respons `500`** — error lain:

```json
{ "error": "<pesan error>" }
```

### `POST /api/flights`

Menambah penerbangan manual. `submittedAt` opsional.

```json
{
  "date": "2026-12-28",
  "registration": "252",
  "pic": "18",
  "sicPob": "POB",
  "route": "ADI - DEPOK - ADI",
  "remark": "Normal Flight"
}
```

**Respons `201`** — objek `Flight` yang baru dibuat (dengan `id` dan `origin: "manual"`).

**Respons `400`** — validasi gagal:

- `Tanggal wajib diisi dengan format YYYY-MM-DD` (tanggal harus valid, mis. `2026-02-30` ditolak)
- `Field <nama> harus berupa string`
- `Isi minimal registrasi atau rute`
- `Body bukan JSON yang valid` / `Body terlalu besar` / `Body harus berupa objek JSON`

### `PUT /api/flights/:id`

Mengganti data penerbangan. Body sama dengan `POST /api/flights`. Baris yang pernah diedit ditandai `origin: "manual"` sehingga tidak ikut terhapus saat scrape berikutnya.

**Respons `200`** — objek `Flight` setelah diubah.

**Respons `400`** — ID bukan angka atau validasi gagal. **Respons `404`** — ID tidak ditemukan:

```json
{ "error": "Penerbangan tidak ditemukan" }
```

### `DELETE /api/flights/:id`

Menghapus penerbangan.

**Respons `200`**

```json
{ "ok": true }
```

**Respons `400`** — ID bukan angka. **Respons `404`** — ID tidak ditemukan.

### `POST /api/scrape`

Menjalankan scrape ulang dari spreadsheet, menimpa baris ber-origin `scrape` di SQLite (baris `manual` dipertahankan), lalu mengembalikan hasilnya. Tidak butuh body request.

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
| `id` | number | | ID baris di SQLite |
| `date` | string | `Tanggal Penerbangan` | `YYYY-MM-DD`. Format input yang dikenali: `dd-MMM-yy` (mis. `26-Dec-26`), `dd/MM/yyyy`, `dd-MM-yyyy`, `YYYY-MM-DD`; format lain dikembalikan apa adanya |
| `registration` | string | `Registrasi` | |
| `pic` | string | `PIC` | |
| `sicPob` | string | `SIC/POB` | |
| `route` | string | `Rute Penerbangan` | |
| `remark` | string | `Remark` | |
| `submittedAt` | string (opsional) | `Timestamp` | Dihilangkan jika sel kosong |
| `origin` | string | | `"scrape"` atau `"manual"`. Baris `manual` tidak dihapus oleh scrape |

Semua nilai berupa string dan di-trim di tepi. Baris dilewati jika `date` kosong atau `registration` dan `route` keduanya kosong. Nama kolom dicocokkan case-insensitive; jika ada kolom duplikat, yang dipakai adalah yang pertama.

## Contoh

```powershell
# Cek server
Invoke-RestMethod http://localhost:3000/health

# Ambil data terakhir
Invoke-RestMethod http://localhost:3000/api/flights -Headers @{ Authorization = 'Bearer <API_KEY>' }

# Scrape ulang
Invoke-RestMethod -Method Post http://localhost:3000/api/scrape -Headers @{ Authorization = 'Bearer <API_KEY>' }

# Tambah penerbangan manual
$body = @{ date = '2026-12-28'; registration = '252'; pic = '18'; sicPob = 'POB'; route = 'ADI - DEPOK - ADI'; remark = 'Normal Flight' } | ConvertTo-Json
Invoke-RestMethod -Method Post http://localhost:3000/api/flights -Headers @{ Authorization = 'Bearer <API_KEY>' } -ContentType 'application/json' -Body $body

# Ubah dan hapus
Invoke-RestMethod -Method Put http://localhost:3000/api/flights/1 -Headers @{ Authorization = 'Bearer <API_KEY>' } -ContentType 'application/json' -Body $body
Invoke-RestMethod -Method Delete http://localhost:3000/api/flights/1 -Headers @{ Authorization = 'Bearer <API_KEY>' }
```

```bash
curl -H "Authorization: Bearer <API_KEY>" http://localhost:3000/api/flights
curl -X POST -H "Authorization: Bearer <API_KEY>" http://localhost:3000/api/scrape
curl -X POST -H "Authorization: Bearer <API_KEY>" -H "Content-Type: application/json" -d '{"date":"2026-12-28","registration":"252","route":"ADI - DEPOK - ADI"}' http://localhost:3000/api/flights
curl -X PUT -H "Authorization: Bearer <API_KEY>" -H "Content-Type: application/json" -d '{"date":"2026-12-28","registration":"252","route":"ADI - DEPOK - ADI"}' http://localhost:3000/api/flights/1
curl -X DELETE -H "Authorization: Bearer <API_KEY>" http://localhost:3000/api/flights/1
```
