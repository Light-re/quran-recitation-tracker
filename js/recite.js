/* The Recite tab: live recitation with tracking and recording, results,
 * compare with the reciter, listen-and-repeat, and the older drills. */
import { $, esc, AR, S, META, txt, txtNow, sname, plural, clock, rnd, shuffle, DIA, normAr, verseText, toast, touch, iget, iput, idel, iall,
  rec, colOf, catOf, CATNAME, gradeVerse, preview, rate, ensure, logAdd, chunks, plan, streak, totals, mark, sim, skyHead, fillTajweed, TODAY } from './core.js';
import { Player, timings, playOnce, stopOnce, wordAudioUrl, reciter, RECITERS } from './audio.js';
import { mic, releaseMic, Clock, Recorder, levelMeter, SpeechEngine, ModelEngine, loadModel, modelLoaded, MODELS, speed, micError, inClaudeApp } from './engines.js';
import { Tracker, normWord } from './tracker.js';
import { wordsHTML, ayahBtn, translations, openSheet, closeSheet, ICON, tjHTML } from './ui.js';
import { pickSurah, stripHTML, paintStrip, bindStrip } from './picker.js';

let H = { nav: () => {}, render: () => {} };
export function initRecite(hooks) { H = hooks; }
export const R = { mode: 'home', rng: null, queue: [], qi: 0, live: null, res: null, cmp: null, sh: null, d: null };
const view = () => $('#v-recite');
const isTab = () => location.hash.slice(1) === 'recite';

/* ---------- range helpers ---------- */
function rangeFor(s) { // a sensible passage when a surah is picked
  const n = META[s - 1].v, ks = (S.v[s] || []).map((x, i) => x && x.st ? i + 1 : 0).filter(Boolean);
  if (n <= 30) return { s, a: 1, b: n };
  if (ks.length) return { s, a: ks[0], b: Math.min(ks[ks.length - 1], ks[0] + 19) };
  return { s, a: 1, b: 10 };
}
const CHEV = '<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
function setRange(a, b) { const r = R.rng = { ...defRange(), a, b }, pa = $('#pa'), pb = $('#pb'); if (pa && +pa.value !== a) pa.value = a; if (pb && +pb.value !== b) pb.value = b; const c = $('#vcount'); if (c) c.textContent = plural(b - a + 1, 'verse'); return r; }
/* typing a "from" past the end moves the end along (same length), and a
 * "to" before the start moves the start back */
function rangeEdit(id) {
  const r = defRange(), n = META[r.s - 1].v, len = R.edit ? R.edit.b - R.edit.a : r.b - r.a; let { a, b } = r;
  const v = parseInt(($('#' + id) || {}).value, 10);
  if (v >= 1) {
    if (id === 'pa') { a = Math.min(n, v); if (a > b) b = Math.min(n, a + len); }
    else { b = Math.min(n, v); if (b < a) a = Math.max(1, b - len); }
  }
  setRange(a, b); paintStrip(a, b);
}
document.addEventListener('focusin', e => { if (e.target.id === 'pa' || e.target.id === 'pb') { const r = defRange(); R.edit = { a: r.a, b: r.b }; } });
document.addEventListener('change', e => { if (e.target.id === 'pa' || e.target.id === 'pb') { rangeEdit(e.target.id); const r = defRange(); R.edit = { a: r.a, b: r.b }; } });
document.addEventListener('keydown', e => { if ((e.target.id === 'pa' || e.target.id === 'pb') && e.key === 'Enter') { e.preventDefault(); rangeEdit(e.target.id); e.target.blur(); } });
document.addEventListener('input', e => {
  if (e.target.id !== 'pa' && e.target.id !== 'pb') return;
  e.target.value = e.target.value.replace(/\D/g, '').slice(0, 3);
  const n = META[defRange().s - 1].v, a = +$('#pa').value, b = +$('#pb').value;
  if (a >= 1 && b >= a && b <= n) { R.rng = { ...defRange(), a, b }; paintStrip(a, b); const c = $('#vcount'); if (c) c.textContent = plural(b - a + 1, 'verse'); }
});
export function defRange() {
  if (R.rng) return R.rng;
  const c = plan().today[0]; if (c) return { s: c.s, a: c.a, b: c.b };
  return { s: 1, a: 1, b: 7 };
}
function readRange() {
  const ae = document.activeElement; if (ae && (ae.id === 'pa' || ae.id === 'pb')) rangeEdit(ae.id);
  const r = defRange(), n = META[r.s - 1].v, a = Math.max(1, Math.min(n, r.a)), b = Math.max(a, Math.min(n, r.b));
  return (R.rng = { s: r.s, a, b });
}
async function buildWords(rng) {
  const d = await txt(rng.s); if (S.set.tj) await fillTajweed(rng.s).catch(() => {});
  const W = [];
  for (let v = rng.a; v <= rng.b; v++) d.v[v - 1].w.forEach((w, i) => W.push({ n: normWord(w), raw: w, v, i }));
  return { d, W };
}

/* ---------- engine plumbing shared by live and listen-and-repeat ---------- */
let sink = null; // { interim(text), final(alts, span), state(s), error(msg), progress(p) }
const handlers = {
  interim: t => sink && sink.interim(t),
  final: (alts, span) => sink && sink.final(alts, span),
  state: s => sink && sink.state && sink.state(s),
  error: m => sink && sink.error && sink.error(m),
  progress: p => sink && sink.progress && sink.progress(p),
};
function makeEngine(kind, clk) { return kind === 'quran' ? new ModelEngine(handlers, { kind: S.set.model, clock: clk }) : new SpeechEngine(handlers); }
const mb = n => Math.round(n / 1e6) + ' MB';
function progressText(p) { return p.total ? `Downloading the Quran model: ${Math.round(p.loaded / p.total * 100)}% of ${mb(p.total)} (only once)` : 'Preparing the Quran model…'; }

/* ---------- LIVE RECITATION ---------- */
export async function startLive(rng, o = {}) {
  await stopAll();
  const vis = o.vis || S.set.vis, eng = o.eng || S.set.eng, level = o.level || S.set.level;
  if (eng === 'speech' && !SpeechEngine.available()) { toast('Chrome recognition is not available in this browser. Using the Quran model.'); return startLive(rng, { ...o, eng: 'quran' }); }
  const { d, W } = await buildWords(rng);
  const L = R.live = { ...rng, vis, eng, level, d, W, tracker: new Tracker(W, { level, aliases: S.alias, fatiha: rng.s === 1 }), state: 'starting', msg: 'Getting the microphone…', scrolledAt: 0, startedAt: Date.now() };
  R.mode = 'live'; R.rng = rng;
  if (!isTab()) H.nav('recite'); renderLive(); scrollTo(0, 0);
  try { L.stream = await mic(); } catch (e) { L.state = 'error'; L.msg = micError(e); return paintStatus(); }
  if (R.live !== L) return;
  L.meter = levelMeter(L.stream);
  if (eng === 'quran' && !modelLoaded(S.set.model)) {
    L.msg = 'Preparing the Quran model…'; paintStatus();
    try { await loadModel(S.set.model, p => { if (R.live === L) { L.msg = progressText(p); paintStatus(); } }); }
    catch (e) { L.state = 'error'; L.msg = 'The Quran model could not load: ' + e.message + '. Switch to Chrome recognition in the options.'; return paintStatus(); }
    if (R.live !== L) return;
  }
  L.clock = new Clock();
  if (S.set.rec) { L.recorder = new Recorder(); if (!L.recorder.start(L.stream)) L.recorder = null; }
  sink = {
    interim: t => { if (R.live !== L || L.state !== 'listening') return; L.tracker.interim(t, L.clock.now()); L.heardNow = t; paintWords(); },
    final: (alts, span) => { if (R.live !== L) return; L.tracker.final(alts, L.clock.now(), span); L.heardNow = ''; paintWords(); if (L.tracker.done() && !L.doneT) L.doneT = setTimeout(() => finishLive(), 1200); },
    state: s => { if (R.live === L && s === 'listening') { L.state = 'listening'; L.msg = ''; paintStatus(); } },
    error: m => { if (R.live === L) { L.msg = m; paintStatus(); toast(m); } },
    progress: p => { if (R.live === L) { L.msg = progressText(p); paintStatus(); } },
  };
  L.engine = makeEngine(eng, L.clock);
  try { await L.engine.start(L.stream); } catch (e) { L.state = 'error'; L.msg = e.message; return paintStatus(); }
  L.state = 'listening'; L.msg = '';
  L.timer = setInterval(() => { const t = $('#ltime'); if (t && L.clock) t.textContent = clock(L.clock.now()); const lv = $('#llvl i'); if (lv && L.meter) lv.style.width = Math.round(L.meter.level() * 100) + '%'; }, 120);
  paintStatus();
}
function liveHead(L) {
  return `<div class="acts" style="margin:0 0 12px;justify-content:space-between"><button class="link" data-act="lstop">← Stop</button><span class="sm" style="color:var(--smut)">${esc(engineName(L.eng))}${L.eng === 'quran' ? esc(speedTxt()) : ''} · ${esc(L.level)}${R.queue.length > 1 ? ` · portion ${R.qi + 1} of ${R.queue.length}` : ''}</span></div>
  <h1 class="statement st2">${esc(sname(L.s))} <span class="kufi" style="font-size:.6em;color:var(--smut)">${esc(META[L.s - 1].ar)}</span></h1>
  <p class="sub">Verses ${L.a}–${L.b} · ${L.vis === 'hidden' ? 'text hidden until you recite it' : L.vis === 'first' ? 'only first words shown' : 'reading along'}</p>
  <div class="facts" id="lstat"></div>`;
}
const engineName = e => e === 'quran' ? 'Quran model' : 'Chrome recognition';
const speedTxt = () => speed.n ? ` · ${(speed.ms / 1000).toFixed(1)} s per phrase` : '';
function renderLive() {
  const L = R.live; skyHead(liveHead(L));
  let h = `<div class="live ${L.vis === 'hidden' ? 'hidemode' : L.vis === 'first' ? 'firstmode' : ''}" id="livebox">`;
  for (let v = L.a; v <= L.b; v++) {
    const vr = L.d.v[v - 1], base = L.W.findIndex(w => w.v === v);
    h += `<div class="verse" id="lv-${v}"><div class="ar vtext">${wordsHTML(L.s, v, vr, { attrs: i => `data-k="${base + i}"`, cls: i => (i === 0 ? 'w0 ' : '') + 's-pending' })} <span class="ayn">${AR(v)}</span></div></div>`;
  }
  h += `</div><div class="bar" id="lbar"><div class="acts" style="margin:0;gap:8px 16px"><button class="link" data-act="lpause">${L.state === 'paused' ? 'Resume' : 'Pause'}</button><button class="link" data-act="lpeek">Peek next word</button><button class="link" data-act="lhear">Hear this verse</button></div><button class="btn pri" data-act="lfinish">Finish</button></div>
  <p class="muted xs" style="margin-top:10px" id="lheard"></p>`;
  view().innerHTML = h;
  L.els = [...view().querySelectorAll('[data-k]')];
  paintWords(); paintStatus();
}
function paintStatus() {
  const L = R.live, el = $('#lstat'); if (!el || !L) return;
  const sm = L.tracker.summary();
  el.innerHTML = L.state === 'error' ? `<span style="color:var(--sink);font-weight:600">${esc(L.msg)}</span>`
    : `<span>${L.state === 'listening' ? '<i class="dot"></i>Listening' : L.state === 'paused' ? 'Paused' : L.state === 'finishing' ? 'Finishing…' : esc(L.msg || 'Starting…')}</span>${L.clock ? `<span id="ltime">${clock(L.clock.now())}</span>` : ''}<span class="lvl" id="llvl"><i></i></span><span><b>${sm.correct}</b>of ${sm.total} words</span>${sm.wrong + sm.skipped ? `<span><b style="color:var(--revive)">${sm.wrong + sm.skipped}</b>to check</span>` : ''}${L.msg && L.state !== 'error' && L.state !== 'starting' ? `<span>${esc(L.msg)}</span>` : ''}`;
}
function paintWords() {
  const L = R.live; if (!L || !L.els) return;
  const T = L.tracker;
  L.els.forEach((el, k) => {
    const st = T.status[k], tent = T.tentative.has(k);
    el.className = 'wd' + (L.W[k].i === 0 ? ' w0' : '') + ' s-' + (tent && st !== 'correct' ? 'tent' : st) + (k === T.pos ? ' cur' : '');
  });
  const cur = L.els[Math.min(T.pos, L.els.length - 1)];
  if (cur && Date.now() - L.scrolledAt > 5000) { const r = cur.getBoundingClientRect(); if (r.top < 120 || r.bottom > innerHeight - 170) cur.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
  const hb = $('#lheard'); if (hb) hb.textContent = L.heardNow ? 'Hearing: ' + L.heardNow : (T.log.length ? 'Last heard: ' + T.log[T.log.length - 1] : '');
  paintStatus();
}
addEventListener('wheel', () => { if (R.live) R.live.scrolledAt = Date.now(); }, { passive: true });
addEventListener('touchmove', () => { if (R.live) R.live.scrolledAt = Date.now(); }, { passive: true });

async function pauseLive(p) {
  const L = R.live; if (!L || !L.engine) return;
  if (p) { L.engine.pause(); L.recorder && L.recorder.pause(); L.clock.pause(); L.state = 'paused'; }
  else { L.clock.resume(); L.recorder && L.recorder.resume(); L.engine.resume(); L.state = 'listening'; }
  const b = view().querySelector('[data-act=lpause]'); if (b) b.textContent = p ? 'Resume' : 'Pause';
  paintStatus();
}
export async function stopAll() {
  Player.stop(); stopOnce();
  const L = R.live;
  if (L) { R.live = null; clearInterval(L.timer); clearTimeout(L.doneT); try { L.engine && await L.engine.stop(); } catch (e) {} try { L.recorder && await L.recorder.stop(); } catch (e) {} L.meter && L.meter.close(); }
  const sh = R.sh;
  if (sh && sh.engine) { try { await sh.engine.stop(); } catch (e) {} sh.engine = null; }
  sink = null; releaseMic();
}
async function finishLive() {
  const L = R.live; if (!L || L.state === 'finishing') return;
  L.state = 'finishing'; paintStatus(); clearTimeout(L.doneT);
  try { L.engine && await L.engine.stop(); } catch (e) {}
  const blob = L.recorder ? await L.recorder.stop().catch(() => null) : null;
  clearInterval(L.timer); L.meter && L.meter.close(); sink = null; releaseMic();
  L.tracker.finish();
  const lat = L.eng === 'quran' ? 0 : 450, T = L.tracker;
  const sess = {
    id: 'r' + Date.now(), at: Date.now(), s: L.s, a: L.a, b: L.b, eng: L.eng, level: L.level, vis: L.vis, dur: Math.round(L.clock ? L.clock.now() : 0),
    words: L.W.map((w, k) => ({ v: w.v, i: w.i, st: T.status[k], h: T.heard[k] || '', t: T.at[k] != null ? Math.max(0, Math.round(T.at[k] - lat)) : null })),
    log: T.log.slice(-80), hasRec: !!(blob && blob.size > 2000), mime: blob ? blob.type : '',
  };
  sess.sum = summarize(sess);
  R.live = null;
  R.res = { sess, tracker: T, committed: false };
  if (sess.hasRec) { try { await iput('recs', sess.id, blob); R.res.url = URL.createObjectURL(blob); } catch (e) { sess.hasRec = false; toast('The recording could not be stored (browser storage full?)'); } }
  await iput('sess', sess.id, sess).catch(() => {});
  pruneRecordings();
  R.mode = 'result'; renderResult(); scrollTo(0, 0);
}
function summarize(sess) {
  const c = { correct: 0, wrong: 0, skipped: 0, unclear: 0, peeked: 0, pending: 0 };
  for (const w of sess.words) c[w.st] = (c[w.st] || 0) + 1;
  const counted = c.correct + c.wrong + c.skipped + c.peeked;
  return { ...c, total: sess.words.length, score: counted ? Math.round(c.correct / counted * 100) : 0 };
}
async function pruneRecordings() {
  try {
    const all = (await iall('sess')).filter(x => x.hasRec).sort((a, b) => b.at - a.at);
    for (const x of all.slice(S.set.keep || 40)) { await idel('recs', x.id); x.hasRec = false; await iput('sess', x.id, x); }
  } catch (e) {}
}

/* ---------- RESULTS ---------- */
export function commitResult() {
  const r = R.res; if (!r || r.committed) return;
  r.committed = true;
  const sess = r.sess, mem = sess.vis !== 'full', byV = {};
  for (const w of sess.words) {
    const o = byV[w.v] || (byV[w.v] = { err: 0, peek: 0, unc: 0, reached: 0 });
    if (w.st === 'wrong' || w.st === 'skipped') { o.err++; const k = `${sess.s}:${w.v}:${w.i}`; S.wm[k] = (S.wm[k] || 0) + 1; }
    if (w.st === 'peeked') o.peek++;
    if (w.st === 'unclear') o.unc++;
    if (w.st !== 'pending') o.reached++;
  }
  let nv = 0, ne = 0;
  for (const v in byV) { const o = byV[v]; if (!o.reached) continue; nv++; ne += o.err; if (mem) gradeVerse(sess.s, +v, o.err ? 1 : (o.peek || o.unc > 1) ? 2 : 3, o.err); }
  logAdd(0, nv); logAdd(2, ne); logAdd(3, Math.round(sess.dur / 1000));
  S.hist.push({ id: sess.id, at: sess.at, s: sess.s, a: sess.a, b: sess.b, sc: sess.sum.score, mem, eng: sess.eng });
  if (S.hist.length > 400) S.hist.splice(0, S.hist.length - 400);
  touch();
  iput('sess', sess.id, sess).catch(() => {});
}
function verdict(sm) {
  const n = sm.wrong + sm.skipped;
  if (sm.correct === 0) return 'Nothing was recognised.';
  if (!n && !sm.peeked) return sm.correct < sm.total ? 'Clean so far.' : 'Clean recitation.';
  return n ? `${plural(n, 'slip')} to look at.` : 'Clean, with a few peeks.';
}
async function renderResult() {
  const r = R.res, s = r.sess, sm = s.sum = summarize(s), d = await txt(s.s);
  const more = R.queue.length && R.qi < R.queue.length - 1;
  skyHead(`<div class="acts" style="margin:0 0 12px"><button class="link" data-act="rdone">← Done</button></div>
    <p class="eyebrow">${esc(sname(s.s))} ${s.a}–${s.b} · ${esc(engineName(s.eng))} · ${clock(s.dur)}</p>
    <div class="score" style="color:${sm.score >= 95 ? 'var(--sink)' : sm.score >= 80 ? 'var(--fading)' : 'var(--revive)'}">${sm.score}%</div>
    <h1 class="statement st2" style="margin-top:10px">${esc(verdict(sm))}</h1>
    <div class="counts"><span><b>${sm.correct}</b>right</span><span><b>${sm.wrong}</b>wrong word</span><span><b>${sm.skipped}</b>skipped</span>${sm.peeked ? `<span><b>${sm.peeked}</b>peeked</span>` : ''}${sm.unclear ? `<span><b>${sm.unclear}</b>unclear</span>` : ''}${sm.pending ? `<span><b>${sm.pending}</b>not reached</span>` : ''}</div>
    <div class="acts">${more ? `<button class="btn pri" data-act="rnext">Next portion (${R.qi + 2} of ${R.queue.length})</button>` : ''}${s.hasRec ? `<button class="btn ${more ? '' : 'pri'}" data-act="rcompare">Compare with ${esc(reciter(S.set.rid).qdc ? reciter(S.set.rid).name : 'the reciter')}</button>` : ''}<button class="btn" data-act="ragain">Recite again</button></div>`, { land: 1, lh: 90 });
  let h = `<div class="sec" style="padding-top:20px"><p class="muted sm" style="margin:0 0 6px">Tap a red or orange word to hear the correct word, hear yourself, or tell the app you said it right. ${s.vis === 'full' ? 'Reading along does not change your revision schedule.' : 'Your revision schedule updates when you leave this page.'}</p><div class="res">`;
  for (let v = s.a; v <= s.b; v++) {
    const vr = d.v[v - 1], idx = s.words.map((w, k) => w.v === v ? k : -1).filter(k => k >= 0);
    h += `<div class="verse"><div class="ar vtext">${wordsHTML(s.s, v, vr, { attrs: i => `data-k="${idx[i]}" data-act="rword"`, cls: i => 's-' + s.words[idx[i]].st })} <span class="ayn" style="--c:${colOf(rec(s.s, v))}">${AR(v)}</span></div></div>`;
  }
  h += `</div><details style="margin-top:18px"><summary class="link" style="cursor:pointer">What the app heard</summary><div class="ar" style="font-size:20px;line-height:2;color:var(--mut)">${s.log.map(esc).join('<br>') || '…'}</div></details></div>`;
  view().innerHTML = h;
}
function wordSheet(k) {
  const r = R.res, s = r.sess, w = s.words[k], vr = txtNow(s.s).v[w.v - 1];
  const label = { wrong: 'Wrong word', skipped: 'Skipped', unclear: 'Not clearly heard', peeked: 'You peeked', correct: 'Recited correctly', pending: 'Not reached' }[w.st];
  openSheet(`<div class="grab"></div><div class="sech"><h2 style="font-size:20px">${esc(sname(s.s))} ${s.s}:${w.v}, word ${w.i + 1}</h2><button class="link" data-act="close">Close</button></div>
  <div class="ar" style="font-size:44px;text-align:center;line-height:1.8">${vr.j && vr.j[w.i] ? tjHTML(vr.j[w.i]) : esc(vr.w[w.i])}</div>
  <p style="text-align:center;margin:0" class="muted">${esc(vr.l[w.i] || '')}</p>
  <div class="kv" style="justify-content:center"><span><b style="color:${w.st === 'correct' ? 'var(--strong)' : w.st === 'pending' ? 'var(--mut)' : 'var(--revive)'}">${label}</b>status</span>${w.h ? `<span><b class="ar" style="font-size:22px;line-height:1.4">${esc(w.h)}</b>what the app heard</span>` : ''}</div>
  <div class="acts" style="justify-content:center;gap:8px 20px"><button class="link" data-act="whear" data-k="${k}">Hear it from the reciter</button>${s.hasRec && (w.t != null || nearT(s, k) != null) ? `<button class="link" data-act="wmine" data-k="${k}">Hear my take</button>` : ''}</div>
  <div class="acts" style="justify-content:center">${w.st === 'wrong' || w.st === 'skipped' || w.st === 'unclear' ? `<button class="btn pri" data-act="waccept" data-k="${k}">I said it right</button>` : ''}${w.st === 'correct' ? `<button class="btn" data-act="wwrong" data-k="${k}">Actually, I got this wrong</button>` : ''}</div>
  ${w.st === 'wrong' ? '<p class="muted xs" style="text-align:center">If the app keeps mishearing this word, "I said it right" teaches it to accept what it heard here.</p>' : ''}`);
}
function nearT(s, k) { for (let d = 1; d < 6; d++) { const a = s.words[k - d], b = s.words[k + d]; if (a && a.t != null) return a.t + 400 * d; if (b && b.t != null) return Math.max(0, b.t - 400 * d); } return null; }
let mineEl = null;
function playMine(url, from, to) {
  if (!mineEl) mineEl = new Audio();
  Player.stop(); stopOnce();
  if (mineEl.src !== url) mineEl.src = url;
  return new Promise(res => {
    const go = () => { mineEl.currentTime = Math.max(0, from / 1000); mineEl.play().catch(() => res(false)); };
    const chk = () => { if (to != null && mineEl.currentTime * 1000 >= to) { mineEl.pause(); end(); } };
    const end = () => { mineEl.removeEventListener('timeupdate', chk); mineEl.removeEventListener('ended', end); mineEl.removeEventListener('pause', end); res(true); };
    mineEl.addEventListener('timeupdate', chk); mineEl.addEventListener('ended', end); setTimeout(() => mineEl.addEventListener('pause', end), 50);
    if (mineEl.readyState >= 1) go(); else mineEl.addEventListener('loadedmetadata', go, { once: true });
  });
}
const stopMine = () => { if (mineEl) mineEl.pause(); };

/* ---------- COMPARE with the reciter ---------- */
export async function openCompare(id) {
  await stopAll();
  const sess = R.res && R.res.sess.id === id ? R.res.sess : await iget('sess', id);
  if (!sess) return toast('That recording is gone');
  let url = R.res && R.res.sess.id === id ? R.res.url : null;
  if (!url && sess.hasRec) { const blob = await iget('recs', id); if (blob) url = URL.createObjectURL(blob); }
  R.cmp = { sess, url, peaks: null };
  R.mode = 'compare'; if (!isTab()) H.nav('recite'); await renderCompare(); scrollTo(0, 0);
  if (url) decodePeaks(url).then(p => { if (R.cmp && R.cmp.sess === sess) { R.cmp.peaks = p.peaks; R.cmp.durS = p.dur; drawWave(); } }).catch(() => {});
}
function verseSpans(sess) {
  const out = {};
  for (let v = sess.a; v <= sess.b; v++) {
    const ts = sess.words.filter(w => w.v === v && w.t != null).map(w => w.t);
    if (ts.length) out[v] = { t0: Math.max(0, Math.min(...ts) - 350), t1: Math.max(...ts) + 900 };
  }
  const vs = Object.keys(out).map(Number).sort((a, b) => a - b);
  vs.forEach((v, k) => { const n = vs[k + 1]; if (n != null && out[n].t0 < out[v].t1) out[v].t1 = Math.max(out[v].t0 + 300, out[n].t0); });
  return out;
}
async function renderCompare() {
  const C = R.cmp, s = C.sess, d = await txt(s.s), rid = reciter(S.set.rid).qdc ? S.set.rid : 'dosari';
  let tm = null; try { tm = await timings(rid, s.s); } catch (e) {}
  C.spans = verseSpans(s); C.tm = tm; C.rid = rid;
  skyHead(`<div class="acts" style="margin:0 0 12px"><button class="link" data-act="cback">← Back</button></div>
    <p class="eyebrow">${new Date(s.at).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · ${s.sum.score}% · ${clock(s.dur)}</p>
    <h1 class="statement st2">You and ${esc(reciter(rid).name.split(',')[0])}</h1><p class="sub">${esc(sname(s.s))} ${s.a}–${s.b}. Play a verse from each, or both back to back, and compare your pace.</p>
    <div class="acts">${C.url ? `<button class="btn pri" data-act="calt">Play both, verse by verse</button><button class="btn" data-act="cmine">Play my whole take</button>` : '<span class="sm">No recording was kept for this session.</span>'}<button class="btn" data-act="cstop">Stop</button></div>`);
  let h = C.url ? `<div class="wave" id="wave" data-act="cseek" title="Tap to play from here"><canvas id="wavec"></canvas></div><p class="muted xs" style="margin:0">Your recording. Red ticks mark mistakes, lines mark verse starts.</p>` : '';
  h += '<div class="rows" style="margin-top:14px">';
  const durs = [];
  for (let v = s.a; v <= s.b; v++) { const rv = tm && tm.verses[v], mv = C.spans[v]; durs.push(rv ? rv.to - rv.from : 0, mv ? mv.t1 - mv.t0 : 0); }
  const mx = Math.max(1, ...durs);
  for (let v = s.a; v <= s.b; v++) {
    const vr = d.v[v - 1], rv = tm && tm.verses[v], mv = C.spans[v], idx = s.words.map((w, k) => w.v === v ? k : -1).filter(k => k >= 0);
    const rd = rv ? rv.to - rv.from : 0, md = mv ? mv.t1 - mv.t0 : 0, diff = rd && md ? Math.round((md - rd) / rd * 100) : null;
    h += `<div style="padding:14px 0"><div class="ar vtext res" style="font-size:calc(24px*var(--qs))">${wordsHTML(s.s, v, vr, { cls: i => 's-' + s.words[idx[i]].st })} <span class="ayn">${AR(v)}</span></div>
    <div class="acts" style="margin-top:6px;justify-content:space-between;align-items:flex-end"><div class="acts" style="margin:0;gap:4px 18px">${rv ? `<button class="link" data-act="crec" data-v="${v}">${esc(reciter(rid).name.split(' ').slice(-1)[0])} ▸</button>` : ''}${mv && C.url ? `<button class="link" data-act="cmy" data-v="${v}">Mine ▸</button>` : ''}${rv && mv && C.url ? `<button class="link" data-act="cab" data-v="${v}">Both ▸</button>` : ''}</div>
    <div class="pace">${rd ? `<span>${esc(reciter(rid).name.split(' ').slice(-1)[0])} ${(rd / 1000).toFixed(1)} s</span><i style="width:${rd / mx * 100}%;background:var(--learn)"></i>` : ''}${md ? `<span>You ${(md / 1000).toFixed(1)} s${diff != null ? ` · ${Math.abs(diff)}% ${diff > 0 ? 'slower' : 'faster'}` : ''}</span><i style="width:${md / mx * 100}%;background:var(--fading)"></i>` : '<span>not recited</span>'}</div></div></div>`;
  }
  view().innerHTML = h + '</div>';
  drawWave();
}
async function decodePeaks(url) {
  const buf = await (await fetch(url)).arrayBuffer();
  const ac = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 2, 44100);
  const ab = await ac.decodeAudioData(buf);
  const ch = ab.getChannelData(0), N = 600, step = Math.max(1, Math.floor(ch.length / N)), peaks = [];
  for (let i = 0; i < N; i++) { let m = 0; for (let k = i * step; k < Math.min(ch.length, (i + 1) * step); k++) m = Math.max(m, Math.abs(ch[k])); peaks.push(m); }
  const mx = Math.max(0.01, ...peaks);
  return { peaks: peaks.map(p => p / mx), dur: ab.duration };
}
function drawWave(t) {
  const C = R.cmp, c = $('#wavec'); if (!C || !c || !C.peaks) return;
  const W = c.clientWidth, Hh = c.clientHeight, dpr = devicePixelRatio || 1; c.width = W * dpr; c.height = Hh * dpr;
  const g = c.getContext('2d'); g.scale(dpr, dpr);
  const css = getComputedStyle(document.documentElement), ink = css.getPropertyValue('--ink').trim(), rev = css.getPropertyValue('--revive').trim(), fad = css.getPropertyValue('--fading').trim();
  const P = C.peaks, bw = W / P.length, dur = (C.durS || C.sess.dur / 1000) * 1000;
  P.forEach((p, i) => { const x = i * bw, hh = Math.max(1, p * (Hh - 16)); g.fillStyle = t != null && i / P.length <= t / dur ? fad : ink; g.globalAlpha = t != null && i / P.length <= t / dur ? .9 : .45; g.fillRect(x, (Hh - hh) / 2, Math.max(1, bw - 1), hh); });
  g.globalAlpha = 1;
  for (const v in C.spans) { const x = C.spans[v].t0 / dur * W; g.fillStyle = ink; g.globalAlpha = .5; g.fillRect(x, 0, 1, Hh); }
  g.globalAlpha = 1; g.fillStyle = rev;
  for (const w of C.sess.words) if ((w.st === 'wrong' || w.st === 'skipped') && w.t != null) g.fillRect(w.t / dur * W - 1, Hh - 10, 3, 10);
}
addEventListener('resize', () => drawWave());

/* ---------- LISTEN AND REPEAT ---------- */
export async function startShadow(rng, o = {}) {
  await stopAll();
  const eng = SpeechEngine.available() ? S.set.eng : 'quran';
  const { d } = await buildWords(rng);
  const sh = R.sh = { ...rng, d, eng, v: rng.a, phase: 'prep', tries: 0, res: {}, msg: 'Getting the microphone…', learn: !!o.learn };
  R.mode = 'shadow'; R.rng = rng; if (!isTab()) H.nav('recite'); renderShadow(); scrollTo(0, 0);
  try { sh.stream = await mic(); } catch (e) { sh.msg = micError(e); return renderShadow(); }
  if (eng === 'quran' && !modelLoaded(S.set.model)) { try { await loadModel(S.set.model, p => { sh.msg = progressText(p); paintShadowMsg(); }); } catch (e) { sh.msg = 'The Quran model could not load.'; return renderShadow(); } }
  sh.clock = new Clock();
  sink = {
    interim: t => { if (R.sh !== sh || sh.phase !== 'you') return; sh.tr.interim(t, sh.clock.now()); paintShadow(); },
    final: alts => { if (R.sh !== sh || sh.phase !== 'you') return; sh.tr.final(alts, sh.clock.now()); paintShadow(); if (sh.tr.done()) verseDone(); },
    error: m => { sh.msg = m; paintShadowMsg(); }, state: () => {}, progress: p => { sh.msg = progressText(p); paintShadowMsg(); },
  };
  sh.engine = makeEngine(eng, sh.clock);
  await sh.engine.start(sh.stream);
  sh.engine.pause();
  playShadowVerse();
}
async function playShadowVerse() {
  const sh = R.sh; if (!sh) return;
  sh.phase = 'listen'; sh.msg = ''; sh.tr = null; renderShadow();
  sh.engine && sh.engine.pause();
  const ok = await Player.verse(sh.s, sh.v, { rid: S.set.rid, rate: S.set.rate });
  if (R.sh !== sh || ok === false && Player.job) return;
  const vr = sh.d.v[sh.v - 1];
  sh.tr = new Tracker(vr.w.map((w, i) => ({ n: normWord(w), raw: w, v: sh.v, i })), { level: S.set.level, aliases: S.alias, relocate: false });
  sh.phase = 'you'; renderShadow();
  setTimeout(() => { if (R.sh === sh && sh.phase === 'you') sh.engine.resume(); }, 250);
}
function verseDone() {
  const sh = R.sh; if (!sh || sh.phase !== 'you') return;
  sh.tr.finish(); const sm = sh.tr.summary(); sh.engine.pause(); sh.phase = 'judged';
  const clean = sm.wrong + sm.skipped === 0;
  sh.tries++;
  if (clean || sh.tries >= 3) { sh.res[sh.v] = clean ? (sh.tries === 1 ? 'clean' : 'after ' + sh.tries) : 'needs work'; paintShadow(clean ? 'Clean.' : 'Moving on, mark it for practice.'); setTimeout(() => nextShadow(), 900); }
  else { paintShadow(`${plural(sm.wrong + sm.skipped, 'slip')}. Listen once more.`); setTimeout(() => { if (R.sh === sh) playShadowVerse(); }, 1300); }
}
function nextShadow() {
  const sh = R.sh; if (!sh) return;
  if (sh.v < sh.b) { sh.v++; sh.tries = 0; playShadowVerse(); }
  else { sh.phase = 'done'; sh.engine && sh.engine.stop(); releaseMic(); renderShadow(); }
}
function renderShadow() {
  const sh = R.sh; if (!sh) return;
  const done = sh.phase === 'done';
  skyHead(`<div class="acts" style="margin:0 0 12px"><button class="link" data-act="shstop">← Stop</button></div>
    <h1 class="statement st2">${done ? 'Listen and repeat: done.' : sh.phase === 'listen' ? 'Listen…' : sh.phase === 'you' ? 'Your turn.' : sh.phase === 'judged' ? 'Checking…' : 'Getting ready'}</h1>
    <p class="sub">${esc(sname(sh.s))} · verse ${sh.v} of ${sh.a}–${sh.b} · ${esc(reciter(S.set.rid).qdc ? reciter(S.set.rid).name : 'Yasser al-Dosari')}</p><p class="sub" id="shmsg">${esc(sh.msg || '')}</p>`);
  if (done) {
    const vs = Object.keys(sh.res);
    view().innerHTML = `<div class="sec rows">${vs.map(v => `<div class="item"><div class="t">Verse ${v}</div><div class="m">${esc(sh.res[v])}</div></div>`).join('')}</div>
    <div class="acts">${sh.learn ? `<button class="btn pri" data-act="shlearn">Add verses ${sh.a}–${sh.b} as learning</button>` : ''}<button class="btn ${sh.learn ? '' : 'pri'}" data-act="shmem">Now recite them from memory</button><button class="btn" data-act="shagain">Again</button></div>`;
    return;
  }
  const vr = sh.d.v[sh.v - 1];
  view().innerHTML = `<div class="live" id="shbox"><div class="verse"><div class="ar vtext" style="font-size:calc(34px*var(--qs))">${wordsHTML(sh.s, sh.v, vr, { attrs: i => `data-k="${i}"`, cls: () => sh.phase === 'you' || sh.phase === 'judged' ? 's-pending' : '' })} <span class="ayn">${AR(sh.v)}</span></div>${translations(vr)}</div></div>
  <div class="bar"><div class="acts" style="margin:0;gap:8px 16px"><button class="link" data-act="shreplay">Hear it again</button><button class="link" data-act="shskip">Skip verse</button></div><span class="sm muted">${sh.phase === 'you' ? '<i class="dot"></i>Listening to you' : ''}</span></div>`;
  paintShadow();
}
function paintShadow(msg) {
  const sh = R.sh; if (!sh) return;
  if (msg) { sh.msg = msg; paintShadowMsg(); }
  if (!sh.tr) return;
  view().querySelectorAll('#shbox [data-k]').forEach((el, k) => { const st = sh.tr.status[k], tent = sh.tr.tentative.has(k); el.className = 'wd s-' + (tent && st !== 'correct' ? 'tent' : st) + (k === sh.tr.pos ? ' cur' : ''); });
}
function paintShadowMsg() { const m = $('#shmsg'); if (m && R.sh) m.textContent = R.sh.msg || ''; }

/* ---------- DRILLS (self-check, quizzes, learn) ---------- */
const DR = { hint: 'hidden', rev: new Set(), vs: {}, quiz: null, score: [0, 0], cnt: {}, stats: { n: 0, mist: 0 } };
async function startDrill(kind, rng) {
  await stopAll();
  R.rng = rng; R.d = kind; DR.score = [0, 0]; DR.quiz = null; DR.rev = new Set(); DR.vs = {}; DR.cnt = {}; DR.stats = { n: 0, mist: 0 };
  R.mode = 'drill'; if (!isTab()) H.nav('recite');
  if (kind === 'next' || kind === 'gap') { await txt(rng.s); newQuiz(); }
  else if (kind === 'order') { await txt(rng.s); newOrder(); }
  else renderDrill();
  scrollTo(0, 0);
}
const DNAME = { review: 'Self-check', next: 'What comes next', gap: 'Fill the gap', order: 'Order the verses', learn: 'Learn new verses' };
function drillSky(extra = '') { const r = R.rng; skyHead(`<div class="acts" style="margin:0 0 12px;justify-content:space-between"><button class="link" data-act="home">← Recite</button>${extra}</div><h1 class="statement st2">${DNAME[R.d]}</h1><p class="sub">${esc(sname(r.s))} <span class="kufi">${esc(META[r.s - 1].ar)}</span> · verses ${r.a}–${r.b}</p>`); }
async function renderDrill() {
  const r = R.rng, d = await txt(r.s), el = view();
  if (R.d === 'review') {
    drillSky();
    let h = `<div class="sec" style="padding-top:18px"><div class="seg" role="group">${[['hidden', 'Hidden'], ['letters', 'First letters'], ['word', 'First word'], ['full', 'Full text']].map(([k, l]) => `<button data-act="hint" data-k="${k}" aria-pressed="${DR.hint === k}">${l}</button>`).join('')}</div><p class="muted sm" style="margin:6px 0 4px">Recite a verse, tap it to check, then say how it went.</p>`;
    for (let v = r.a; v <= r.b; v++) {
      const vr = d.v[v - 1], shown = DR.hint === 'full' || DR.rev.has(v), vs = DR.vs[v] || 0; let body;
      if (shown) body = `<div class="ar vtext">${wordsHTML(r.s, v, vr)} <span class="ayn" style="--c:${colOf(rec(r.s, v))}">${AR(v)}</span></div>`;
      else if (DR.hint === 'letters') body = `<div class="ar vtext hint muted">${vr.w.map(w => esc((w.replace(DIA, '')[0] || '') + '…')).join(' ')} <span class="ayn">${AR(v)}</span></div>`;
      else if (DR.hint === 'word') body = `<div class="ar vtext">${esc(vr.w[0])} <span class="muted">…</span> <span class="ayn">${AR(v)}</span></div>`;
      else body = `<div class="hidebar">${vr.w.map(w => `<i style="width:${Math.min(84, 14 + w.replace(DIA, '').length * 9)}px"></i>`).join('')}<span class="ayn" style="font-size:26px">${AR(v)}</span></div><div class="xs muted">tap to reveal</div>`;
      h += `<div class="verse" role="button" tabindex="0" data-act="reveal" data-v="${v}">${body}<div class="vstate">${['Fluent', 'Hesitated', 'Mistake'].map((l, i) => `<button data-act="vs" data-i="${i}" aria-pressed="${vs === i}">${l}</button>`).join('')}</div></div>`;
    }
    const r0 = rec(r.s, r.a) || rec(r.s, r.b);
    h += `<div class="rate"><div class="sech" style="margin:0"><b>How did this portion go?</b><button class="link" data-act="revealall">Reveal all</button></div><div class="g">${[['Again', 1, 'var(--revive)'], ['Hard', 2, 'var(--weak)'], ['Good', 3, 'var(--strong)'], ['Easy', 4, 'var(--learn)']].map(([l, g, c]) => `<button data-act="grade" data-g="${g}" style="background:${c}">${l}<small>next ${preview(r0, g)}</small></button>`).join('')}</div></div></div>`;
    el.innerHTML = h;
  } else if (R.d === 'learn') {
    drillSky(); const goal = S.set.reps || 10;
    let h = `<div class="sec" style="padding-top:18px"><p class="muted sm">Listen, read each verse ${goal} times tapping the ring, then close your eyes and recite it.</p>`;
    for (let v = r.a; v <= r.b; v++) {
      const vr = d.v[v - 1], c = DR.cnt[v] || 0, rr = rec(r.s, v);
      h += `<div class="verse"><div class="ar vtext">${wordsHTML(r.s, v, vr)} <span class="ayn">${AR(v)}</span></div>${translations(vr)}
      <button class="counter" style="--p:${Math.min(100, c / goal * 100)}" data-act="cnt" data-v="${v}" aria-label="Count a repetition of verse ${v}"><b>${c}</b><span>of ${goal}</span></button>
      <div class="acts" style="justify-content:center;margin-top:0;gap:6px 22px"><button class="link" data-act="lnhear" data-v="${v}">Listen</button>${rr && rr.st ? `<span class="sm" style="color:${colOf(rr)};font-weight:600">${CATNAME[catOf(rr)]}</span>` : `<button class="btn sm pri" data-act="learned" data-v="${v}">I can recite it</button>`}</div></div>`;
    }
    el.innerHTML = h + '</div>';
  } else if (R.d === 'next' || R.d === 'gap') renderQuiz();
  else if (R.d === 'order') renderOrder();
}
function applyGrade(g) {
  const r = R.rng; let n = 0, mist = 0; const arr = ensure(r.s), t = TODAY();
  for (let v = r.a; v <= r.b; v++) { let x = arr[v - 1]; if (!x) { if (g < 3 && !DR.vs[v]) continue; x = arr[v - 1] = { st: 1, s: 1, d: 5, l: t, lp: 0, rp: 0, mk: 0 }; } const st = DR.vs[v] || 0, gg = st === 2 ? 1 : st === 1 ? Math.min(2, g) : g; if (st === 2) { x.mk++; mist++; } rate(x, gg, t); n++; }
  touch(); logAdd(0, n); logAdd(2, mist);
  toast(`${plural(n, 'verse')} updated`); R.mode = 'home'; H.render();
}
async function newQuiz() {
  const r = R.rng, d = await txt(r.s), sm = await sim(), n = META[r.s - 1].v;
  const vt = (dd, v) => verseText(dd.v[v - 1]);
  if (R.d === 'next') {
    const cand = []; for (let v = r.a; v <= Math.min(r.b, n - 1); v++) cand.push(v);
    if (!cand.length) { DR.quiz = { err: 'Pick at least two verses for this quiz.' }; return renderDrill(); }
    const v = rnd(cand), ans = v + 1, cut = a => { const w = a.split(' '); return w.slice(0, 7).join(' ') + (w.length > 7 ? ' …' : ''); };
    const pool = [...(sm[r.s + ':' + ans] || []), ...(sm[r.s + ':' + v] || [])].map(([x]) => x.split(':').map(Number)).filter(([ss, vv]) => !(ss === r.s && vv === ans));
    const others = {}; for (const ss of [...new Set(pool.map(x => x[0]))].slice(0, 4)) others[ss] = await txt(ss).catch(() => null);
    for (const vv of shuffle([...Array(n).keys()].map(i => i + 1))) if (vv !== ans) pool.push([r.s, vv]);
    const opts = [{ k: ans, t: cut(vt(d, ans)), ok: 1 }], seen = new Set([normAr(opts[0].t)]);
    for (const [ss, vv] of pool) { if (opts.length >= 4) break; const dd = ss === r.s ? d : others[ss]; if (!dd) continue; const t = cut(vt(dd, vv)), k = normAr(t); if (seen.has(k)) continue; seen.add(k); opts.push({ k: ss + ':' + vv, t, ok: 0 }); }
    DR.quiz = { v, q: d.v[v - 1], opts: shuffle(opts), pick: null };
  } else {
    const vs = []; for (let v = r.a; v <= r.b; v++) vs.push(v);
    const v = rnd(vs), ws = d.v[v - 1].w, idx = ws.map((w, i) => [w, i]).filter(([w]) => w.replace(DIA, '').length >= 3);
    if (!idx.length) { DR.quiz = { err: 'These verses are too short. Try a longer range.' }; return renderDrill(); }
    const [ans, ai] = rnd(idx), pool = [];
    for (const [x] of (sm[r.s + ':' + v] || []).slice(0, 4)) { const [ss, vv] = x.split(':').map(Number); const dd = await txt(ss).catch(() => null); if (dd) pool.push(...dd.v[vv - 1].w); }
    for (let k = 0; k < 40; k++) pool.push(...d.v[Math.floor(Math.random() * n)].w);
    const L = ans.replace(DIA, '').length, opts = [{ t: ans, ok: 1 }], seen = new Set([normAr(ans)]);
    for (const w of shuffle(pool).sort((a, b) => Math.abs(a.replace(DIA, '').length - L) - Math.abs(b.replace(DIA, '').length - L))) { if (opts.length >= 4) break; const k = normAr(w); if (k.length < 2 || seen.has(k)) continue; seen.add(k); opts.push({ t: w, ok: 0 }); }
    DR.quiz = { v, ws, ai, opts: shuffle(opts), pick: null };
  }
  renderDrill();
}
function renderQuiz() {
  const Q = DR.quiz, r = R.rng; drillSky(`<span class="sm" style="color:var(--smut)">${DR.score[0]} of ${DR.score[1]} right</span>`);
  if (!Q) { view().innerHTML = '<p class="empty">Loading…</p>'; return; }
  if (Q.err) { view().innerHTML = `<p class="empty">${esc(Q.err)}</p>`; return; }
  let h = '<div class="sec" style="padding-top:20px">';
  if (R.d === 'next') h += `<div class="ar vtext">${wordsHTML(r.s, Q.v, Q.q)} <span class="ayn">${AR(Q.v)}</span></div><p class="muted sm">Which verse follows?</p>`;
  else h += `<div class="ar vtext">${Q.ws.map((w, i) => i === Q.ai ? (Q.pick !== null ? `<span class="${Q.opts[Q.pick].ok ? 'tj madd2' : ''}" style="color:${Q.opts[Q.pick].ok ? 'var(--strong)' : 'var(--revive)'}">${esc(w)}</span>` : '<span style="display:inline-block;min-width:3em;border-bottom:2px dashed var(--ink)">&nbsp;</span>') : esc(w)).join(' ')} <span class="ayn">${AR(Q.v)}</span></div><p class="muted sm">Which word belongs in the gap?</p>`;
  h += `<div>${Q.opts.map((o, i) => `<button class="opt ar${Q.pick !== null && o.ok ? ' good' : ''}${Q.pick === i && !o.ok ? ' bad' : ''}" data-act="qpick" data-i="${i}" ${Q.pick !== null ? 'disabled' : ''}>${Q.pick !== null && !o.ok && o.k ? `<small>${esc(String(o.k))}</small>` : ''}${esc(o.t)}</button>`).join('')}</div>`;
  if (Q.pick !== null) h += `<div class="acts" style="justify-content:space-between"><b style="color:${Q.opts[Q.pick].ok ? 'var(--strong)' : 'var(--revive)'}">${Q.opts[Q.pick].ok ? 'Correct.' : 'Not quite. The right one is highlighted.'}</b><button class="btn pri" data-act="qnext">Next</button></div>`;
  view().innerHTML = h + '</div>';
}
async function newOrder() {
  const r = R.rng, len = Math.min(5, r.b - r.a + 1);
  if (len < 2) { DR.quiz = { err: 'Pick at least two verses.' }; return renderOrder(); }
  const st = r.a + Math.floor(Math.random() * (r.b - r.a + 2 - len)), items = []; for (let v = st; v < st + len; v++) items.push(v);
  DR.quiz = { items, sh: shuffle(items), next: 0, miss: 0, bad: null }; renderOrder();
}
function renderOrder() {
  const Q = DR.quiz, r = R.rng; drillSky(`<span class="sm" style="color:var(--smut)">${DR.score[0]} of ${DR.score[1]} sets</span>`);
  if (!Q) return; if (Q.err) { view().innerHTML = `<p class="empty">${esc(Q.err)}</p>`; return; }
  txt(r.s).then(D => {
    let h = `<div class="sec" style="padding-top:20px"><p class="muted sm">Tap verse ${Q.items[0]} first, then the one after it.</p><div>${Q.sh.map(v => { const done = Q.items.indexOf(v) < Q.next; return `<button class="opt ar${done ? ' good' : ''}${Q.bad === v ? ' shake' : ''}" data-act="otap" data-v="${v}" ${done ? 'disabled' : ''}>${done ? `<span class="ayn" style="--c:var(--strong)">${AR(v)}</span> ` : ''}${esc(verseText(D.v[v - 1]))}</button>`; }).join('')}</div>`;
    if (Q.next >= Q.items.length) h += `<div class="acts" style="justify-content:space-between"><b style="color:${Q.miss ? 'var(--weak)' : 'var(--strong)'}">${Q.miss ? plural(Q.miss, 'wrong tap') : 'Perfect order.'}</b><button class="btn pri" data-act="onext">Next set</button></div>`;
    view().innerHTML = h + '</div>';
  });
}

/* ---------- RECITE HOME ---------- */
export async function renderRecite() {
  if (R.mode === 'live' && R.live) return renderLive();
  if (R.mode === 'result' && R.res) return renderResult();
  if (R.mode === 'compare' && R.cmp) return renderCompare();
  if (R.mode === 'shadow' && R.sh) return renderShadow();
  if (R.mode === 'drill' && R.d) return renderDrill();
  R.mode = 'home';
  const r = defRange(), m = META[r.s - 1], st = S.set;
  skyHead(`<h1 class="statement st2">Recite</h1><p class="sub">The app follows you word by word, like a teacher. Mistakes are flagged gently: a word only counts as missed once you have clearly moved past it.</p>`, { land: 1, lh: 80 });
  const modelState = modelLoaded(st.model) ? 'ready' : 'downloads about 100 to 160 MB once';
  let h = `${inClaudeApp ? '<div class="sec" style="padding-top:20px"><p class="warnline">This browser cannot use the microphone. To recite, open <b>light-re.github.io/quran-recitation-tracker</b> in Chrome or Edge.</p></div>' : ''}<div class="sec" style="padding-top:22px"><div class="rpick"><span class="lab">Recite</span>
  <button class="spick" data-act="spick" aria-label="Surah ${esc(m.tr)}, tap to change"><span class="spn">${esc(m.tr)}</span>${CHEV}<span class="spa kufi">${esc(m.ar)}</span></button>
  <div class="vrange"><span>Verses</span><input type="text" id="pa" class="vnum" inputmode="numeric" autocomplete="off" value="${r.a}" aria-label="From verse"><span>to</span><input type="text" id="pb" class="vnum" inputmode="numeric" autocomplete="off" value="${r.b}" aria-label="To verse"><span class="muted">of ${m.v} · <span id="vcount">${plural(r.b - r.a + 1, 'verse')}</span></span></div>
  ${stripHTML(r.s, r.a, r.b)}</div>
  <div class="quick"><button class="link" data-act="pq" data-k="due">Most urgent due</button><button class="link" data-act="pq" data-k="weak">Weakest spot</button><button class="link" data-act="pq" data-k="all">Whole surah</button><button class="link" data-act="pq" data-k="known">My known verses</button></div>
  <div class="opts">
   <div><span class="lab">Text while reciting</span><div class="seg">${[['hidden', 'Hidden'], ['first', 'First words'], ['full', 'Visible']].map(([k, l]) => `<button data-act="sset" data-k="vis" data-v="${k}" aria-pressed="${st.vis === k}">${l}</button>`).join('')}</div></div>
   <div><span class="lab">Listening engine</span><div class="seg"><button data-act="sset" data-k="eng" data-v="speech" aria-pressed="${st.eng === 'speech'}">Chrome</button><button data-act="sset" data-k="eng" data-v="quran" aria-pressed="${st.eng === 'quran'}">Quran model</button></div><span class="xs muted">${st.eng === 'quran' ? 'Tarteel\'s Quran model on this device. Words appear each time you pause. ' + modelState[0].toUpperCase() + modelState.slice(1) + '.' : 'Instant, needs internet, general Arabic'}</span></div>
   <div><span class="lab">How strict</span><div class="seg">${[['lenient', 'Lenient'], ['normal', 'Normal'], ['strict', 'Strict']].map(([k, l]) => `<button data-act="sset" data-k="level" data-v="${k}" aria-pressed="${st.level === k}">${l}</button>`).join('')}</div><span class="xs muted">${st.level === 'lenient' ? 'Forgives similar letters and small words' : st.level === 'strict' ? 'Every letter counts, also spelling-level slips' : 'Wrong words, skips, swapped pronouns and prefixes'}</span></div>
   <div><span class="lab">Record my voice</span><div class="seg"><button data-act="sset" data-k="rec" data-v="1" aria-pressed="${!!st.rec}">On</button><button data-act="sset" data-k="rec" data-v="0" aria-pressed="${!st.rec}">Off</button></div><span class="xs muted">Kept on this device only</span></div>
  </div>
  <div class="cta"><button class="micbtn" data-act="go-live" aria-label="Start reciting">${ICON.mic}</button><div><b style="font-size:20px">Start reciting</b><div class="muted sm">${st.vis === 'hidden' ? 'Words appear as you say them. Counts toward your revision.' : st.vis === 'first' ? 'Only each verse\'s first word shows. Counts toward your revision.' : 'Read along. Does not change your schedule.'}</div></div></div></div>
  <div class="sec"><div class="sech"><h2>Other ways to practise</h2></div><div class="rows">
   <button class="mode" data-act="pm" data-m="shadow"><b>Listen and repeat</b><span>The reciter says a verse, you repeat it. A clean repeat moves on.</span></button>
   <button class="mode" data-act="pm" data-m="review"><b>Self-check</b><span>No microphone: hide, recite, reveal, rate yourself.</span></button>
   <button class="mode" data-act="pm" data-m="next"><b>What comes next</b><span>Pick the following verse among look-alikes.</span></button>
   <button class="mode" data-act="pm" data-m="gap"><b>Fill the gap</b><span>One word is missing.</span></button>
   <button class="mode" data-act="pm" data-m="order"><b>Order the verses</b><span>Tap shuffled verses in order.</span></button>
   <button class="mode" data-act="pm" data-m="learn"><b>Learn new verses</b><span>Listen, repeat with a counter, then add them.</span></button>
  </div></div>
  <div class="sec"><div class="sech"><h2>Your recordings</h2><span id="reccount"></span></div><div class="rows" id="reclist"><p class="empty">Loading…</p></div></div>`;
  view().innerHTML = h;
  paintStrip(r.a, r.b); bindStrip((a, b) => setRange(a, b));
  listRecordings();
}
async function listRecordings(all) {
  const el = $('#reclist'); if (!el) return;
  let xs = []; try { xs = (await iall('sess')).sort((a, b) => b.at - a.at); } catch (e) {}
  const c = $('#reccount'); if (c) c.textContent = xs.length ? plural(xs.length, 'session') : '';
  if (!xs.length) { el.innerHTML = '<p class="empty">Your recitations show up here with their score. Open one to listen back and compare it with the reciter.</p>'; return; }
  el.innerHTML = xs.slice(0, all ? 200 : 8).map(x => `<div class="item"><div class="t"><span>${esc(sname(x.s))} ${x.a}–${x.b}</span><span class="kufi">${esc(META[x.s - 1].ar)}</span></div><div class="m">${x.sum.score}% · ${clock(x.dur)} · ${new Date(x.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${new Date(x.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} · ${x.vis === 'full' ? 'reading' : 'from memory'}${x.hasRec ? '' : ' · no audio'}</div><div class="r"><button class="link" data-act="sopen" data-id="${x.id}">Open</button><button class="link" data-act="sdel" data-id="${x.id}" style="color:var(--mut)">Delete</button></div></div>`).join('') + (xs.length > 8 && !all ? `<div class="item"><button class="link" data-act="sall">Show all ${xs.length}</button></div>` : '');
}

/* ---------- events for this tab ---------- */
export async function handle(A, b, e) {
  const s = +b.dataset.s, v = +b.dataset.v;
  switch (A) {
    case 'spick': pickSurah({ current: defRange().s, title: 'Recite which surah?', onPick: x => { R.rng = x.a ? x : rangeFor(x.s); renderRecite(); } }); return true;
    case 'go-live': { const r = readRange(); R.queue = []; R.qi = 0; startLive(r); return true; }
    case 'pq': { const r = readRange(), k = b.dataset.k, n = META[r.s - 1].v;
      if (k === 'all') R.rng = { s: r.s, a: 1, b: n };
      else if (k === 'due') { const c = chunks()[0]; if (!c) { toast('Nothing is due right now'); return true; } R.rng = { s: c.s, a: c.a, b: c.b }; }
      else if (k === 'known') { const ks = (S.v[r.s] || []).map((x, i) => x && x.st ? i + 1 : 0).filter(Boolean); if (!ks.length) { toast('No known verses in this surah yet'); return true; } R.rng = { s: r.s, a: ks[0], b: ks[ks.length - 1] }; }
      else { const c = chunks().filter(c => c.s === r.s)[0]; if (c) R.rng = { s: r.s, a: c.a, b: c.b }; else toast('Nothing weak in this surah right now'); }
      renderRecite(); return true; }
    case 'pm': { const r = readRange(), m = b.dataset.m; if (m === 'shadow') startShadow(r); else startDrill(m, r); return true; }
    case 'lstop': await stopAll(); R.mode = 'home'; renderRecite(); return true;
    case 'lfinish': finishLive(); return true;
    case 'lpause': if (R.live) pauseLive(R.live.state !== 'paused'); return true;
    case 'lpeek': { const L = R.live; if (!L) return true; L.tracker.peek(L.tracker.pos); L.tracker.pos = Math.min(L.W.length, L.tracker.pos + 1); paintWords(); return true; }
    case 'lhear': { const L = R.live; if (!L || !L.engine) return true; const v0 = L.W[Math.min(L.tracker.pos, L.W.length - 1)].v; await pauseLive(true); await Player.verse(L.s, v0, { rid: S.set.rid, rate: S.set.rate }); if (R.live === L) pauseLive(false); return true; }
    case 'rword': wordSheet(+b.dataset.k); return true;
    case 'whear': { const w = R.res.sess.words[+b.dataset.k]; playOnce(wordAudioUrl(R.res.sess.s, w.v, w.i + 1)); return true; }
    case 'wmine': { const r = R.res, k = +b.dataset.k, w = r.sess.words[k], t = w.t != null ? w.t : nearT(r.sess, k); if (r.url && t != null) playMine(r.url, Math.max(0, t - 450), t + 1300); return true; }
    case 'waccept': { const r = R.res, k = +b.dataset.k; r.tracker.words[k] && (r.tracker.heard[k] = r.sess.words[k].h, r.tracker.accept(k)); r.sess.words[k].st = 'correct'; touch(); closeSheet(true); renderResult(); toast('Counted as right. The app will accept that next time.'); iput('sess', r.sess.id, r.sess).catch(() => {}); return true; }
    case 'wwrong': { const r = R.res, k = +b.dataset.k; r.sess.words[k].st = 'wrong'; closeSheet(true); renderResult(); iput('sess', r.sess.id, r.sess).catch(() => {}); return true; }
    case 'rdone': commitResult(); R.res = null; R.queue = []; R.mode = 'home'; H.render(); return true;
    case 'ragain': { const s0 = R.res.sess; commitResult(); startLive({ s: s0.s, a: s0.a, b: s0.b }, { vis: s0.vis }); return true; }
    case 'rnext': { commitResult(); R.qi++; const c = R.queue[R.qi]; startLive({ s: c.s, a: c.a, b: c.b }, { vis: 'hidden' }); return true; }
    case 'rcompare': openCompare(R.res.sess.id); return true;
    case 'sopen': openCompare(b.dataset.id); return true;
    case 'sdel': { await idel('sess', b.dataset.id).catch(() => {}); await idel('recs', b.dataset.id).catch(() => {}); listRecordings(); return true; }
    case 'sall': listRecordings(true); return true;
    case 'cback': stopMine(); Player.stop(); if (R.res && R.cmp && R.res.sess.id === R.cmp.sess.id) { R.mode = 'result'; R.cmp = null; renderResult(); } else { R.cmp = null; R.mode = 'home'; renderRecite(); } return true;
    case 'crec': { const C = R.cmp; stopMine(); await Player.verse(C.sess.s, v, { rid: C.rid, rate: 1 }); return true; }
    case 'cmy': { const C = R.cmp, sp = C.spans[v]; if (sp) playMine(C.url, sp.t0, sp.t1); return true; }
    case 'cab': { const C = R.cmp, sp = C.spans[v]; stopMine(); const ok = await Player.verse(C.sess.s, v, { rid: C.rid, rate: 1 }); if (ok && sp && R.cmp === C) await playMine(C.url, sp.t0, sp.t1); return true; }
    case 'calt': { const C = R.cmp; C.alt = (C.alt || 0) + 1; const tok = C.alt; for (let x = C.sess.a; x <= C.sess.b; x++) { if (R.cmp !== C || C.alt !== tok) break; const sp = C.spans[x]; if (!sp) continue; const ok = await Player.verse(C.sess.s, x, { rid: C.rid, rate: 1 }); if (!ok || R.cmp !== C || C.alt !== tok) break; await playMine(C.url, sp.t0, sp.t1); } return true; }
    case 'cmine': { const C = R.cmp; C.alt = 0; playMine(C.url, 0, null); animWave(); return true; }
    case 'cstop': if (R.cmp) R.cmp.alt = 0; stopMine(); Player.stop(); return true;
    case 'cseek': { const C = R.cmp, c = $('#wavec'); if (!C || !c || !C.url) return true; const rect = c.getBoundingClientRect(), f = (e.clientX - rect.left) / rect.width, dur = (C.durS || C.sess.dur / 1000) * 1000; C.alt = 0; playMine(C.url, f * dur, null); animWave(); return true; }
    case 'shstop': await stopAll(); R.sh = null; R.mode = 'home'; renderRecite(); return true;
    case 'shreplay': if (R.sh) { R.sh.tries = Math.max(0, R.sh.tries - 1); playShadowVerse(); } return true;
    case 'shskip': if (R.sh) { R.sh.res[R.sh.v] = 'skipped'; Player.stop(); nextShadow(); } return true;
    case 'shlearn': { const sh = R.sh; for (let x = sh.a; x <= sh.b; x++) if (!rec(sh.s, x)) mark(sh.s, x, x, 'learn'); logAdd(1, sh.b - sh.a + 1); toast('Added. They come back tomorrow.'); return true; }
    case 'shmem': { const sh = R.sh; startLive({ s: sh.s, a: sh.a, b: sh.b }, { vis: 'hidden' }); return true; }
    case 'shagain': { const sh = R.sh; startShadow({ s: sh.s, a: sh.a, b: sh.b }, { learn: sh.learn }); return true; }
    case 'home': await stopAll(); R.mode = 'home'; R.d = null; renderRecite(); scrollTo(0, 0); return true;
    case 'hint': DR.hint = b.dataset.k; renderDrill(); return true;
    case 'reveal': if (e.target.closest('.vstate')) return true; DR.rev.has(v) ? DR.rev.delete(v) : DR.rev.add(v); renderDrill(); return true;
    case 'vs': { const vv = +b.closest('.verse').dataset.v; DR.vs[vv] = +b.dataset.i; DR.rev.add(vv); renderDrill(); return true; }
    case 'revealall': for (let x = R.rng.a; x <= R.rng.b; x++) DR.rev.add(x); renderDrill(); return true;
    case 'grade': applyGrade(+b.dataset.g); return true;
    case 'qpick': { const Q = DR.quiz; if (Q.pick !== null) return true; Q.pick = +b.dataset.i; DR.score[1]++; if (Q.opts[Q.pick].ok) DR.score[0]++; else { const x = rec(R.rng.s, R.d === 'next' ? Q.v + 1 : Q.v); if (x) { x.mk++; touch(); } logAdd(2, 1); } logAdd(0, 1); renderQuiz(); return true; }
    case 'qnext': DR.quiz = null; renderQuiz(); newQuiz(); return true;
    case 'otap': { const Q = DR.quiz; if (v === Q.items[Q.next]) { Q.next++; Q.bad = null; if (Q.next >= Q.items.length) { DR.score[1]++; if (!Q.miss) DR.score[0]++; logAdd(0, Q.items.length); } } else { Q.miss++; Q.bad = v; } renderOrder(); return true; }
    case 'onext': newOrder(); return true;
    case 'cnt': DR.cnt[v] = (DR.cnt[v] || 0) + 1; if (DR.cnt[v] === (S.set.reps || 10)) toast('Now close your eyes and recite it'); renderDrill(); return true;
    case 'lnhear': Player.verse(R.rng.s, v, { rid: S.set.rid, rate: S.set.rate }); return true;
    case 'learned': mark(R.rng.s, v, v, 'learn'); logAdd(1, 1); toast('Added. It comes back tomorrow'); renderDrill(); return true;
  }
  return false;
}
function animWave() { const C = R.cmp; if (!C || !mineEl) return; const f = () => { if (R.cmp !== C) return; drawWave(mineEl.currentTime * 1000); if (!mineEl.paused) requestAnimationFrame(f); }; requestAnimationFrame(f); }
export function startQueue(list) { R.queue = list.map(c => ({ s: c.s, a: c.a, b: c.b })); R.qi = 0; startLive(R.queue[0], { vis: 'hidden' }); }
export { startDrill };
