import test from 'node:test';
import assert from 'node:assert/strict';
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
