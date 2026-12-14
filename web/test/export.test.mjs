import test from 'node:test';
import assert from 'node:assert/strict';
import { csvCell, toCsv, eventsCsv } from '../js/export.js';

const BOM = '﻿';

test('csvCell: kutip, koma, baris baru, formula', () => {
  assert.equal(csvCell(null), '');
  assert.equal(csvCell(12.5), '12.5');
  assert.equal(csvCell(-250), '-250');
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  assert.equal(csvCell('+62'), "'+62");
});

test('toCsv memakai BOM dan CRLF', () => {
  const csv = toCsv([{ a: 1 }], [{ label: 'a', get: (r) => r.a }]);
  assert.equal(csv, `${BOM}a\r\n1\r\n`);
});

test('eventsCsv', () => {
  const csv = eventsCsv([{
    at: 0,
    payload: { device_id: 'T', seq: 1, uptime_ms: 5, event: 'ITEM_ADDED', uid: 'AA', weight_g: 10, delta_g: 10, stable: true },
  }], () => 'Teh, Botol');
  assert.ok(csv.startsWith(BOM));
  const lines = csv.slice(1).trimEnd().split('\r\n');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^waktu_lokal,device_id,seq/);
  assert.match(lines[1], /,T,1,5,ITEM_ADDED,AA,"Teh, Botol",10,10,true,,,$/);
});
