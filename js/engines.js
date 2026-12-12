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
export const MODELS = {
  base: { id: 'iqbalaesthetic/Basira', name: 'Quran model (Tarteel whisper-base)', gen: {} },
  tiny: { id: 'omartariq612/whisper-tiny-ar-quran-onnx', name: 'Quran model lite (Tarteel whisper-tiny)', gen: { language: 'arabic', task: 'transcribe' } },
};
let worker = null, loadP = null, loadKey = '', reqId = 0;
const pending = new Map();
export let modelInfo = null;
export async function pickDevice() {
  if (navigator.gpu) { try { const ad = await navigator.gpu.requestAdapter(); if (ad) return { device: 'webgpu', dtype: ad.features.has('shader-f16') ? 'fp16' : 'q4' }; } catch (e) {} }
  return { device: 'wasm', dtype: 'q8' };
}
export function modelLoaded(kind) { return !!(modelInfo && modelInfo.kind === kind); }
export async function loadModel(kind = 'base', onProgress) {
  const m = MODELS[kind] || MODELS.base, dv = await pickDevice(), key = m.id + dv.device + dv.dtype;
  if (loadP && loadKey === key) return loadP;
  if (worker) worker.terminate();
  modelInfo = null; loadKey = key;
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
      } else if (d.type === 'ready') { modelInfo = { kind, device: d.device || dv.device, dtype: d.dtype || dv.dtype }; worker.onmessage = onResult; res(modelInfo); }
      else if (d.type === 'error') { loadP = null; loadKey = ''; rej(new Error(d.message)); }
    };
    worker.onerror = e => { loadP = null; loadKey = ''; rej(new Error(e.message || 'The model worker failed to start')); };
    worker.postMessage({ type: 'load', model: m.id, device: dv.device, dtype: dv.dtype });
  });
  return loadP;
}
function onResult(e) { const d = e.data; if (d.type !== 'result') return; const p = pending.get(d.id); if (p) { pending.delete(d.id); p(d); } }
function transcribe(audio, gen) { return new Promise(res => { const id = ++reqId; pending.set(id, res); worker.postMessage({ type: 'asr', id, audio, gen }, [audio.buffer]); }); }

const WORKLET = `class Cap extends AudioWorkletProcessor{constructor(){super();this.b=new Float32Array(2048);this.n=0}process(i){const c=i[0]&&i[0][0];if(c){for(let k=0;k<c.length;k++){this.b[this.n++]=c[k];if(this.n===2048){this.port.postMessage(this.b.slice(0));this.n=0}}}return true}}registerProcessor('cap',Cap)`;

export class ModelEngine {
  constructor(h, { kind = 'base', clock, silenceMs = 650 } = {}) { this.h = h; this.kind = kind; this.clock = clock; this.silenceMs = silenceMs; }
  async start(s) {
    await loadModel(this.kind, this.h.progress);
    this.gen = (MODELS[this.kind] || MODELS.base).gen;
    const ac = this.ac = new AudioContext();
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
    await ac.audioWorklet.addModule(url);
    const src = ac.createMediaStreamSource(s), node = new AudioWorkletNode(ac, 'cap'), mute = ac.createGain();
    mute.gain.value = 0; src.connect(node); node.connect(mute); mute.connect(ac.destination);
    this.ratio = ac.sampleRate / 16000; this.carry = new Float32Array(0);
    this.frame = []; this.noise = 0.004; this.speechRun = 0; this.silence = 0; this.seg = null; this.pre = [];
    this.queue = []; this.busy = false; this.lastInterim = 0; this.paused = false; this.on = true;
    node.port.onmessage = e => { if (this.on && !this.paused) this.feed(e.data); };
    if (ac.state === 'suspended') await ac.resume();
    this.h.state('listening');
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
      this.pre.push(f); if (this.pre.length > 12) this.pre.shift();
      this.speechRun = speech ? this.speechRun + 1 : 0;
      if (this.speechRun >= 3) { this.seg = { frames: this.pre.slice(), from: this.clock.now() - this.pre.length * 20 }; this.pre = []; this.silence = 0; this.lastInterim = 0; }
      return;
    }
    this.seg.frames.push(f);
    this.silence = speech ? 0 : this.silence + 20;
    const len = this.seg.frames.length * 20;
    if (this.silence >= this.silenceMs || len >= 14000) return this.endSeg();
    if (len - this.lastInterim >= 1100 && len >= 900 && !this.busy && !this.queue.length) { this.lastInterim = len; this.decode(this.seg, false); }
  }
  endSeg() { const seg = this.seg; this.seg = null; this.speechRun = 0; if (seg && seg.frames.length * 20 >= 400) { seg.to = this.clock.now(); this.queue.push(seg); this.pump(); } }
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
    const d = await transcribe(a, this.gen);
    this.busy = false;
    const text = (d.text || '').replace(/[^؀-ۿ\s]/g, ' ').trim();
    if (final) { if (text) this.h.final([text], { from: seg.from, to: seg.to ?? this.clock.now() }); this.h.interim(''); }
    else if (this.seg === seg && text) this.h.interim(text);
    if (!final && this.queue.length) this.pump();
  }
  pause() { this.paused = true; this.seg = null; this.pre = []; }
  resume() { this.paused = false; }
  async stop() {
    if (this.seg) this.endSeg();
    const t0 = performance.now();
    while ((this.busy || this.queue.length) && performance.now() - t0 < 12000) await new Promise(r => setTimeout(r, 120));
    this.on = false;
    try { await this.ac.close(); } catch (e) {}
    this.h.state('idle');
  }
}
