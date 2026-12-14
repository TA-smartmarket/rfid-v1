// Status wizard kalibrasi C di web, disusun dari event firmware (docs/firmware.md).
// Murni: tanpa DOM dan tanpa Date.now(); waktu dikirim pemanggil.

// Firmware membatalkan langkah yang diam 60 detik; web memberi kelonggaran 5 detik.
export const CAL_WEB_TIMEOUT_MS = 65000;
// Lama pesan hasil (selesai/batal) tetap tampil setelah wizard berakhir.
export const CAL_RESULT_SHOW_MS = 6000;

const STEP_BY_EVENT = { CAL_STARTED: 1, CAL_ZERO_OK: 2, CAL_LOAD_OK: 3 };

const STEPS = {
  1: { title: 'LANGKAH 1/3', instruction: 'Kosongkan platform, lepas tangan, tunggu bunyi tik.' },
  2: { title: 'LANGKAH 2/3', instruction: 'Taruh beban acuan, lepas tangan, tunggu 2 tik.' },
  3: { title: 'LANGKAH 3/3', instruction: 'Ketik massa beban acuan dalam gram, lalu Kirim.' },
};

const RESULTS = {
  ok: 'Kalibrasi selesai. Angkat beban acuan; TARE tidak perlu diulang.',
  aborted: 'Kalibrasi dibatalkan. Faktor lama tetap dipakai.',
  reboot: 'ESP32 restart. Wizard kalibrasi berhenti.',
};

export function createCalWizard() {
  return { step: 0, lastAt: null, result: null, resultAt: null };
}

// parsed: hasil parseLine(). Mengembalikan state baru; state lama tidak diubah.
export function applyCalLine(state, parsed, atMs) {
  if (parsed?.kind === 'boot') {
    return state.step > 0
      ? { step: 0, lastAt: null, result: 'reboot', resultAt: atMs }
      : state;
  }
  if (parsed?.kind !== 'payload') return state;
  const event = parsed.payload.event;
  if (STEP_BY_EVENT[event]) {
    return { step: STEP_BY_EVENT[event], lastAt: atMs, result: null, resultAt: null };
  }
  if (event === 'CALIBRATION_OK') return { step: 0, lastAt: null, result: 'ok', resultAt: atMs };
  if (event === 'CAL_ABORTED') return { step: 0, lastAt: null, result: 'aborted', resultAt: atMs };
  return state;
}

// Tampilan panel: aktif selama langkah berjalan, lalu pesan hasil tampil sebentar.
export function calWizardView(state, nowMs) {
  const idle = { visible: false, active: false, step: 0, title: 'KALIBRASI', instruction: null,
    massEnabled: false, message: null, result: null };
  if (state.step > 0) {
    const overdueMs = nowMs - state.lastAt - CAL_WEB_TIMEOUT_MS;
    if (overdueMs <= 0) {
      const s = STEPS[state.step];
      return { ...idle, visible: true, active: true, step: state.step, title: s.title,
        instruction: s.instruction, massEnabled: state.step === 3 };
    }
    return { ...idle, visible: overdueMs < CAL_RESULT_SHOW_MS, result: 'timeout',
      message: 'Tidak ada kabar dari ESP32 lebih dari 65 detik; wizard dianggap berhenti.' };
  }
  if (!state.result || nowMs - state.resultAt >= CAL_RESULT_SHOW_MS) return idle;
  return { ...idle, visible: true, result: state.result, message: RESULTS[state.result],
    title: state.result === 'ok' ? 'SELESAI' : 'KALIBRASI' };
}
