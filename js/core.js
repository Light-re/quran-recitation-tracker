/* Core: helpers, data loading, saved state, IndexedDB, spaced repetition,
 * prayer-time sky and the juz landscape. No DOM rendering of views here. */

/* ---------- helpers ---------- */
export const $ = s => document.querySelector(s);
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const AR = n => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);
export const dayOf = (d = new Date()) => Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5);
export const TODAY = () => dayOf();
export const dateOf = n => { const d = new Date(n * 864e5); return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); };
export const fmtDay = n => { const t = TODAY(), x = n - t; if (x === 0) return 'today'; if (x === 1) return 'tomorrow'; if (x === -1) return 'yesterday'; if (x > 0 && x < 7) return 'in ' + x + ' days'; if (x < 0 && x > -31) return (-x) + ' days ago'; return dateOf(n).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); };
export const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
export const mins = s => Math.max(1, Math.round(s / 60)) + ' min';
export const clock = ms => { const s = Math.max(0, Math.round(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
export const rnd = a => a[Math.floor(Math.random() * a.length)];
export const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
export const pad3 = n => String(n).padStart(3, '0');
export const DIA = /[ؐ-ًؚ-ٰٟۖ-ࣰۭ-ࣿـ ⁠]/g;
export const normAr = t => String(t).replace(DIA, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/ء/g, '').replace(/ی/g, 'ي').replace(/[^ء-ي\s]/g, ' ').replace(/\s+/g, ' ').trim();
let toastT = 0;
export const toast = m => { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2600); };

/* ---------- Quran data ---------- */
export let META = [];
const TXT = {};
let SIM = null;
export async function loadMeta() { META = await (await fetch('data/meta.json')).json(); return META; }
export async function txt(s) {
  if (TXT[s]) return TXT[s];
  const r = await fetch('data/q/' + s + '.json');
  if (!r.ok) throw new Error('load');
  return (TXT[s] = await r.json());
}
export const txtNow = s => TXT[s] || null;
export async function sim() { if (SIM) return SIM; try { SIM = await (await fetch('data/similar.json')).json(); } catch (e) { SIM = {}; } return SIM; }
export const sname = s => META[s - 1] ? META[s - 1].tr : '';
export const JUZSTART = [[1,1],[2,142],[2,253],[3,93],[4,24],[4,148],[5,82],[6,111],[7,88],[8,41],[9,93],[11,6],[12,53],[15,1],[17,1],[18,75],[21,1],[23,1],[25,21],[27,56],[29,46],[33,31],[36,28],[39,32],[41,47],[46,1],[51,31],[58,1],[67,1],[78,1]];
/* verse text without tajweed markup, pause marks attached */
export const verseText = vr => vr.w.map((w, i) => w + (vr.p[i] ? ' ' + vr.p[i] : '')).join(' ');

/* Fill tajweed for the few verses the bundled data lacks, from quran.com, once. */
export async function fillTajweed(s) {
  const d = await txt(s);
  if (d._tjDone || !d.v.some(v => !v.j)) { d._tjDone = true; return d; }
  const key = 'tj:' + s;
  let got = await iget('kv', key).catch(() => null);
  if (!got) {
    got = {};
    try {
      for (let page = 1; page < 10; page++) {
        const r = await fetch(`https://api.qurancdn.com/api/qdc/verses/by_chapter/${s}?words=true&word_fields=text_uthmani_tajweed&per_page=50&page=${page}`);
        const j = await r.json();
        for (const v of j.verses) got[v.verse_number] = v.words.filter(w => w.char_type_name === 'word').map(w => w.text_uthmani_tajweed || null);
        if (!j.pagination || !j.pagination.next_page) break;
      }
      await iput('kv', key, got);
    } catch (e) { got = null; }
  }
  if (got) d.v.forEach((v, i) => { if (!v.j && got[i + 1] && got[i + 1].length === v.w.length) v.j = got[i + 1]; });
  d._tjDone = true;
  return d;
}

/* ---------- IndexedDB: recordings, sessions, caches ---------- */
let _db = null;
function idb() {
  if (_db) return _db;
  _db = new Promise((res, rej) => {
    const r = indexedDB.open('hifdh', 1);
    r.onupgradeneeded = () => { const d = r.result; for (const s of ['recs', 'sess', 'kv']) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return _db;
}
const tx = async (store, mode, fn) => { const d = await idb(); return new Promise((res, rej) => { const t = d.transaction(store, mode), q = fn(t.objectStore(store)); t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); }); };
export const iget = (store, key) => tx(store, 'readonly', o => o.get(key));
export const iput = (store, key, val) => tx(store, 'readwrite', o => o.put(val, key));
export const idel = (store, key) => tx(store, 'readwrite', o => o.delete(key));
export const iall = store => tx(store, 'readonly', o => o.getAll());

/* ---------- saved state ---------- */
export const CITIES = [['St. Gallen',47.424,9.377],['Zürich',47.377,8.541],['Winterthur',47.5,8.724],['Bern',46.948,7.447],['Basel',47.559,7.588],['Luzern',47.05,8.309],['Genève',46.204,6.143],['Lausanne',46.52,6.633],['Konstanz',47.66,9.175],['München',48.137,11.575],['Makkah',21.389,39.858],['Madinah',24.468,39.614],['Tokyo',35.676,139.65],['Osaka',34.694,135.502],['London',51.507,-0.128],['Istanbul',41.008,28.978]];
export const DEF = {
  set: { lang: 'en', tr: 1, goal: 20, newPer: 3, size: 1, target: 0, reps: 10, loc: CITIES[0], sky: 'auto',
    rid: 'dosari', eng: 'speech', model: 'base', level: 'normal', vis: 'hidden', rec: 1, tj: 1, rate: 1, repV: 1, keep: 40, wbw: 1, dev: 'auto' },
  v: {}, log: {}, notes: {}, alias: {}, hist: [], wm: {}
};
export let S = JSON.parse(JSON.stringify(DEF));
const enc = a => a.map(r => r ? [r.st, +r.s.toFixed(2), +r.d.toFixed(2), r.l, r.lp, r.rp, r.mk].join(',') : '').join(';');
const dec = (str, n) => { const a = new Array(n).fill(null); String(str || '').split(';').forEach((x, i) => { if (x && i < n) { const q = x.split(',').map(Number); if (q.length >= 7 && q.every(Number.isFinite)) a[i] = { st: q[0], s: q[1], d: q[2], l: q[3], lp: q[4], rp: q[5], mk: q[6] }; } }); return a; };
export const serialize = () => { const o = { set: S.set, log: S.log, notes: S.notes, alias: S.alias, hist: S.hist, wm: S.wm, v: {} }; for (const k in S.v) o.v[k] = enc(S.v[k]); return o; };
export function deserialize(o) {
  const st = JSON.parse(JSON.stringify(DEF));
  Object.assign(st.set, (o && o.set) || {});
  if (!Array.isArray(st.set.loc)) st.set.loc = CITIES[0];
  for (const k of ['log', 'notes', 'alias', 'wm']) st[k] = JSON.parse(JSON.stringify((o && o[k]) || {}));
  st.hist = Array.isArray(o && o.hist) ? o.hist.slice(-400) : [];
  for (const k in ((o && o.v) || {})) if (META[k - 1]) st.v[k] = dec(o.v[k], META[k - 1].v);
  return st;
}
const LS = 'hifdh-v1';
let saveT = 0;
export function touch() { clearTimeout(saveT); saveT = setTimeout(saveNow, 250); }
export function saveNow() { try { localStorage.setItem(LS, JSON.stringify(serialize())); } catch (e) { toast('Could not save: browser storage is full'); } }
export function loadState() { try { const raw = localStorage.getItem(LS); if (raw) S = deserialize(JSON.parse(raw)); } catch (e) {} }
export function replaceState(o) { S = deserialize(o); saveNow(); }
export function resetState() { S = JSON.parse(JSON.stringify(DEF)); saveNow(); }
window.addEventListener('pagehide', saveNow);

/* ---------- spaced repetition ---------- */
export const rec = (s, v) => (S.v[s] && S.v[s][v - 1]) || null;
export const ensure = s => S.v[s] || (S.v[s] = new Array(META[s - 1].v).fill(null));
export const Rv = (r, t = TODAY()) => (!r || !r.st) ? 0 : Math.exp(Math.log(.9) * Math.max(0, t - r.l) / Math.max(.2, r.s));
export const dueDay = r => r.l + Math.max(1, Math.round(r.s));
export const isDue = (r, t = TODAY()) => !!(r && r.st > 0 && dueDay(r) <= t);
export const fmtDue = r => dueDay(r) <= TODAY() ? 'due now' : fmtDay(dueDay(r));
export const catOf = r => { if (!r || !r.st) return 0; if (r.st === 1) return 1; const x = Rv(r); return x >= .9 ? 5 : x >= .75 ? 4 : x >= .5 ? 3 : 2; };
export const CATCOL = ['var(--none)', 'var(--learn)', 'var(--revive)', 'var(--weak)', 'var(--fading)', 'var(--strong)'];
export const CATHEX = ['rgba(243,240,232,.22)', '#9fb9ff', '#ff5a72', '#ff9d57', '#ffd166', '#3fe3c6'];
export const CATNAME = ['Not yet', 'Learning', 'Needs revival', 'Weak', 'Fading', 'Strong'];
export const colOf = r => CATCOL[catOf(r)];
export const strCol = x => x >= .9 ? 'var(--strong)' : x >= .75 ? 'var(--fading)' : x >= .5 ? 'var(--weak)' : 'var(--revive)';
export function mark(s, a, b, kind) {
  const arr = ensure(s), t = TODAY();
  for (let v = a; v <= b; v++) {
    const o = arr[v - 1], k = { lp: o ? o.lp : 0, rp: o ? o.rp : 0, mk: o ? o.mk : 0 };
    if (kind === 'none') arr[v - 1] = null;
    else if (kind === 'learn') arr[v - 1] = { st: 1, s: 1, d: 5, l: t, ...k };
    else if (kind === 'solid') arr[v - 1] = { st: 2, s: 14 + ((s * 31 + v * 7) % 28), d: 4, l: t, ...k };
    else if (kind === 'shaky') arr[v - 1] = { st: 2, s: 1, d: 6.5, l: t - 8, ...k };
  }
  if (arr.every(x => !x)) delete S.v[s];
  touch();
}
export function rate(r, g, t = TODAY()) {
  const x = Rv(r, t);
  if (g === 1) { r.lp++; r.s = Math.max(.6, r.s * .35); r.d = Math.min(10, r.d + 1); }
  else { const m = 1 + (5.5 - r.d) * .08, f = g === 2 ? 1.3 : g === 3 ? 2.3 + (1 - x) * 1.2 : 3.4 + (1 - x) * 1.5; r.s = Math.min(400, Math.max(g === 2 ? 1 : g === 3 ? 2 : 4, r.s * f * m)); r.d = Math.max(1, Math.min(10, r.d + (g === 2 ? .35 : g === 3 ? -.15 : -.6))); if (r.st === 1 && g >= 3) r.st = 2; }
  r.l = t; r.rp++;
}
export function gradeVerse(s, v, g, mistakes = 0) {
  const arr = ensure(s), t = TODAY();
  let r = arr[v - 1];
  if (!r) r = arr[v - 1] = { st: 1, s: 1, d: 5, l: t, lp: 0, rp: 0, mk: 0 };
  r.mk += mistakes; rate(r, g, t); touch();
}
export const preview = (r, g) => { const c = r ? { ...r } : { st: 1, s: 1, d: 5, l: TODAY(), lp: 0, rp: 0, mk: 0 }; rate(c, g); const n = Math.max(1, Math.round(c.s)); return n < 31 ? n + 'd' : n < 365 ? Math.round(n / 30) + 'mo' : '1y+'; };
export function logAdd(i, n) { if (!n) return; const k = String(TODAY()); const a = (S.log[k] || '0,0,0,0').split(',').map(Number); while (a.length < 4) a.push(0); a[i] = (a[i] || 0) + n; S.log[k] = a.join(','); touch(); }
export const dayLog = d => { const a = (S.log[String(d)] || '0,0,0,0').split(',').map(Number); while (a.length < 4) a.push(0); return a; };
export function streak() { let t = TODAY(), n = 0; const act = d => { const a = dayLog(d); return a[0] + a[1] > 0; }; if (!act(t)) t--; while (act(t)) { n++; t--; } return n; }
export function bestStreak() { const ds = Object.keys(S.log).map(Number).filter(d => { const a = dayLog(d); return a[0] + a[1] > 0; }).sort((a, b) => a - b); let b = 0, c = 0, p = null; for (const d of ds) { c = p !== null && d === p + 1 ? c + 1 : 1; b = Math.max(b, c); p = d; } return b; }
export function chunks(t = TODAY()) {
  const out = [];
  for (const k in S.v) {
    const s = +k, arr = S.v[k], m = META[s - 1]; let cur = null, gap = 0;
    for (let i = 0; i < arr.length; i++) {
      const r = arr[i];
      if (isDue(r, t)) { if (cur && (cur.b - cur.a < 21) && !(cur.b - cur.a >= 12 && m.p[i] !== m.p[i - 1])) { cur.b = i + 1; gap = 0; } else { if (cur) out.push(cur); cur = { s, a: i + 1, b: i + 1 }; gap = 0; } }
      else if (cur) { if (r && r.st > 0 && gap < 2) gap++; else { out.push(cur); cur = null; gap = 0; } }
    }
    if (cur) out.push(cur);
  }
  for (const c of out) {
    let mn = 1, lp = 0, n1 = 0, w = 0, last = 0, mk = 0, rp = 0;
    for (let v = c.a; v <= c.b; v++) { const r = rec(c.s, v); w += META[c.s - 1].w[v - 1]; if (!r || !r.st) continue; mn = Math.min(mn, Rv(r, t)); lp += r.lp; mk += r.mk; rp += r.rp; last = Math.max(last, r.l); if (r.st === 1) n1++; }
    c.min = mn; c.rp = rp; c.lp = lp; c.mk = mk; c.last = last; c.kind = n1 ? 'new' : mn < .5 ? 'revive' : 'due'; c.sec = Math.round(w * 1.6 + 15); c.pr = (1 - mn) * 2 + lp * .12 + (n1 ? .6 : 0);
  }
  return out.sort((x, y) => y.pr - x.pr);
}
export function plan() { const all = chunks(), bud = S.set.goal * 60; let used = 0; const today = [], later = []; for (const c of all) { if (!today.length || used + c.sec <= bud) { today.push(c); used += c.sec; } else later.push(c); } return { today, later, used }; }
export function totals() { let mem = 0, learn = 0, weak = 0, shaky = 0; for (const k in S.v) for (const r of S.v[k]) { if (!r || !r.st) continue; if (r.st === 1) learn++; else { mem++; const c = catOf(r); if (c === 2) shaky++; else if (c === 3) weak++; } } return { mem, learn, weak, shaky }; }
export function target() { if (S.set.target && META[S.set.target - 1]) return S.set.target; let best = 0, bs = 0; for (const k in S.v) { const arr = S.v[k]; const has1 = arr.some(r => r && r.st === 1), free = arr.some(r => !r); if (free) { const sc = (has1 ? 1000 : 0) + arr.filter(Boolean).length; if (sc > bs) { bs = sc; best = +k; } } } return best; }
export function nextNew(s) { const arr = S.v[s] || [], n = META[s - 1].v, out = []; for (let v = 1; v <= n && out.length < S.set.newPer; v++) if (!arr[v - 1]) out.push(v); return out; }
export function surahStats(s) { const arr = S.v[s] || [], n = META[s - 1].v, c = [0, 0, 0, 0, 0, 0]; for (let i = 0; i < n; i++) c[catOf(arr[i])]++; return c; }
export const meter = (c, n) => `<div class="meter">${[5, 4, 3, 2, 1].map(k => c[k] ? `<i style="width:${c[k] / n * 100}%;background:${CATCOL[k]}"></i>` : '').join('')}</div>`;
export function surahKind(s) { const arr = S.v[s]; if (!arr) return 'none'; let k = null; for (const r of arr) { const x = !r ? 'none' : r.st === 1 ? 'learn' : catOf(r) <= 2 ? 'shaky' : 'solid'; if (k === null) k = x; else if (k !== x) return 'mixed'; } return k; }

/* ---------- prayer times and sky ---------- */
const rad = d => d * Math.PI / 180, deg = r => r * 180 / Math.PI, fixA = a => ((a % 360) + 360) % 360, fixH = h => ((h % 24) + 24) % 24;
function julian(y, m, d) { if (m <= 2) { y--; m += 12; } const A = Math.floor(y / 100), B = 2 - A + Math.floor(A / 4); return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + d + B - 1524.5; }
function sunPos(jd) { const D = jd - 2451545, g = fixA(357.529 + .98560028 * D), q = fixA(280.459 + .98564736 * D), L = fixA(q + 1.915 * Math.sin(rad(g)) + .02 * Math.sin(rad(2 * g))), e = 23.439 - .00000036 * D; const RA = deg(Math.atan2(Math.cos(rad(e)) * Math.sin(rad(L)), Math.cos(rad(L)))) / 15; return { decl: deg(Math.asin(Math.sin(rad(e)) * Math.sin(rad(L)))), eqt: q / 15 - fixH(RA) }; }
export function prayerTimes(date, lat, lng) {
  const jd = julian(date.getFullYear(), date.getMonth() + 1, date.getDate()) - lng / 360, tz = -date.getTimezoneOffset() / 60;
  const mid = t => fixH(12 - sunPos(jd + t).eqt);
  const ang = (a, t, ccw) => { const { decl } = sunPos(jd + t), c = (-Math.sin(rad(a)) - Math.sin(rad(decl)) * Math.sin(rad(lat))) / (Math.cos(rad(decl)) * Math.cos(rad(lat))); const T = deg(Math.acos(c)) / 15; return mid(t) + (ccw ? -T : T); };
  const asr = t => { const { decl } = sunPos(jd + t); return ang(-deg(Math.atan(1 / (1 + Math.tan(rad(Math.abs(lat - decl)))))), t, false); };
  const T = { fajr: ang(18, 5 / 24, true), sunrise: ang(.833, 6 / 24, true), dhuhr: mid(.5), asr: asr(13 / 24), maghrib: ang(.833, .75, false), isha: ang(17, .75, false) };
  for (const k in T) T[k] += tz - lng / 15; T.dhuhr += 1 / 60;
  const night = 24 - (T.maghrib - T.sunrise);
  if (!(T.fajr > 0) || T.sunrise - T.fajr > night * .3) T.fajr = T.sunrise - night * .3;
  if (!(T.isha > 0) || T.isha - T.maghrib > night * .2833) T.isha = T.maghrib + night * .2833;
  return T;
}
export const hm = h => { h = fixH(h); let H = Math.floor(h), M = Math.round((h - H) * 60); if (M === 60) { H = (H + 1) % 24; M = 0; } return String(H).padStart(2, '0') + ':' + String(M).padStart(2, '0'); };
export let SKY = { T: null, phase: 'night', f: .5, cur: 'isha', next: 'fajr', left: 0 };
export function computeSky() {
  const now = new Date(), loc = S.set.loc || CITIES[0], T = prayerTimes(now, loc[1], loc[2]), h = now.getHours() + now.getMinutes() / 60;
  let ph; if (h < T.fajr || h >= T.isha) ph = 'night'; else if (h < T.sunrise) ph = 'fajr'; else if (h < (T.sunrise + T.dhuhr) / 2) ph = 'morning'; else if (h < T.asr) ph = 'noon'; else if (h < T.maghrib - .6) ph = 'asr'; else if (h < T.maghrib + .4) ph = 'maghrib'; else ph = 'dusk';
  const manual = S.set.sky && S.set.sky !== 'auto';
  if (manual) ph = S.set.sky;
  const day = ['morning', 'noon', 'asr', 'maghrib'].includes(ph);
  let f; if (day) f = (h - T.sunrise) / (T.maghrib - T.sunrise); else { const len = 24 - (T.maghrib - T.sunrise); f = ((h - T.maghrib + 24) % 24) / len; }
  if (manual) f = { fajr: .9, morning: .22, noon: .5, asr: .72, maghrib: .96, dusk: .15, night: .5 }[ph];
  const order = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha']; let cur = 'isha'; for (const k of order) if (h >= T[k]) cur = k; if (h < T.fajr) cur = 'isha';
  const nx = order.find(k => T[k] > h) || 'fajr'; const left = ((T[nx] - h) + 24) % 24;
  SKY = { T, phase: ph, f: Math.max(0, Math.min(1, f)), cur, next: nx, left };
  document.documentElement.dataset.phase = ph;
  return SKY;
}
function starsSVG() { let s = 7, o = ''; const r = () => (s = s * 16807 % 2147483647) / 2147483647; for (let i = 0; i < 90; i++) { const x = r() * 100, y = r() * 70, z = r(); o += `<circle cx="${x.toFixed(2)}%" cy="${y.toFixed(2)}%" r="${(z * 1.3 + .3).toFixed(2)}" ${i % 9 === 0 ? 'class="tw" style="animation-delay:' + (i % 7) * .6 + 's"' : ''} opacity="${(.35 + z * .65).toFixed(2)}"/>`; } return `<svg class="stars" aria-hidden="true">${o}</svg>`; }
const STARS = starsSVG();
function orb(lh) { const sun = ['morning', 'noon', 'asr', 'maghrib'].includes(SKY.phase); const f = SKY.f, x = 7 + f * 86, base = 96 + lh * .42, y = base - Math.sin(Math.PI * f) * (base - 36); return `<div class="orb ${sun ? 'sun' : 'moon'}" style="left:${x}%;top:${y}px"></div>`; }
export function prayerBar() { const T = SKY.T; return `<div class="pbar" aria-label="Prayer times today">${[['fajr', 'Fajr'], ['dhuhr', 'Dhuhr'], ['asr', 'Asr'], ['maghrib', 'Maghrib'], ['isha', 'Isha']].map(([k, l]) => `<span class="${SKY.cur === k ? 'now' : ''}"><b>${l}</b>${hm(T[k])}</span>`).join('')}</div>`; }
export function leftTxt() { const h = Math.floor(SKY.left), m = Math.round((SKY.left - h) * 60); return (h ? h + ' h ' : '') + m + ' min'; }
export function juzData() { const J = Array.from({ length: 30 }, () => ({ n: 0, k: 0, sum: 0, c: [0, 0, 0, 0, 0, 0] })); for (const m of META) for (let i = 0; i < m.v; i++) { const j = J[m.j[i] - 1], r = rec(m.n, i + 1), c = catOf(r); j.n++; j.c[c]++; if (c >= 1) { j.k++; j.sum += c === 1 ? .6 : Rv(r); } } return J; }
export function landscape(h = 170) {
  const J = juzData(), W = 1000, H = 200; let s = 11; const r = () => (s = s * 16807 % 2147483647) / 2147483647;
  const base = J.map((_, i) => .62 + .38 * Math.abs(Math.sin(i * 1.7 + .4)) * (.6 + .4 * r()));
  const ghost = base.map((b, i) => [(i + .5) / 30 * W, H - 12 - b * (H - 40)]);
  const mem = J.map((j, i) => { const sh = j.k / j.n; return [(i + .5) / 30 * W, H - 10 - base[i] * (sh ? .08 + .92 * Math.sqrt(sh) : .035) * (H - 30)]; });
  const curve = pts => { let d = `M0 ${H} L0 ${pts[0][1]} `; const P = [[0, pts[0][1]], ...pts, [W, pts[pts.length - 1][1]]]; for (let i = 0; i < P.length - 1; i++) { const [x0, y0] = P[i], [x1, y1] = P[i + 1], cx = (x0 + x1) / 2; d += `C${cx} ${y0} ${cx} ${y1} ${x1} ${y1} `; } return d; };
  const open = pts => curve(pts).replace(/^M0 \d+ L/, 'M');
  const stops = J.map((j, i) => { const c = j.k ? (j.c[1] > j.k / 2 ? 1 : (() => { const a = j.sum / j.k; return a >= .9 ? 5 : a >= .75 ? 4 : a >= .5 ? 3 : 2; })()) : 0; return `<stop offset="${(i + .5) / 30}" stop-color="${CATHEX[c]}"/>`; }).join('');
  return `<div class="land" style="--lh:${h}px"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Memorized portion of each of the 30 juz"><defs><linearGradient id="ridge" x1="0" x2="${W}" gradientUnits="userSpaceOnUse">${stops}</linearGradient><linearGradient id="hill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--ground)" stop-opacity=".9"/><stop offset=".5" stop-color="var(--ground)"/></linearGradient></defs>
  <path d="${open(ghost)}" fill="none" stroke="var(--sink)" stroke-opacity=".38" stroke-width="1.2" stroke-dasharray="2 6" vector-effect="non-scaling-stroke"/>
  <path d="${curve(mem)} L${W} ${H} Z" fill="url(#hill)"/><path d="${open(mem)}" fill="none" stroke="url(#ridge)" stroke-width="3" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>
  <div class="hit">${J.map((j, i) => `<button data-act="jopen" data-s="${JUZSTART[i][0]}" data-v="${JUZSTART[i][1]}" aria-label="Juz ${i + 1}: ${Math.round(j.k / j.n * 100)}% memorized"></button>`).join('')}</div></div>`;
}
export function skyHead(inner, { land = 0, lh = 150 } = {}) {
  $('#skyroot').innerHTML = `<header class="sky">${STARS}<div class="wrap" style="position:relative;z-index:1">${prayerBar()}<div class="skyin">${inner}</div></div>${land ? `<div class="horizon" style="--lh:${lh}px">${orb(lh)}${landscape(lh)}</div>` : '<div style="height:26px"></div>'}</header>`;
}
