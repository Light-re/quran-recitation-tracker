/* Runs the Quran speech model off the main thread.
 * Model: Tarteel's whisper-base-ar-quran (ONNX export "Basira"), Apache-2.0.
 * Files download once from Hugging Face and stay in the browser cache. */
import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js';

env.allowLocalModels = false;
// several CPU threads when the page is cross-origin isolated (see sw.js)
const threads = self.crossOriginIsolated ? Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 2) / 2))) : 1;
if (env.backends && env.backends.onnx && env.backends.onnx.wasm) env.backends.onnx.wasm.numThreads = threads;
let asr = null;

async function load(m) {
  const progress_callback = p => self.postMessage({ type: 'progress', p });
  try {
    asr = await pipeline('automatic-speech-recognition', m.model, { device: m.device, dtype: m.dtype, progress_callback });
    return { device: m.device, dtype: m.dtype };
  } catch (e) {
    if (m.device === 'wasm') throw e;
    // some graphics drivers fail WebGPU: fall back to the CPU build
    asr = await pipeline('automatic-speech-recognition', m.model, { device: 'wasm', dtype: 'q8', progress_callback });
    return { device: 'wasm', dtype: 'q8' };
  }
}

self.onmessage = async e => {
  const m = e.data;
  if (m.type === 'load') {
    try { const info = await load(m); self.postMessage({ type: 'ready', threads, ...info }); }
    catch (err) { self.postMessage({ type: 'error', message: String((err && err.message) || err) }); }
  } else if (m.type === 'asr') {
    const t0 = performance.now();
    try {
      const out = await asr(m.audio, { ...(m.gen || {}) });
      self.postMessage({ type: 'result', id: m.id, text: (out && out.text) || '', ms: performance.now() - t0 });
    } catch (err) {
      self.postMessage({ type: 'result', id: m.id, text: '', error: String((err && err.message) || err) });
    }
  }
};
