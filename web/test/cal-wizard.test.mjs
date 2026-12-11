import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createCalWizard, applyCalLine, calWizardView, CAL_WEB_TIMEOUT_MS, CAL_RESULT_SHOW_MS,
} from '../js/cal-wizard.js';

const ev = (event) => ({ kind: 'payload', payload: { event } });

test('cal-wizard: langkah 1-3 dari event firmware, isian massa hanya di langkah 3', () => {
  let s = createCalWizard();
  assert.equal(calWizardView(s, 0).visible, false);
  s = applyCalLine(s, ev('CAL_STARTED'), 1000);
  let v = calWizardView(s, 1000);
  assert.deepEqual([v.active, v.step, v.title, v.massEnabled], [true, 1, 'LANGKAH 1/3', false]);
  s = applyCalLine(s, ev('CAL_ZERO_OK'), 3000);
  assert.equal(calWizardView(s, 3000).step, 2);
  s = applyCalLine(s, ev('CAL_LOAD_OK'), 6000);
  v = calWizardView(s, 6000);
  assert.deepEqual([v.step, v.massEnabled], [3, true]);
  assert.match(v.instruction, /gram/);
});

test('cal-wizard: CALIBRATION_OK dan CAL_ABORTED mengakhiri wizard dengan pesan sementara', () => {
  let s = applyCalLine(createCalWizard(), ev('CAL_STARTED'), 0);
  s = applyCalLine(s, ev('CALIBRATION_OK'), 5000);
  let v = calWizardView(s, 5000);
  assert.deepEqual([v.active, v.visible, v.result, v.title], [false, true, 'ok', 'SELESAI']);
  assert.equal(calWizardView(s, 5000 + CAL_RESULT_SHOW_MS).visible, false);
  s = applyCalLine(s, ev('CAL_STARTED'), 9000);
  s = applyCalLine(s, ev('CAL_ABORTED'), 9500);
  v = calWizardView(s, 9600);
  assert.deepEqual([v.active, v.result], [false, 'aborted']);
  assert.match(v.message, /dibatalkan/);
});

test('cal-wizard: event lain dan log tidak mengubah status', () => {
  const s = applyCalLine(createCalWizard(), ev('CAL_ZERO_OK'), 100);
  assert.equal(applyCalLine(s, ev('TELEMETRY'), 200), s);
  assert.equal(applyCalLine(s, { kind: 'log', line: '[CAL] x' }, 200), s);
  assert.equal(applyCalLine(s, { kind: 'sensor', sensor: {} }, 200), s);
});

test('cal-wizard: banner boot menghentikan wizard; tanpa wizard boot diabaikan', () => {
  const idle = createCalWizard();
  assert.equal(applyCalLine(idle, { kind: 'boot' }, 50), idle);
  const s = applyCalLine(applyCalLine(idle, ev('CAL_STARTED'), 0), { kind: 'boot' }, 2000);
  const v = calWizardView(s, 2100);
  assert.deepEqual([v.active, v.result], [false, 'reboot']);
});

test('cal-wizard: pengaman 65 detik tanpa event, pesan hilang setelah beberapa detik', () => {
  const s = applyCalLine(createCalWizard(), ev('CAL_LOAD_OK'), 1000);
  assert.equal(calWizardView(s, 1000 + CAL_WEB_TIMEOUT_MS).active, true);
  const v = calWizardView(s, 1001 + CAL_WEB_TIMEOUT_MS);
  assert.deepEqual([v.active, v.massEnabled, v.visible, v.result], [false, false, true, 'timeout']);
  assert.equal(calWizardView(s, 1001 + CAL_WEB_TIMEOUT_MS + CAL_RESULT_SHOW_MS).visible, false);
});

test('cal-wizard: applyCalLine tidak mengubah state lama', () => {
  const s = createCalWizard();
  applyCalLine(s, ev('CAL_STARTED'), 0);
  assert.deepEqual(s, createCalWizard());
});
