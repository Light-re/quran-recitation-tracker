/* Listening engines, microphone, recorder.
 *  - SpeechEngine: Chrome's built-in recognition (ar-SA), instant, needs internet.
 *  - ModelEngine: Tarteel's Quran-trained Whisper running in this browser
 *    (transformers.js in a worker). Audio is cut into phrases at the reciter's
 *    pauses; each phrase is decoded while it grows (interim) and once more when
 *    it ends (final), so the tracker gets the same interim/final stream. */

let stream = null;
export async function mic() {
  if (stream && stream.active) return stream;
  stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
  return stream;
}
/* the Claude desktop app's built-in browser never grants the microphone */
export const inClaudeApp = /\bClaude\//.test(navigator.userAgent);
export function micError(e) {
  if (inClaudeApp) return 'The Claude app\'s browser cannot use the microphone. Open this page in Chrome or Edge to recite.';
  const n = e && e.name;
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'No microphone found. Plug one in or check your sound settings, then press Start again.';
  if (n === 'NotReadableError') return 'Another app is using the microphone. Close it, then press Start again.';
  return 'The microphone is blocked. Allow it in the address bar (the mic icon), then press Start again.';
}
export function releaseMic() { if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; } }

/* session clock = recorded-audio time; pauses while the reciter plays */
export class Clock {
  constructor() { this.t0 = performance.now(); this.paused = 0; this.pAt = null; }
  pause() { if (this.pAt == null) this.pAt = performance.now(); }
  resume() { if (this.pAt != null) { this.paused += performance.now() - this.pAt; this.pAt = null; } }
  now() { return (this.pAt ?? performance.now()) - this.t0 - this.paused; }
}

export class Recorder {
  start(s) {
    this.chunks = [];
    const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
    const mime = window.MediaRecorder ? types.find(t => MediaRecorder.isTypeSupported(t)) || '' : '';
    if (!window.MediaRecorder) return false;
    this.mr = new MediaRecorder(s, mime ? { mimeType: mime, audioBitsPerSecond: 48000 } : undefined);
    this.mime = this.mr.mimeType || mime || 'audio/webm';
    this.mr.ondataavailable = e => { if (e.data && e.data.size) this.chunks.push(e.data); };
    this.mr.start(1000);
    return true;
  }
  pause() { if (this.mr && this.mr.state === 'recording') this.mr.pause(); }
  resume() { if (this.mr && this.mr.state === 'paused') this.mr.resume(); }
  stop() { return new Promise(res => { if (!this.mr || this.mr.state === 'inactive') return res(null); this.mr.onstop = () => res(new Blob(this.chunks, { type: this.mime })); this.mr.stop(); }); }
}

export function levelMeter(s) {
  try {
    const ac = new AudioContext(), src = ac.createMediaStreamSource(s), an = ac.createAnalyser();
    an.fftSize = 1024; src.connect(an);
    const buf = new Float32Array(an.fftSize);
    return { level() { an.getFloatTimeDomainData(buf); let q = 0; for (const x of buf) q += x * x; return Math.min(1, Math.sqrt(q / buf.length) * 7); }, close() { ac.close().catch(() => {}); } };
  } catch (e) { return { level: () => 0, close() {} }; }
}

/* ---------- Chrome speech recognition ---------- */
export class SpeechEngine {
  static available() { return !!(window.SpeechRecognition || window.webkitSpeechRecognition); }
  constructor(h) { this.h = h; this.on = false; this.paused = false; }
  async start() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) throw new Error('This browser has no built-in speech recognition. Use Chrome or Edge, or switch to the Quran model.');
    const r = this.r = new SR();
    r.lang = 'ar-SA'; r.continuous = true; r.interimResults = true; r.maxAlternatives = 3;
    this.on = true; this.paused = false;
    r.onresult = e => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) { const alts = []; for (let k = 0; k < res.length; k++) alts.push(res[k].transcript); this.h.final(alts); }
        else interim += res[0].transcript + ' ';
      }
      this.h.interim(interim.trim());
    };
    r.onerror = e => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { this.on = false; this.h.error('The microphone is blocked. Allow it for this site in the address bar, then try again.'); }
      else if (e.error === 'network') this.h.error('Chrome recognition needs an internet connection. Switch to the Quran model to recite offline.');
      else if (e.error === 'audio-capture') this.h.error('No microphone found.');
    };
    r.onend = () => { if (this.on && !this.paused) setTimeout(() => { if (this.on && !this.paused) try { r.start(); } catch (x) {} }, 150); };
    r.start();
    this.h.state('listening');
  }
  pause() { this.paused = true; try { this.r.stop(); } catch (e) {} }
  resume() { if (!this.on) return; this.paused = false; try { this.r.start(); } catch (e) {} }
  async stop() { this.on = false; try { this.r.stop(); } catch (e) {} await new Promise(r => setTimeout(r, 350)); this.h.state('idle'); }
}

/* ---------- Quran model (Whisper fine-tuned on recitation) ---------- */
/* gpu: dtype that gives correct output on WebGPU (fp16 fails on Intel Iris Xe,
 * 8-bit gives garbage there; 4-bit was checked word for word). */
export const MODELS = {
  base: { id: 'iqbalaesthetic/Basira', name: 'Quran model (Tarteel whisper-base)', gen: {}, gpu: 'q4', mb: { gpu: 160, cpu: 102 } },
  tiny: { id: 'omartariq612/whisper-tiny-ar-quran-onnx', name: 'Quran model lite (Tarteel whisper-tiny)', gen: { language: 'arabic', task: 'transcribe' }, gpu: 'q4', mb: { gpu: 96, cpu: 120 } },
};
let devPref = 'auto';
export function setDevicePref(p) { devPref = p || 'auto'; }
/* rolling decode speed, shown in the live view */
export const speed = { ms: 0, n: 0 };
let worker = null, loadP = null, loadKey = '', reqId = 0;
const pending = new Map();
export let modelInfo = null;
export async function hasGPU() { if (!navigator.gpu) return false; try { return !!(await navigator.gpu.requestAdapter()); } catch (e) { return false; } }
export async function pickDevice(kind = 'base') {
  const m = MODELS[kind] || MODELS.base;
  if (devPref !== 'cpu' && await hasGPU()) return { device: 'webgpu', dtype: m.gpu };
  return { device: 'wasm', dtype: 'q8' };
}
export function modelLoaded(kind) { return !!(modelInfo && modelInfo.kind === kind && modelInfo.pref === devPref); }
export async function loadModel(kind = 'base', onProgress) {
  const m = MODELS[kind] || MODELS.base, dv = await pickDevice(kind), key = m.id + dv.device + dv.dtype;
  if (loadP && loadKey === key) return loadP;
  if (worker) worker.terminate();
  modelInfo = null; loadKey = key; speed.ms = 0; speed.n = 0;
  worker = new Worker(new URL('./asr-worker.js', import.meta.url), { type: 'module' });
  const files = {};
  loadP = new Promise((res, rej) => {
    worker.onmessage = e => {
      const d = e.data;
      if (d.type === 'progress') {
        const p = d.p || {};
        if (p.file && p.total) files[p.file] = [p.loaded || 0, p.total];
        let a = 0, b = 0; for (const k in files) { a += files[k][0]; b += files[k][1]; }
        onProgress && onProgress({ loaded: a, total: b, status: p.status, file: p.file });
      } else if (d.type === 'ready') { modelInfo = { kind, pref: devPref, device: d.device || dv.device, dtype: d.dtype || dv.dtype, threads: d.threads }; worker.onmessage = onResult; res(modelInfo); }
      else if (d.type === 'error') { loadP = null; loadKey = ''; rej(new Error(d.message)); }
    };
    worker.onerror = e => { loadP = null; loadKey = ''; rej(new Error(e.message || 'The model worker failed to start')); };
    worker.postMessage({ type: 'load', model: m.id, device: dv.device, dtype: dv.dtype });
  });
  return loadP;
}
function onResult(e) { const d = e.data; if (d.type !== 'result') return;  const p = pending.get(d.id); if (p) { pending.delete(d.id); p(d); } }
function transcribe(audio, gen, final = true) { return new Promise(res => { const id = ++reqId; pending.set(id, d => { if (final && d.ms && !d.error) { speed.n++; speed.ms = speed.n === 1 ? d.ms : speed.ms * 0.7 + d.ms * 0.3; } res(d); }); worker.postMessage({ type: 'asr', id, audio, gen }, [audio.buffer]); }); }

const WORKLET = `class Cap extends AudioWorkletProcessor{constructor(){super();this.b=new Float32Array(2048);this.n=0}process(i){const c=i[0]&&i[0][0];if(c){for(let k=0;k<c.length;k++){this.b[this.n++]=c[k];if(this.n===2048){this.port.postMessage(this.b.slice(0));this.n=0}}}return true}}registerProcessor('cap',Cap)`;

/* Collapse whisper repetition loops ("a b c a b c a b c") to one copy. */
export function unloop(text) {
  let w = text.split(/\s+/).filter(Boolean);
  for (let n = 1; n <= 8; n++) {
    const out = [];
    for (let i = 0; i < w.length;) {
      let reps = 1;
      while (i + (reps + 1) * n <= w.length && w.slice(i, i + n).join(' ') === w.slice(i + reps * n, i + (reps + 1) * n).join(' ')) reps++;
      if (reps >= 3) { out.push(...w.slice(i, i + n)); i += reps * n; } else { out.push(w[i]); i++; }
    }
    w = out;
  }
  return w.join(' ');
}

/* The Quran model as a listening engine. Energy VAD cuts the microphone into
 * phrases at pauses; each phrase is transcribed once it ends. Long stretches
 * without a pause are cut at the quietest moment of their last 3 s; the next
 * phrase starts 2 s before the cut and the cut phrase drops its last word, so
 * a word chopped in half is heard whole in the next phrase (the tracker
 * ignores the repeated words). Interim guesses only run when the device is
 * fast enough that they do not delay the real result. */
export class ModelEngine {
  constructor(h, { kind = 'base', clock, silenceMs = 550, maxSeg = 8000 } = {}) { this.h = h; this.kind = kind; this.clock = clock; this.silenceMs = silenceMs; this.maxSeg = maxSeg; }
  async start(s) {
    await loadModel(this.kind, this.h.progress);
    this.gen = (MODELS[this.kind] || MODELS.base).gen;
    const ac = this.ac = new AudioContext();
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
    await ac.audioWorklet.addModule(url);
    const src = ac.createMediaStreamSource(s), node = new AudioWorkletNode(ac, 'cap'), mute = ac.createGain();
    mute.gain.value = 0; src.connect(node); node.connect(mute); mute.connect(ac.destination);
    this.reset(ac.sampleRate / 16000);
    node.port.onmessage = e => { if (this.on && !this.paused) this.feed(e.data); };
    if (ac.state === 'suspended') await ac.resume();
    this.h.state('listening');
  }
  reset(ratio) {
    this.ratio = ratio; this.carry = new Float32Array(0);
    this.frame = []; this.noise = 0.004; this.speechRun = 0; this.silence = 0; this.seg = null; this.pre = [];
    this.queue = []; this.busy = false; this.lastInterim = 0; this.paused = false; this.on = true; this.bad = 0;
  }
  /* downsample to 16 kHz by averaging, then 20 ms frames into the VAD */
  feed(x) {
    const r = this.ratio, buf = new Float32Array(this.carry.length + x.length);
    buf.set(this.carry); buf.set(x, this.carry.length);
    const n = Math.floor(buf.length / r), out = new Float32Array(n);
    for (let i = 0; i < n; i++) { const a = Math.floor(i * r), b = Math.min(buf.length, Math.floor((i + 1) * r)); let s = 0; for (let k = a; k < b; k++) s += buf[k]; out[i] = s / Math.max(1, b - a); }
    this.carry = buf.slice(Math.floor(n * r));
    for (const v of out) { this.frame.push(v); if (this.frame.length === 320) { this.vad(Float32Array.from(this.frame)); this.frame = []; } }
  }
  vad(f) {
    let q = 0; for (const v of f) q += v * v; const rms = Math.sqrt(q / f.length);
    const thr = Math.max(0.008, this.noise * 3);
    const speech = rms > thr;
    if (!this.seg) {
      this.noise = speech ? this.noise : Math.max(0.002, this.noise * 0.97 + rms * 0.03);
      this.pre.push([f, rms]); if (this.pre.length > 12) this.pre.shift();
      this.speechRun = speech ? this.speechRun + 1 : 0;
      if (this.speechRun >= 3) { this.seg = { frames: this.pre.map(x => x[0]), rms: this.pre.map(x => x[1]), from: this.clock.now() - this.pre.length * 20 }; this.pre = []; this.silence = 0; this.lastInterim = 0; }
      return;
    }
    this.seg.frames.push(f); this.seg.rms.push(rms);
    this.silence = speech ? 0 : this.silence + 20;
    const len = this.seg.frames.length * 20;
    if (this.silence >= this.silenceMs) return this.endSeg();
    if (len >= this.maxSeg) return this.split();
    if (this.fast() && len - this.lastInterim >= 1100 && len >= 900 && !this.busy && !this.queue.length) { this.lastInterim = len; this.decode(this.seg, false); }
  }
  fast() { return speed.n ? speed.ms < 1500 : !!(modelInfo && modelInfo.device === 'webgpu'); }
  split() {
    const seg = this.seg, n = seg.rms.length, lo = Math.max(150, n - 150), hi = n - 10;
    let best = hi, bestE = Infinity;
    for (let i = lo; i < hi; i++) { const e = seg.rms[i - 2] + seg.rms[i - 1] + seg.rms[i] + seg.rms[i + 1] + seg.rms[i + 2]; if (e < bestE) { bestE = e; best = i; } }
    // a cut that lands in real silence needs no overlap
    const quiet = bestE / 5 < Math.max(0.008, this.noise * 3), ov = quiet ? best : Math.max(0, best - 100);
    const rest = { frames: seg.frames.slice(ov), rms: seg.rms.slice(ov), from: seg.from + ov * 20 };
    seg.frames = seg.frames.slice(0, best); seg.rms = seg.rms.slice(0, best); seg.to = seg.from + best * 20; seg.forced = !quiet;
    if (this.voiced(seg)) this.queue.push(seg);
    this.seg = rest; this.lastInterim = 0; this.pump();
  }
  /* phrases with under 0.3 s of actual voice are breath or noise: whisper
   * invents words for them, so they are dropped */
  voiced(seg) { const thr = Math.max(0.008, this.noise * 3); let k = 0; for (const r of seg.rms) if (r > thr) k++; return k >= 15; }
  endSeg() { const seg = this.seg; this.seg = null; this.speechRun = 0; if (seg && this.voiced(seg)) { seg.to = this.clock.now(); this.queue.push(seg); this.pump(); } }
  async pump() {
    if (this.busy || !this.queue.length) return;
    const seg = this.queue.shift();
    await this.decode(seg, true);
    this.pump();
  }
  async decode(seg, final) {
    this.busy = true;
    const n = seg.frames.length * 320, a = new Float32Array(n);
    seg.frames.forEach((f, i) => a.set(f, i * 320));
    let peak = 0; for (const v of a) peak = Math.max(peak, Math.abs(v));
    if (peak > 0 && peak < 0.5) { const g = 0.5 / peak; for (let i = 0; i < n; i++) a[i] *= g; }
    // a cap on output length stops runaway repetition on cut-off audio
    const sec = n / 16000, d = await transcribe(a, { ...this.gen, max_new_tokens: Math.min(200, Math.round(sec * 13) + 12) }, final);
    this.busy = false;
    let text = unloop((d.text || '').replace(/[^؀-ۿ\s]/g, ' ').trim());
    if (final && seg.forced) { const w = text.split(' '); if (w.length > 1) text = w.slice(0, -1).join(' '); }
    /* a graphics driver that computes garbage gives non-Arabic text */
    if (final && seg.frames.length > 60) { this.bad = d.text && !text ? (this.bad || 0) + 1 : 0; if (this.bad === 3) this.h.error('The Quran model is giving garbled output on this graphics chip. In More, set "Run it on" to Processor.'); }
    if (final) { if (text) this.h.final([text], { from: seg.from, to: seg.to ?? this.clock.now() }); if (!this.seg) this.h.interim(''); }
    else if (this.seg === seg && text) this.h.interim(text);
    if (!final && this.queue.length) this.pump();
  }
  pause() { this.paused = true; this.seg = null; this.pre = []; }
  resume() { this.paused = false; }
  async stop() {
    if (this.seg) this.endSeg();
    const t0 = performance.now();
    while ((this.busy || this.queue.length) && performance.now() - t0 < 20000) await new Promise(r => setTimeout(r, 120));
    this.on = false;
    try { await this.ac.close(); } catch (e) {}
    this.h.state('idle');
  }
}

