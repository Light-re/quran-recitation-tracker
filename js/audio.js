/* Reciters and the reciter player.
 * Word-synced reciters use quran.com's chapter audio with per-word timings;
 * verse files from everyayah.com serve compare and listen-and-repeat. */
import { iget, iput, pad3 } from './core.js';

export const RECITERS = [
  { id: 'dosari', name: 'Yasser al-Dosari', qdc: 97, ea: 'Yasser_Ad-Dussary_128kbps' },
  { id: 'alafasy', name: 'Mishary Alafasy', qdc: 7, ea: 'Alafasy_128kbps' },
  { id: 'husary', name: 'Mahmoud al-Husary', qdc: 6, ea: 'Husary_128kbps' },
  { id: 'husary_m', name: 'al-Husary, teaching', qdc: 12, ea: 'Husary_Muallim_128kbps' },
  { id: 'luhaidan', name: 'Muhammad al-Luhaidan', mp3q: 'https://cdn.mp3quran.net/audio/muhammad-luhaidan/r1/' },
];
export const reciter = id => RECITERS.find(r => r.id === id) || RECITERS[0];
/* the reciter used where verse timing is needed (Luhaidan has whole surahs only) */
export const timedReciter = id => { const r = reciter(id); return r.qdc ? r : RECITERS[0]; };
export const verseFileUrl = (rid, s, v) => `https://everyayah.com/data/${timedReciter(rid).ea}/${pad3(s)}${pad3(v)}.mp3`;
export const wordAudioUrl = (s, v, w) => `https://audio.qurancdn.com/wbw/${pad3(s)}_${pad3(v)}_${pad3(w)}.mp3`;

const mem = {};
/* { url, verses: { [v]: { from, to, seg: [[pos, from, to], ...] } } } (ms) */
export async function timings(rid, s) {
  const r = timedReciter(rid), key = 'tm:' + r.qdc + ':' + s;
  if (mem[key]) return mem[key];
  let got = await iget('kv', key).catch(() => null);
  if (!got) {
    const res = await fetch(`https://api.qurancdn.com/api/qdc/audio/reciters/${r.qdc}/audio_files?chapter=${s}&segments=true`);
    const f = (await res.json()).audio_files[0];
    const verses = {};
    for (const v of f.verse_timings) verses[+v.verse_key.split(':')[1]] = { from: v.timestamp_from, to: v.timestamp_to, seg: (v.segments || []).filter(x => x.length >= 3).map(x => x.slice(-3)) };
    got = { url: f.audio_url, verses };
    iput('kv', key, got).catch(() => {});
  }
  return (mem[key] = got);
}

/* ---------- the player ---------- */
const audio = new Audio();
audio.preload = 'auto';
let raf = 0, job = null, listeners = new Set();
export const Player = {
  audio,
  get job() { return job; },
  on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  emit(e) { for (const f of listeners) try { f(e); } catch (x) { console.error(x); } },
  playing() { return !!job && !audio.paused; },

  /* Play verses a..b of surah s. opts: { rid, repV, repR, rate, onEnd } */
  async play(s, a, b, opts = {}) {
    this.stop(true);
    const rid = opts.rid || 'dosari', r = reciter(rid);
    const j = job = { s, a, b, rid, v: a, w: -1, repV: opts.repV || 1, repR: opts.repR || 1, vLeft: opts.repV || 1, rLeft: opts.repR || 1, onEnd: opts.onEnd, timed: !!r.qdc, tm: null };
    audio.playbackRate = opts.rate || 1;
    try {
      if (r.qdc) {
        j.tm = await timings(rid, s);
        if (job !== j) return;
        if (!audio.src.endsWith(j.tm.url) && audio.src !== j.tm.url) audio.src = j.tm.url;
        await seekTo(j.tm.verses[a].from / 1000);
      } else {
        audio.src = r.mp3q + pad3(s) + '.mp3';
      }
      if (job !== j) return;
      await audio.play();
      this.emit({ type: 'state', job: j });
      cancelAnimationFrame(raf); raf = requestAnimationFrame(tick);
    } catch (e) {
      if (job === j) { job = null; this.emit({ type: 'error', error: e }); this.emit({ type: 'state', job: null }); }
    }
  },
  /* one verse, resolves when it ends (or is stopped) */
  verse(s, v, opts = {}) { return new Promise(res => this.play(s, v, v, { ...opts, repV: 1, repR: 1, onEnd: res })); },
  toggle() { if (!job) return; if (audio.paused) { audio.play().catch(() => {}); raf = requestAnimationFrame(tick); } else audio.pause(); this.emit({ type: 'state', job }); },
  stop(silent) { cancelAnimationFrame(raf); const j = job; job = null; audio.pause(); if (j && j.onEnd) j.onEnd(false); if (!silent) this.emit({ type: 'state', job: null }); },
  async jumpVerse(d) { if (!job || !job.timed) return; const v = Math.max(job.a, Math.min(job.b, job.v + d)); job.v = v; job.vLeft = job.repV; await seekTo(job.tm.verses[v].from / 1000); },
  async seekWord(v, pos) { if (!job || !job.timed || !job.tm.verses[v]) return; const sg = job.tm.verses[v].seg.find(x => x[0] === pos); job.v = v; job.vLeft = job.repV; await seekTo((sg ? sg[1] : job.tm.verses[v].from) / 1000); if (audio.paused) audio.play().catch(() => {}); },
  setRate(x) { audio.playbackRate = x; },
};
function seekTo(sec) {
  return new Promise(res => {
    const go = () => { const done = () => { audio.removeEventListener('seeked', done); res(); }; audio.addEventListener('seeked', done); audio.currentTime = sec; setTimeout(done, 1500); };
    if (audio.readyState >= 1) go(); else { const m = () => { audio.removeEventListener('loadedmetadata', m); go(); }; audio.addEventListener('loadedmetadata', m); audio.load(); }
  });
}
function finish() { const j = job; cancelAnimationFrame(raf); job = null; audio.pause(); if (j && j.onEnd) j.onEnd(true); Player.emit({ type: 'state', job: null }); }
function tick() {
  const j = job; if (!j) return;
  if (!j.timed) { if (audio.ended) return finish(); raf = requestAnimationFrame(tick); return; }
  if (j.seeking) { raf = requestAnimationFrame(tick); return; }
  const t = audio.currentTime * 1000, V = j.tm.verses, cur = V[j.v];
  const jump = sec => { j.seeking = true; seekTo(sec).then(() => { j.seeking = false; }); };
  if (cur && t >= cur.to - 30) {
    // end of the current verse: repeat it, move on, repeat the range, or stop
    if (j.vLeft > 1) { j.vLeft--; jump(cur.from / 1000); }
    else if (j.v < j.b) { j.v++; j.vLeft = j.repV; if (Math.abs(V[j.v].from - t) > 400) jump(V[j.v].from / 1000); }
    else if (j.rLeft > 1) { j.rLeft--; j.v = j.a; j.vLeft = j.repV; jump(V[j.a].from / 1000); }
    else return finish();
  }
  if (audio.ended) return finish();
  const vv = V[j.v]; let w = -1;
  if (vv) for (const sg of vv.seg) if (t >= sg[1] && t < sg[2] + 60) { w = sg[0] - 1; break; }
  if (w !== j.w || j._v !== j.v) { j.w = w; j._v = j.v; Player.emit({ type: 'pos', s: j.s, v: j.v, w }); }
  raf = requestAnimationFrame(tick);
}
audio.addEventListener('pause', () => Player.emit({ type: 'state', job }));
audio.addEventListener('play', () => Player.emit({ type: 'state', job }));

/* a simple one-shot sound (word audio, verse file); returns a stopper */
let oneShot = null;
export function playOnce(url, rate = 1) {
  if (oneShot) { oneShot.pause(); oneShot = null; }
  const a = new Audio(url); a.playbackRate = rate; oneShot = a;
  return new Promise(res => { a.onended = () => res(true); a.onerror = () => res(false); a.play().catch(() => res(false)); });
}
export function stopOnce() { if (oneShot) { oneShot.pause(); oneShot = null; } }
