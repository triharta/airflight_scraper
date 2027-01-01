import test from 'node:test';
import assert from 'node:assert/strict';
import { getRetentionCutoffDate, normalizeFlightHour, normalizeServiceLog } from '../src/db.js';
import { groupByDate, parseCsv, parseDate, parseFlights, toCsvUrl } from '../src/scraper.js';

test('parseDate mengubah format dd-MMM-yy menjadi ISO', () => {
  assert.equal(parseDate('26-Dec-26'), '2026-12-26');
  assert.equal(parseDate('01-Jan-27'), '2027-01-01');
  assert.equal(parseDate(''), '');
});

test('toCsvUrl mengubah URL edit Google Sheets menjadi CSV gviz', () => {
  assert.equal(
    toCsvUrl('https://docs.google.com/spreadsheets/d/ABC/edit?gid=123#gid=123'),
    'https://docs.google.com/spreadsheets/d/ABC/gviz/tq?tqx=out:csv&gid=123'
  );
  assert.equal(toCsvUrl('https://example.com/data.csv'), 'https://example.com/data.csv');
});

test('parseFlights mengabaikan kolom tanggal duplikat dan baris kosong', () => {
  const csv = [
    '"Timestamp","Tanggal Penerbangan","Registrasi","PIC","SIC/POB","Rute Penerbangan","Remark","","Tanggal Penerbangan"',
    '"12/25/2026 7:41:56","26-Dec-26","124","19","","ADI - 00 SOUTH - ADI","Normal Flight","","27-Dec-26"',
    '"","","","","","","","","26-Dec-26"',
    '"12/23/2026 19:50:49","27-Dec-26","130","58","78","ADI - BARON - DEPOK - ADI","Normal Flight","","26-Dec-26"'
  ].join('\n');

  const flights = parseFlights(csv);
  assert.equal(flights.length, 2);
  assert.deepEqual(flights[0], {
    date: '2026-12-26',
    registration: '124',
    pic: '19',
    sicPob: '',
    route: 'ADI - 00 SOUTH - ADI',
    remark: 'Normal Flight',
    submittedAt: '12/25/2026 7:41:56'
  });

  const grouped = groupByDate(flights);
  assert.deepEqual(Object.keys(grouped), ['2026-12-26', '2026-12-27']);
  assert.equal(grouped['2026-12-27'][0].registration, '130');
});

test('parseFlights menolak header yang berisi error spreadsheet', () => {
  const csv = [
    '"#VALUE!","","","","","","","","","Tanggal Penerbangan","","","","","","","","","","","","","","","","",""',
    '""," ","","","","","","","","","","","","","","","","","","","","","","","","",""'
  ].join('\n');
  assert.throws(() => parseFlights(csv), /Spreadsheet mengembalikan error #VALUE!/);
});

test('parseCsv menangani koma dan kutip di dalam sel', () => {
  const rows = parseCsv('a,b\n"1,5","say ""hi"""');
  assert.deepEqual(rows, [['a', 'b'], ['1,5', 'say "hi"']]);
});

test('getRetentionCutoffDate menghitung batas 30 hari dengan benar', () => {
  const now = new Date('2027-01-31T12:00:00Z');
  assert.equal(getRetentionCutoffDate(30, now), '2027-01-01');
});

test('normalizeFlightHour memvalidasi input jam terbang', () => {
  const ok = normalizeFlightHour({
    date: '2027-01-01',
    registration: 'PK-124',
    pic: 'Capt. Budi',
    durationHours: 1.5
  });
  assert.equal(ok.error, undefined);
  assert.equal(ok.entry.durationHours, 1.5);

  const bad = normalizeFlightHour({ date: '2027-01-01', registration: 'PK-124', pic: 'Budi', durationHours: 0 });
  assert.ok(bad.error);
});

test('normalizeServiceLog memvalidasi input service pesawat', () => {
  const ok = normalizeServiceLog({
    date: '2027-01-01',
    registration: 'PK-124',
    serviceType: '50H Inspection',
    aircraftHours: 120.5,
    nextDueHours: 170.5,
    status: 'selesai'
  });
  assert.equal(ok.error, undefined);
  assert.equal(ok.entry.nextDueHours, 170.5);

  const bad = normalizeServiceLog({ date: '2027-01-01', registration: 'PK-124', serviceType: '50H', status: 'invalid' });
  assert.ok(bad.error);
});
