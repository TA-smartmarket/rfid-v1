// Rantai murni monitor.html: DemoFirmware -> LineSplitter -> parseLine -> sensor-state -> session.
// Waktu virtual: satu langkah simulator = 100 ms.

import test from 'node:test';
import assert from 'node:assert/strict';
import { DemoFirmware } from '../js/sources/demo.js';
import { LineSplitter, parseLine } from '../js/protocol.js';
import { createSensorState, applyLine } from '../js/monitor/sensor-state.js';
import {
  createSession, addSample, addMark, shouldAutoStop, stopSession, summarize, isActive,
} from '../js/monitor/session.js';

function mulberry32(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PRODUCT = { uid: 'AA000001', weight_g: 250 };

function rig({ driftGPerMin, seed = 3 }) {
  const splitter = new LineSplitter();
  let state = createSensorState();
  let session = null;
  // Konstruktor DemoFirmware sudah mencetak banner boot, jadi `fw` dideklarasikan lebih dulu.
  let fw = null;
  fw = new DemoFirmware({
    products: [PRODUCT], rng: mulberry32(seed), auto: false, startMs: 0, driftGPerMin,
    emit: (text) => {
      const now = fw?.now ?? 0;
      for (const line of splitter.push(text)) {
        const parsed = parseLine(line);
        const r = applyLine(state, parsed, now);
        state = r.state;
        if (!session || !isActive(session)) continue;
        for (const m of r.marks) addMark(session, m);
        if (parsed.kind !== 'sensor') continue;
        if (shouldAutoStop(session, now)) {
          stopSession(session, { t: now, reason: 'durasi' });
          continue;
        }
        addSample(session, { t: now, ...parsed.sensor });
      }
    },
  });
  return {
    fw,
    get state() { return state; },
    start(config) {
      session = createSession({ id: 'x', name: 'uji', factor: -483.69, durationMs: 5 * 60 * 1000, ...config, startedAt: fw.now });
      return session;
    },
    run(untilMs) {
      for (let t = fw.now + 100; t <= untilMs; t += 100) fw.advance(t);
    },
  };
}

// Jendela 10 dtk awal dan akhir: selisih pusat jendela 290 dtk, bukan 300 dtk,
// sehingga drift 6 g/menit terbaca 6 x 290 / 60 = 29 g.
const EXPECTED_DRIFT_G = 29;

test('drift kosong +30 g / 5 menit: raw menangkap drift, auto-zero menahan berat', () => {
  const r = rig({ driftGPerMin: 6 });
  r.run(3000);
  const s = r.start({ type: 'drift-kosong', refG: null });
  r.run(3000 + 5 * 60 * 1000 + 1000);
  assert.equal(s.stopReason, 'durasi');

  const sum = summarize(s);
  assert.ok(Math.abs(sum.raw.driftG - EXPECTED_DRIFT_G) <= 1, `raw.driftG ${sum.raw.driftG}`);
  assert.ok(Math.abs(sum.weight.driftG) <= 3, `weight.driftG ${sum.weight.driftG}`);
  assert.equal(sum.events.WEIGHT_CHANGED_UNPAIRED ?? 0, 0);
  assert.deepEqual(sum.warnings, []);
  assert.ok(sum.samples >= 299 && sum.samples <= 301, `sampel ${sum.samples}`);
});

test('drift berbeban +30 g / 5 menit: drift terlihat di berat, tanpa event palsu', () => {
  const r = rig({ driftGPerMin: 6 });
  r.run(3000);
  r.fw.scenarioAdd(PRODUCT);
  r.run(10000);
  assert.equal(r.state.lastEvent.event, 'ITEM_ADDED');
  const s = r.start({ type: 'drift-berbeban', refG: 250 });
  r.run(10000 + 5 * 60 * 1000 + 1000);

  const sum = summarize(s);
  assert.ok(Math.abs(sum.weight.driftG - EXPECTED_DRIFT_G) <= 1, `weight.driftG ${sum.weight.driftG}`);
  assert.ok(Math.abs(sum.raw.driftG - EXPECTED_DRIFT_G) <= 1, `raw.driftG ${sum.raw.driftG}`);
  assert.equal(sum.events.WEIGHT_CHANGED_UNPAIRED ?? 0, 0);
  assert.deepEqual(sum.warnings, []);
});

test('tanpa drift: kedua jenis sesi drift mendekati 0', () => {
  const r = rig({ driftGPerMin: 0 });
  r.run(3000);
  const s = r.start({ type: 'drift-kosong', refG: null });
  r.run(3000 + 5 * 60 * 1000 + 1000);
  const sum = summarize(s);
  assert.ok(Math.abs(sum.raw.driftG) <= 0.5, `raw.driftG ${sum.raw.driftG}`);
  assert.ok(Math.abs(sum.weight.driftG) <= 1, `weight.driftG ${sum.weight.driftG}`);
});
