# Air Flight Scraper

Tool Node.js untuk mengambil spreadsheet Google Sheets sebagai CSV, mengubahnya menjadi JSON per tanggal penerbangan, lalu menyimpannya di server.

## Jalankan

Gunakan Node.js 18 atau lebih baru:

```powershell
Copy-Item .env.example .env
npm run scrape
npm start
```

Hasil disimpan di database SQLite (`data/flights.db`, atur lewat `DB_PATH`) dan bisa diambil melalui `GET http://localhost:3000/api/flights` dengan header `Authorization: Bearer <API_KEY>`. Selama server berjalan, scraper otomatis mengambil ulang data setiap 5 menit (atur lewat `SCRAPE_INTERVAL_MS`).

Server tidak mau jalan jika `API_KEY` kosong. Satu VM bisa menjalankan beberapa instance scraper: beri `PORT` dan `DB_PATH` berbeda per instance (mis. `PORT=3001`, `DB_PATH=data/flights-2.db`).

Untuk mengambil ulang data tanpa restart server:

```powershell
Invoke-RestMethod -Method Post http://localhost:3000/api/scrape
```

Spreadsheet harus dapat diakses oleh server melalui URL CSV. Jika responsnya `401` atau `403`, ubah akses Google Sheets menjadi **Anyone with the link / Viewer**, atau sediakan URL export yang memiliki autentikasi. URL spreadsheet saat ini sudah diisi di `.env.example`.

Kolom yang dipetakan: `Tanggal Penerbangan`, `Registrasi`, `PIC`, `SIC/POB`, `Rute Penerbangan`, dan `Remark`.

Dokumentasi endpoint dan skema data: [API.md](./API.md).
