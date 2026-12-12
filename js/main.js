/* App shell: routing, Today, Mushaf, Progress, More, the mini player. */
import { $, esc, AR, S, META, loadMeta, loadState, txt, txtNow, sim, sname, plural, mins, clock, fmtDay, fmtDue, dateOf, TODAY, pad3, toast, touch, saveNow,
  serialize, replaceState, resetState, iall, idel, CITIES, rec, ensure, Rv, dueDay, isDue, catOf, CATCOL, CATNAME, colOf, strCol, mark, logAdd, dayLog, streak, bestStreak,
  chunks, plan, totals, target, nextNew, surahStats, meter, surahKind, computeSky, SKY, hm, leftTxt, juzData, skyHead, prayerBar, JUZSTART, fillTajweed, verseText } from './core.js';
import { Player, RECITERS, reciter, timings, playOnce, wordAudioUrl } from './audio.js';
import { R, initRecite, renderRecite, handle as reciteHandle, startLive, startShadow, startQueue, startDrill, commitResult, stopAll } from './recite.js';
import { loadModel, modelLoaded, MODELS, hasGPU, setDevicePref, speed } from './engines.js';
import { wordsHTML, ayahBtn, translations, openSheet, closeSheet, sheetOpen, ICON, TJ, tjHTML } from './ui.js';

/* ---------- routing ---------- */
const TABS = ['today', 'mushaf', 'recite', 'progress', 'more'];
let TAB = 'today';
function go(t) {
  if (!TABS.includes(t)) t = 'today';
  if (TAB === 'recite' && t !== 'recite' && R.mode === 'result') commitResult();
  if (t !== 'mushaf') M.bulk = 0;
  TAB = t;
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('on', v.id === 'v-' + t));
  document.querySelectorAll('#tabs a').forEach(a => a.setAttribute('aria-current', a.dataset.tab === t ? 'page' : 'false'));
  $('#selbar').hidden = !(t === 'mushaf' && M.sel);
  render();
}
addEventListener('hashchange', () => { const h = location.hash.slice(1); if (h !== TAB) go(h); });
const nav = t => { if (location.hash.slice(1) !== t) location.hash = t; else go(t); };
function render() {
  if (!META.length) return;
  computeSky();
  ({ today: rToday, mushaf: rMushaf, recite: renderRecite, progress: rProgress, more: rMore })[TAB]();
}
const applySize = () => document.documentElement.style.setProperty('--qs', S.set.size || 1);
initRecite({ nav, render: () => render() });

/* ---------- TODAY ---------- */
function chunkRow(c) {
  const m = META[c.s - 1];
  const why = [c.kind === 'revive' ? 'needs revival' : c.kind === 'new' ? 'consolidate' : 'due', c.rp ? 'revised ' + fmtDay(c.last) : 'not revised here yet', c.lp ? plural(c.lp, 'slip') : '', Math.round(c.min * 100) + '%', mins(c.sec)].filter(Boolean).join(' · ');
  return `<div class="item"><div class="t"><span class="nw"><span class="sw" style="background:${c.kind === 'new' ? 'var(--learn)' : strCol(c.min)}"></span>${esc(m.tr)} ${c.a === c.b ? c.a : c.a + '–' + c.b}</span><span class="kufi">${esc(m.ar)}</span></div><div class="m">${esc(why)}</div><div class="r"><button class="link" data-act="crecite" data-s="${c.s}" data-a="${c.a}" data-b="${c.b}">Recite</button><button class="link" data-act="clisten" data-s="${c.s}" data-a="${c.a}" data-b="${c.b}">Listen</button><button class="link" data-act="cself" data-s="${c.s}" data-a="${c.a}" data-b="${c.b}">Self-check</button></div></div>`;
}
function rToday() {
  const T = totals(), P0 = plan(), t = TODAY(), lg = dayLog(t), d = new Date(), ts = target(), nn = ts ? nextNew(ts) : [], has = T.mem + T.learn;
  const nP = P0.today.length, pct = T.mem / 6236 * 100;
  const statement = !has ? 'Map what you<br>already know.' : nP ? `${nP} ${nP === 1 ? 'portion' : 'portions'}<br><em>to revise.</em>` : lg[0] + lg[1] ? 'Revision done<br><em>for today.</em>' : 'Nothing due.<br><em>Time for new verses.</em>';
  skyHead(`<p class="eyebrow">${esc(d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }))} · ${esc(SKY.next[0].toUpperCase() + SKY.next.slice(1))} in ${leftTxt()}</p><h1 class="statement">${statement}</h1>
    <p class="sub">${!has ? 'Mark the surahs you have memorized, solid or shaky. Then recite to the app every day: it listens, follows you word by word and plans what to revise.' : nP ? `About ${mins(P0.used)}. Recite each portion from memory, weakest first.` : `${lg[0] + lg[1] ? plural(lg[0] + lg[1], 'verse') + ' practised today. ' : ''}Your revision is up to date.`}</p>
    <div class="acts">${nP ? `<button class="btn pri" data-act="startday">${ICON.mic}Start revision</button>` : ''}${!has ? `<button class="btn pri" data-act="setup">Mark what I know</button>` : ''}${ts && nn.length && !nP ? `<button class="btn pri" data-act="learnnew" data-s="${ts}" data-a="${nn[0]}" data-b="${nn[nn.length - 1]}">Learn ${esc(sname(ts))} ${nn[0]}${nn.length > 1 ? '–' + nn[nn.length - 1] : ''}</button>` : ''}<button class="btn" data-act="go" data-t="recite">Recite anything</button></div>
    ${has ? `<div class="facts"><span><b>${streak()}</b>day streak</span><span><b>${T.mem}</b>verses held</span><span><b>${pct > 0 && pct < 1 ? pct.toFixed(1) : Math.round(pct)}%</b>of the Quran</span></div>` : ''}`, { land: 1, lh: has ? 130 : 100 });
  let h = '';
  if (nP) {
    h += `<div class="sec"><div class="sech"><h2>Revise today</h2><span>${plural(P0.today.reduce((n, c) => n + c.b - c.a + 1, 0), 'verse')}</span></div><div class="rows">${P0.today.map(chunkRow).join('')}</div>`;
    if (P0.later.length) h += `<details style="margin-top:14px"><summary class="link" style="cursor:pointer">${plural(P0.later.length, 'more portion')} due</summary><div class="rows">${P0.later.slice(0, 40).map(chunkRow).join('')}</div></details>`;
    h += '</div>';
  }
  h += `<div class="sec"><div class="sech"><h2>New lesson</h2>${ts ? `<span>${esc(sname(ts))}, change in More</span>` : ''}</div>`;
  if (ts && nn.length) h += `<div class="rows"><div class="item"><div class="t"><span>${esc(sname(ts))} ${nn[0]}${nn.length > 1 ? '–' + nn[nn.length - 1] : ''}</span><span class="kufi">${esc(META[ts - 1].ar)}</span></div><div class="m">${plural(nn.length, 'new verse')} · listen and repeat after the reciter until it sticks</div><div class="r"><button class="link" data-act="learnnew" data-s="${ts}" data-a="${nn[0]}" data-b="${nn[nn.length - 1]}">Listen and repeat</button><button class="link" data-act="learncount" data-s="${ts}" data-a="${nn[0]}" data-b="${nn[nn.length - 1]}">Counter</button></div></div></div><div id="newprev" class="ar" style="font-size:calc(24px*var(--qs));padding-top:12px;color:var(--mut)"></div>`;
  else h += `<p class="empty">Choose the surah you are memorizing now in More, or mark a verse as Learning in the Mushaf.</p>`;
  h += '</div>';
  if (!has) h += `<div class="sec"><div class="sech"><h2>How it works</h2></div><div class="rows">${[['Mark what you know', 'Solid, shaky or learning, per surah or verse range. The horizon above grows as you do.'], ['Recite, the app listens', 'Hide the text and recite. Words appear as you say them; wrong or skipped words light up.'], ['Listen back and compare', 'Every recitation is recorded on this device, so you can hear yourself next to Yasser al-Dosari.']].map(x => `<div class="item"><div class="t">${x[0]}</div><div class="m">${x[1]}</div></div>`).join('')}</div></div>`;
  $('#v-today').innerHTML = h;
  if (ts && nn.length) txt(ts).then(dd => { const p = $('#newprev'); if (p) p.textContent = dd.v.slice(nn[0] - 1, nn[nn.length - 1]).map(verseText).join(' ۝ '); }).catch(() => {});
}

/* ---------- MUSHAF ---------- */
const M = { s: 0, q: '', f: 'all', bulk: 0, sel: null, jump: 0 };
function rMushaf() {
  if (M.s) return rReader();
  const q = M.q.trim().toLowerCase();
  skyHead(`<h1 class="statement st2">${M.bulk ? 'Mark what<br><em>you know.</em>' : 'Mushaf'}</h1><p class="sub">${M.bulk ? 'Pick a level for every surah you have memorized. Shaky means memorized but not fluent now: those come first in revision.' : 'Read with tajweed colours, listen to the reciter word by word, mark verses and keep notes.'}</p><div class="acts"><button class="btn ${M.bulk ? 'pri' : ''}" data-act="bulk">${M.bulk ? 'Done' : 'Mark many at once'}</button></div>`, { land: 1, lh: 90 });
  const list = META.filter(m => {
    if (q && !(String(m.n) === q || m.tr.toLowerCase().includes(q) || m.en.toLowerCase().includes(q) || m.ar.includes(M.q.trim()))) return false;
    const c = surahStats(m.n);
    if (M.f === 'mem') return c[2] + c[3] + c[4] + c[5] > 0; if (M.f === 'learn') return c[1] > 0; if (M.f === 'due') return (S.v[m.n] || []).some(r => isDue(r)); if (M.f === 'todo') return c[0] === m.v; return true;
  });
  let h = `<div class="sec" style="padding-top:22px"><input type="search" id="sq" placeholder="Find a surah by name or number" value="${esc(M.q)}"><div class="seg" role="group" aria-label="Filter" style="margin-top:8px">${[['all', 'All'], ['mem', 'Memorized'], ['learn', 'Learning'], ['due', 'Due'], ['todo', 'Not started']].map(([k, l]) => `<button data-act="mf" data-f="${k}" aria-pressed="${M.f === k}">${l}</button>`).join('')}</div>
  <div class="leg">${[5, 4, 3, 2, 1].map(k => `<span><span class="sw" style="background:${CATCOL[k]}"></span>${CATNAME[k]}</span>`).join('')}</div><div class="rows">`;
  let lastJ = 0;
  for (const m of list) {
    const j = m.j[0]; if (!q && M.f === 'all' && j > lastJ) { h += `<div class="pmark" style="border:0">Juz ${j}</div>`; lastJ = j; }
    const c = surahStats(m.n), known = c[2] + c[3] + c[4] + c[5];
    if (M.bulk) { const k = surahKind(m.n); h += `<div class="item" style="grid-template-columns:minmax(0,1fr)"><div class="t"><span class="muted" style="font-variant-numeric:tabular-nums;width:2.2em">${m.n}</span><span>${esc(m.tr)}</span><span class="kufi">${esc(m.ar)}</span></div><div class="seg" role="group" aria-label="Level for ${esc(m.tr)}">${[['none', 'Not yet'], ['learn', 'Learning'], ['shaky', 'Shaky'], ['solid', 'Solid']].map(([kk, l]) => `<button data-act="bk" data-s="${m.n}" data-k="${kk}" aria-pressed="${k === kk}">${l}</button>`).join('')}${k === 'mixed' ? '<span class="muted xs" style="align-self:center">mixed</span>' : ''}</div></div>`; }
    else h += `<button class="item" data-act="open" data-s="${m.n}"><div class="t"><span class="muted" style="font-variant-numeric:tabular-nums;width:2.2em">${m.n}</span><span>${esc(m.tr)}</span></div><div class="m">${esc(m.en)} · ${m.v} verses${known ? ` · ${known} known` : ''}${c[1] ? ` · ${c[1]} learning` : ''}${known + c[1] ? meter(c, m.v) : ''}</div><div class="r"><span class="kufi" style="font-size:24px">${esc(m.ar)}</span></div></button>`;
  }
  h += `</div>${list.length ? '' : '<p class="empty">No surah matches.</p>'}</div>`;
  $('#v-mushaf').innerHTML = h;
}
async function rReader() {
  const s = M.s, m = META[s - 1], c = surahStats(s), known = c[2] + c[3] + c[4] + c[5];
  skyHead(`<div class="acts" style="margin:0 0 14px"><button class="link" data-act="back">← All surahs</button></div><div class="kufi" style="font-size:clamp(46px,11vw,84px);line-height:1.2">${esc(m.ar)}</div><h1 style="font-size:clamp(24px,4.5vw,34px);margin-top:4px">${s}. ${esc(m.tr)} <span style="color:var(--smut);font-weight:500">${esc(m.en)}</span></h1><p class="sub">${m.v} verses · ${m.rev === 'M' ? 'Makki' : 'Madani'} · juz ${[...new Set(m.j)].join(', ')} · ${known} known</p>
    <div class="acts"><button class="btn pri" data-act="mplay" data-s="${s}" data-v="1">${ICON.play}Listen</button><button class="btn" data-act="mrecite" data-s="${s}">${ICON.mic}Recite</button></div>`, {});
  let d;
  try { d = await txt(s); if (S.set.tj) await fillTajweed(s).catch(() => {}); } catch (e) { $('#v-mushaf').innerHTML = '<p class="empty">Could not load this surah. Check your connection.</p>'; return; }
  if (TAB !== 'mushaf' || M.s !== s) return;
  const pj = Player.job, playV = pj && pj.s === s ? pj.v : 0;
  let h = `<div class="rnav"><button class="link" data-act="tj">${S.set.tj ? 'Tajweed on' : 'Tajweed off'}</button>${S.set.tj ? '<button class="link" data-act="tjkey">Colour key</button>' : ''}<button class="link" data-act="selmode">${M.sel ? 'Cancel' : 'Select'}</button><button class="link" data-act="smenu">Mark surah</button><select id="rsel" aria-label="Reciter" style="width:auto;min-height:40px;border:0;font-weight:600">${RECITERS.map(r => `<option value="${r.id}"${r.id === S.set.rid ? ' selected' : ''}>${esc(r.name)}</option>`).join('')}</select></div>
  ${meter(c, m.v)}${d.basmala ? `<div class="ar basm">بِسۡمِ ٱللَّهِ ٱلرَّحۡمَـٰنِ ٱلرَّحِیمِ</div>` : ''}`;
  for (let v = 1; v <= m.v; v++) {
    const i = v - 1, r = rec(s, v), note = S.notes[s + ':' + v], vr = d.v[i];
    if (v > 1 && m.p[i] !== m.p[i - 1]) h += `<div class="pmark">Page ${m.p[i]}${m.j[i] !== m.j[i - 1] ? ' · Juz ' + m.j[i] : ''}${m.q[i] !== m.q[i - 1] ? ' · ۞ new quarter' : ''}</div>`;
    const sel = M.sel && M.sel.a && v >= M.sel.a && v <= (M.sel.b || M.sel.a);
    h += `<div class="verse${sel ? ' sel' : ''}${playV === v ? ' playing' : ''}" id="v-${s}-${v}" data-v="${v}"><div class="ar vtext">${wordsHTML(s, v, vr, { attrs: () => 'data-act="word"' })} ${ayahBtn(s, v, r ? colOf(r) : '')}${m.sj.includes(v) ? ' <span style="color:var(--fading)">۩</span>' : ''}</div>
    ${translations(vr)}
    ${r || note ? `<div class="vmeta">${r ? `<span style="color:${colOf(r)}">${CATNAME[catOf(r)]}${r.st ? ', ' + (dueDay(r) <= TODAY() ? 'due now' : 'next ' + fmtDay(dueDay(r))) : ''}</span>` : ''}${r && r.mk ? `<span>${plural(r.mk, 'mistake')}</span>` : ''}${note && note.f ? '<span>bookmarked</span>' : ''}${note && note.n ? '<span>note</span>' : ''}${note && note.m && note.m.length ? '<span>linked look-alike</span>' : ''}</div>` : ''}</div>`;
  }
  h += `<div class="acts" style="justify-content:space-between;border-top:1px solid var(--line);padding-top:18px">${s > 1 ? `<button class="link" data-act="open" data-s="${s - 1}">← ${esc(sname(s - 1))}</button>` : '<span></span>'}${s < 114 ? `<button class="link" data-act="open" data-s="${s + 1}">${esc(sname(s + 1))} →</button>` : ''}</div>`;
  $('#v-mushaf').innerHTML = h; rSel(); markPlaying();
  if (M.jump) { const t = document.getElementById('v-' + s + '-' + M.jump); M.jump = 0; if (t) t.scrollIntoView({ block: 'center' }); }
}
function rSel() {
  const b = $('#selbar'); if (!(TAB === 'mushaf' && M.s && M.sel)) { b.hidden = true; return; }
  b.hidden = false; const { a, b: bb } = M.sel;
  b.innerHTML = `<div class="in">${!a ? '<span>Tap the first verse number</span>' : !bb ? `<span>From ${a}. Tap the last verse number</span>` : `<b>${a}–${bb}</b>${[['solid', 'Solid'], ['shaky', 'Shaky'], ['learn', 'Learning'], ['none', 'Clear']].map(([k, l]) => `<button data-act="selmark" data-k="${k}">${l}</button>`).join('')}<button data-act="selrec">Recite →</button><button data-act="selplay">Listen</button>`}<button data-act="selmode" aria-label="Cancel selection">✕</button></div>`;
}
const STLIST = [['solid', 'Solid', 'know it well', 'var(--strong)'], ['shaky', 'Shaky', 'needs revival', 'var(--revive)'], ['learn', 'Learning', 'memorizing now', 'var(--learn)'], ['none', 'Not yet', 'not memorized', 'var(--ink)']];
async function verseSheet(s, v) {
  const d = await txt(s), m = META[s - 1], r = rec(s, v), key = s + ':' + v, note = S.notes[key] || {}, sm = (await sim())[key] || [];
  const simAll = [...(note.m || []).map(x => [x, 1]), ...sm.filter(x => !(note.m || []).includes(x[0]))].slice(0, 8);
  const cur = !r ? 'none' : r.st === 1 ? 'learn' : catOf(r) <= 2 ? 'shaky' : 'solid';
  openSheet(`<div class="grab"></div><div class="sech"><h2 style="font-size:22px">${esc(m.tr)} ${s}:${v}</h2><button class="link" data-act="close">Close</button></div>
  <div class="ar" style="font-size:calc(26px*var(--qs));text-align:right;margin:6px 0">${wordsHTML(s, v, d.v[v - 1])}</div>
  <div class="stpick" role="group" aria-label="Status">${STLIST.map(([k, l, sub, c]) => `<button data-act="vmark" data-s="${s}" data-v="${v}" data-k="${k}" style="--c:${c}" aria-pressed="${cur === k}">${l}<small>${sub}</small></button>`).join('')}</div>
  ${r ? `<div class="kv"><span><b style="color:${colOf(r)}">${Math.round(Rv(r) * 100)}%</b>strength</span><span><b>${esc(fmtDue(r))}</b>next review</span><span><b>${r.rp}</b>reviews</span><span><b>${r.mk + r.lp}</b>mistakes</span></div>` : ''}
  <div class="acts" style="margin-top:10px;gap:4px 22px"><button class="link" data-act="vrecite" data-s="${s}" data-v="${v}">Recite from here</button><button class="link" data-act="mplay" data-s="${s}" data-v="${v}">Listen from here</button><button class="link" data-act="vshadow" data-s="${s}" data-v="${v}">Listen and repeat</button><button class="link" data-act="bm" data-k="${key}">${note.f ? 'Remove bookmark' : 'Bookmark'}</button></div>
  <label class="f" for="vnote" style="margin-top:18px">Note for yourself<textarea id="vnote" data-k="${key}" placeholder="e.g. 65 has la-jaʿalnāhu, 70 has jaʿalnāhu">${esc(note.n || '')}</textarea></label>
  <div class="sech" style="margin-top:24px"><h2 style="font-size:19px">Look-alike verses</h2><span>mutashābihāt</span></div><p class="muted xs" style="margin:0 0 4px">Found by shared wording, plus any you link. Tap to open.</p>
  <div class="rows">${simAll.length ? simAll.map(([x, sc]) => { const [ss, vv] = x.split(':').map(Number); return `<button class="item" data-act="jump" data-s="${ss}" data-v="${vv}" style="grid-template-columns:minmax(0,1fr)"><div class="t" style="font-size:15px"><span>${esc(sname(ss))} ${ss}:${vv}</span><span class="muted xs" style="font-weight:500">${(note.m || []).includes(x) ? 'linked by you' : Math.round(sc * 100) + '% shared'}</span></div><div class="ar" data-fill="${ss}:${vv}" style="text-align:right;font-size:21px;line-height:1.9">…</div></button>`; }).join('') : '<p class="muted sm" style="padding:12px 0;margin:0">No close matches found.</p>'}</div>
  <div class="acts" style="align-items:flex-end;margin-top:10px"><label class="f" for="vlink" style="flex:1 1 160px">Link a verse<input type="text" id="vlink" placeholder="56:70" inputmode="numeric"></label><button class="btn sm" data-act="vlink" data-k="${key}">Link</button></div>`, () => render());
  for (const elx of document.querySelectorAll('#sheetbox [data-fill]')) { const [ss, vv] = elx.dataset.fill.split(':').map(Number); txt(ss).then(dd => { elx.textContent = verseText(dd.v[vv - 1]) || ''; }).catch(() => {}); }
}
const wbwCache = {};
async function wordSheet(s, v, i) {
  const d = await txt(s), vr = d.v[v - 1], key = s + ':' + v;
  openSheet(`<div class="grab"></div><div class="sech"><h2 style="font-size:20px">${esc(sname(s))} ${s}:${v}, word ${i + 1}</h2><button class="link" data-act="close">Close</button></div>
  <div class="ar" style="font-size:52px;text-align:center;line-height:1.8">${vr.j && vr.j[i] && S.set.tj ? tjHTML(vr.j[i]) : esc(vr.w[i])}</div>
  <p style="text-align:center;margin:0;font-size:18px">${esc(vr.l[i] || '')}</p>
  <p style="text-align:center;margin:6px 0 0" class="muted" id="wmean">…</p>
  <div id="wrules" class="tjleg"></div>
  <div class="acts" style="justify-content:center;gap:8px 22px"><button class="link" data-act="wplay" data-s="${s}" data-v="${v}" data-i="${i}">Hear this word</button><button class="link" data-act="wfrom" data-s="${s}" data-v="${v}" data-i="${i}">Play the reciter from here</button><button class="link" data-act="verse" data-s="${s}" data-v="${v}">Verse options</button></div>`);
  const rules = vr.j && vr.j[i] ? [...new Set([...vr.j[i].matchAll(/class=([a-z_]+)/g)].map(x => x[1]).filter(x => TJ[x]))] : [];
  $('#wrules').innerHTML = rules.map(r => `<div><b class="tj ${TJ[r][0]}">${esc(TJ[r][1])}</b>${esc(TJ[r][2])}</div>`).join('');
  try {
    if (!wbwCache[key]) { const j = await (await fetch(`https://api.qurancdn.com/api/qdc/verses/by_key/${key}?words=true&word_fields=text_uthmani`)).json(); wbwCache[key] = j.verse.words.filter(w => w.char_type_name === 'word').map(w => w.translation && w.translation.text); }
    const el = $('#wmean'); if (el) el.textContent = wbwCache[key][i] ? '“' + wbwCache[key][i] + '”' : '';
  } catch (e) { const el = $('#wmean'); if (el) el.textContent = ''; }
}
function tjKey() {
  const groups = {}; for (const k in TJ) (groups[TJ[k][0]] = groups[TJ[k][0]] || []).push(k);
  openSheet(`<div class="grab"></div><div class="sech"><h2 style="font-size:22px">Tajweed colours</h2><button class="link" data-act="close">Close</button></div><p class="muted sm">quran.com's colour families. Tap any word in the Mushaf to see which rule its colours stand for.</p>
  <div class="tjleg">${Object.keys(TJ).map(k => `<div><b class="tj ${TJ[k][0]}">${esc(TJ[k][1])}</b>${esc(TJ[k][2])}</div>`).join('')}</div>
  <p class="sm" style="margin-top:18px"><a class="link" href="tajweed.html">Open the full tajweed guide with audio examples</a></p>`);
}
function surahSheet(s) {
  const m = META[s - 1];
  openSheet(`<div class="grab"></div><div class="sech"><h2 style="font-size:22px">${esc(m.tr)}</h2><button class="link" data-act="close">Close</button></div><p class="muted sm">Mark all ${m.v} verses at once. Mistake history stays.</p>
  <div class="stpick">${STLIST.map(([k, l, sub, c]) => `<button data-act="smark" data-s="${s}" data-k="${k}" style="--c:${c}">${l}<small>${sub}</small></button>`).join('')}</div>
  <div class="acts" style="gap:4px 22px"><button class="link" data-act="settarget" data-s="${s}">${target() === s ? 'This is your new-lesson surah' : 'Make it my new-lesson surah'}</button></div>`, () => render());
}
function markPlaying() {
  document.querySelectorAll('.wd.now').forEach(x => x.classList.remove('now'));
  document.querySelectorAll('.verse.playing').forEach(x => x.classList.remove('playing'));
  const j = Player.job; if (!j || TAB !== 'mushaf' || M.s !== j.s) return;
  const vEl = document.getElementById('v-' + j.s + '-' + j.v); if (!vEl) return;
  vEl.classList.add('playing');
  if (j.w >= 0) { const w = vEl.querySelector(`.wd[data-i="${j.w}"]`); if (w) w.classList.add('now'); }
  if (S.set.follow !== 0) { const r = vEl.getBoundingClientRect(); if (r.top < 60 || r.bottom > innerHeight - 160) vEl.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
}

/* ---------- mini player ---------- */
function renderMini() {
  const j = Player.job, el = $('#mini');
  document.body.classList.toggle('playing', !!j);
  if (!j) { el.innerHTML = ''; return; }
  const r = reciter(j.rid), paused = Player.audio.paused;
  el.innerHTML = `<div class="in"><button class="who" data-act="minigo" style="text-align:left"><b>${esc(sname(j.s))}${j.timed ? ' ' + j.v : ''}</b><span class="muted">${esc(r.name)}${j.timed ? '' : ' · whole surah'}</span></button>
  <div class="ctl">${j.timed ? `<button data-act="mprev" aria-label="Previous verse">${ICON.prev}</button>` : ''}<button class="pp" data-act="mtoggle" aria-label="${paused ? 'Play' : 'Pause'}">${paused ? ICON.play : ICON.pause}</button>${j.timed ? `<button data-act="mnext" aria-label="Next verse">${ICON.next}</button>` : ''}
  <button data-act="mrep" aria-label="Repeat each verse" title="Repeat each verse">${j.repV === 1 ? '1×' : j.repV + '×'}</button><button data-act="mrate" aria-label="Speed" title="Speed">${(Player.audio.playbackRate || 1).toFixed(2).replace(/0$/, '')}</button><button data-act="mstop" aria-label="Stop">${ICON.stop}</button></div></div>`;
}
Player.on(e => { if (e.type === 'state') { renderMini(); markPlaying(); } if (e.type === 'pos') { renderMini(); markPlaying(); } if (e.type === 'error') toast('The recitation could not play. Check your connection.'); });
function playFrom(s, v, b) {
  const m = META[s - 1];
  Player.play(s, v, b || m.v, { rid: S.set.rid, repV: S.set.repV || 1, rate: S.set.rate || 1 });
}

/* ---------- PROGRESS ---------- */
function rProgress() {
  const T = totals(), t = TODAY(), J = juzData(); let fullJ = 0, fullS = 0;
  J.forEach(j => { if (j.c[2] + j.c[3] + j.c[4] + j.c[5] === j.n) fullJ++; });
  for (const m of META) { const c = surahStats(m.n); if (c[2] + c[3] + c[4] + c[5] === m.v) fullS++; }
  skyHead(`<p class="eyebrow">Your Quran, as a mountain range</p><h1 class="statement">${T.mem ? `${T.mem.toLocaleString('en-GB')} verses<br><em>held.</em>` : 'The range is<br><em>still flat.</em>'}</h1><p class="sub">Each peak is one juz. Its height is how much you have memorized, its ridge colour how strong it is today. The dotted line is the whole Quran.</p>`, { land: 1, lh: 230 });
  const weeks = 17, start = t - ((new Date().getDay() + 6) % 7) - (weeks - 1) * 7; let heat = '';
  for (let d = start; d <= t; d++) { const a = dayLog(d), n = a[0] + a[1], o = n ? Math.min(1, .35 + n / 40) : 0; heat += `<i title="${esc(dateOf(d).toLocaleDateString('en-GB'))}: ${n} verses" style="${n ? `background:var(--fading);opacity:${o.toFixed(2)};box-shadow:0 0 ${Math.round(o * 8)}px var(--fading)` : ''}"></i>`; }
  const fc = new Array(14).fill(0); for (const k in S.v) for (const r of S.v[k]) { if (!r || !r.st) continue; const dd = Math.max(0, dueDay(r) - t); if (dd < 14) fc[dd]++; }
  const mx = Math.max(1, ...fc);
  const sr = []; for (const k in S.v) { let sum = 0, n = 0; for (const r of S.v[k]) if (r && r.st === 2) { sum += Rv(r); n++; } if (n) sr.push([+k, sum / n, n]); } sr.sort((a, b) => a[1] - b[1]);
  const hot = Object.entries(S.wm).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const hist = S.hist.slice(-40), secs = Object.keys(S.log).reduce((n, k) => n + (dayLog(+k)[3] || 0), 0);
  const avg = hist.length ? Math.round(hist.slice(-10).reduce((n, x) => n + x.sc, 0) / Math.min(10, hist.length)) : 0;
  $('#v-progress').innerHTML = `<div class="leg" style="margin-top:16px">${[5, 4, 3, 2, 1].map(k => `<span><span class="sw" style="background:${CATCOL[k]}"></span>${CATNAME[k]}</span>`).join('')}</div>
  <div class="sec" style="padding-top:20px"><div class="big"><div><b>${(T.mem / 6236 * 100).toFixed(1)}%</b><span>of 6,236 verses</span></div><div><b>${fullJ}</b><span>juz complete</span></div><div><b>${fullS}</b><span>surahs complete</span></div><div><b>${streak()}<span style="font-size:.45em;color:var(--mut)"> / ${bestStreak()}</span></b><span>streak / best</span></div><div><b>${avg ? avg + '%' : '–'}</b><span>recitation accuracy, last 10</span></div><div><b>${Math.round(secs / 60)}</b><span>minutes recited</span></div></div></div>
  <div class="cols"><div class="sec"><div class="sech"><h2>Recitation accuracy</h2><span>${plural(S.hist.length, 'session')}</span></div><div class="fig" id="accfig"></div></div>
  <div class="sec"><div class="sech"><h2>Coming up</h2><span>verses due per day</span></div><div class="fc">${fc.map((n, i) => `<div><b>${n || ''}</b><i style="height:${n / mx * 100}%;${i === 0 && n ? 'background:var(--revive)' : ''}"></i><span>${i === 0 ? 'now' : esc(dateOf(t + i).toLocaleDateString('en-GB', { weekday: 'narrow' }))}</span></div>`).join('')}</div></div></div>
  <div class="cols"><div class="sec"><div class="sech"><h2>Words you miss most</h2></div><div class="rows" id="hotw">${hot.length ? hot.map(([k, n]) => { const [s, v, i] = k.split(':').map(Number); return `<div class="item"><div class="t"><span class="ar" data-hw="${k}" style="font-size:24px;line-height:1.6">…</span><span class="muted sm" style="font-weight:500">${esc(sname(s))} ${s}:${v}</span></div><div class="m">${plural(n, 'time')}</div><div class="r"><button class="link" data-act="jump" data-s="${s}" data-v="${v}">Open</button></div></div>`; }).join('') : '<p class="empty">Recite with the microphone and the words you trip over collect here.</p>'}</div></div>
  <div class="sec"><div class="sech"><h2>Weakest surahs</h2></div><div class="rows">${sr.slice(0, 6).map(([s, a, n]) => `<div class="item"><div class="t"><span>${esc(sname(s))}</span></div><div class="m">${n} verses · ${Math.round(a * 100)}% average strength<div class="meter"><i style="width:${a * 100}%;background:${strCol(a)}"></i></div></div><div class="r"><button class="link" data-act="vrecite" data-s="${s}" data-v="1">Recite</button></div></div>`).join('') || '<p class="empty">Mark verses as memorized to see this.</p>'}</div></div></div>
  <div class="sec"><div class="sech"><h2>Nights of practice</h2><span>${weeks} weeks</span></div><div class="heat">${heat}</div><p class="muted xs" style="margin:6px 0 0">One star per day, Monday at top. Brighter means more verses.</p></div>`;
  for (const el of document.querySelectorAll('[data-hw]')) { const [s, v, i] = el.dataset.hw.split(':').map(Number); txt(s).then(d => { el.textContent = d.v[v - 1].w[i] || ''; }).catch(() => {}); }
  const f = $('#accfig'); if (f) {
    const draw = () => { const W = f.clientWidth, Hh = f.clientHeight; if (!hist.length) { f.innerHTML = '<p class="empty">Your recitation scores will draw a line here.</p>'; return; }
      const xs = hist.map((x, i) => [hist.length === 1 ? W / 2 : 8 + i * (W - 16) / (hist.length - 1), Hh - 18 - (x.sc / 100) * (Hh - 34)]);
      f.innerHTML = `<svg viewBox="0 0 ${W} ${Hh}"><line x1="0" x2="${W}" y1="${Hh - 18 - .9 * (Hh - 34)}" y2="${Hh - 18 - .9 * (Hh - 34)}" stroke="var(--line2)" stroke-dasharray="3 5"/><text x="${W - 4}" y="${Hh - 22 - .9 * (Hh - 34)}" text-anchor="end" fill="var(--mut)" font-size="12">90%</text><polyline fill="none" stroke="var(--strong)" stroke-width="2.5" points="${xs.map(p => p.join(',')).join(' ')}"/>${xs.map((p, i) => `<circle cx="${p[0]}" cy="${p[1]}" r="3.5" fill="${hist[i].mem ? 'var(--strong)' : 'var(--learn)'}"><title>${esc(sname(hist[i].s))} ${hist[i].a}–${hist[i].b}: ${hist[i].sc}%</title></circle>`).join('')}</svg>`; };
    draw(); new ResizeObserver(draw).observe(f);
  }
}

/* ---------- MORE ---------- */
let RESET = 0;
async function rMore() {
  const st = S.set, notes = Object.entries(S.notes).filter(([, n]) => n.n || n.f || (n.m && n.m.length)), loc = st.loc || CITIES[0];
  skyHead(`<h1 class="statement st2">Notes &amp;<br><em>settings</em></h1><p class="sub">Everything stays on this device. The sky follows the prayer times in ${esc(loc[0])}.</p>`, {});
  const gpu = await hasGPU().catch(() => false), dvc = st.dev === 'cpu' || !gpu ? 'cpu' : 'gpu', mm = MODELS[st.model] || MODELS.base;
  let est = null; try { est = await navigator.storage.estimate(); } catch (e) {}
  $('#v-more').innerHTML = `<div class="cols"><div class="sec"><div class="sech"><h2>Notes and bookmarks</h2><span>${notes.length}</span></div><div class="rows">${notes.length ? notes.map(([k, n]) => { const [s, v] = k.split(':').map(Number); return `<button class="item" data-act="jump" data-s="${s}" data-v="${v}" style="grid-template-columns:minmax(0,1fr)"><div class="t" style="font-size:16px"><span>${esc(sname(s))} ${esc(k)}</span><span class="muted xs" style="font-weight:500">${[n.f ? 'bookmarked' : '', n.m && n.m.length ? 'linked ' + n.m.join(', ') : ''].filter(Boolean).map(esc).join(' · ')}</span></div>${n.n ? `<div class="m" style="color:var(--ink)">${esc(n.n)}</div>` : ''}</button>`; }).join('') : '<p class="empty">Tap a verse number in the Mushaf to write a note, bookmark it or link a look-alike verse.</p>'}</div>
  <div class="sech" style="margin-top:30px"><h2>Recitation</h2></div><div class="rows">
  <div class="item" style="grid-template-columns:minmax(0,1fr)"><span class="muted sm">Quran model</span><div class="seg">${Object.entries(MODELS).map(([k, m]) => `<button data-act="sset" data-k="model" data-v="${k}" aria-pressed="${st.model === k}">${k === 'base' ? 'Accurate' : 'Lite'}</button>`).join('')}</div><span class="muted xs">${esc(mm.name)}. ${modelLoaded(st.model) ? 'Loaded' + (speed.n ? `, about ${(speed.ms / 1000).toFixed(1)} s per phrase` : '') + '.' : `Downloads once (about ${mm.mb[dvc]} MB), then works offline.`}</span>
  ${gpu ? `<span class="muted sm" style="margin-top:10px">Run it on</span><div class="seg"><button data-act="sset" data-k="dev" data-v="auto" aria-pressed="${st.dev !== 'cpu'}">Graphics chip</button><button data-act="sset" data-k="dev" data-v="cpu" aria-pressed="${st.dev === 'cpu'}">Processor</button></div><span class="muted xs">If phrases come in slowly, try the other one. ${crossOriginIsolated ? 'The processor uses ' + Math.min(4, Math.floor((navigator.hardwareConcurrency || 2) / 2)) + ' threads.' : ''}</span>` : ''}
  <div class="acts" style="margin-top:6px">${modelLoaded(st.model) ? '' : '<button class="btn sm" data-act="mdl">Download now</button>'}<span class="muted xs" id="mdlp"></span></div></div>
  <div class="item" style="grid-template-columns:minmax(0,1fr)"><label class="f" for="keep">Recordings to keep<input type="number" id="keep" min="5" max="500" value="${st.keep || 40}"></label><span class="muted xs">${est ? `Using ${Math.round(est.usage / 1e6)} MB of browser storage, including the model.` : ''}</span><div class="acts" style="margin-top:4px"><button class="link" data-act="delrecs" style="color:var(--revive)">Delete all recordings</button></div></div></div>
  </div>
  <div class="sec"><div class="sech"><h2>Reading and listening</h2></div><div class="rows">
  <div class="item" style="grid-template-columns:minmax(0,1fr)"><span class="muted sm">Translation</span><div class="seg">${[['en', 'English'], ['de', 'Deutsch'], ['both', 'Both'], ['off', 'Off']].map(([k, l]) => `<button data-act="sset" data-k="lang" data-v="${k}" aria-pressed="${st.lang === k}">${l}</button>`).join('')}</div></div>
  <div class="item" style="grid-template-columns:minmax(0,1fr)"><span class="muted sm">Transliteration and tajweed</span><div class="seg"><button data-act="sset" data-k="tr" data-v="${st.tr ? 0 : 1}" aria-pressed="${!!st.tr}">Transliteration</button><button data-act="sset" data-k="tj" data-v="${st.tj ? 0 : 1}" aria-pressed="${!!st.tj}">Tajweed colours</button></div></div>
  <div class="item" style="grid-template-columns:minmax(0,1fr)"><label class="f" for="qsize">Arabic text size<input type="range" id="qsize" min="0.8" max="1.6" step="0.1" value="${st.size}" style="accent-color:var(--ink)"></label></div>
  <div class="item" style="grid-template-columns:minmax(0,1fr) minmax(0,1fr)"><label class="f" for="rid">Reciter<select id="rid">${RECITERS.map(r => `<option value="${r.id}"${r.id === st.rid ? ' selected' : ''}>${esc(r.name)}</option>`).join('')}</select></label><label class="f" for="rate">Speed<select id="rate">${[.75, .9, 1, 1.15, 1.3].map(x => `<option value="${x}"${+st.rate === x ? ' selected' : ''}>${x}×</option>`).join('')}</select></label></div>
  </div>
  <div class="sech" style="margin-top:30px"><h2>Sky</h2></div><div class="rows">
  <div class="item" style="grid-template-columns:minmax(0,1fr)"><label class="f" for="city">Prayer times for<select id="city">${CITIES.map((c, i) => `<option value="${i}"${c[0] === loc[0] ? ' selected' : ''}>${esc(c[0])}</option>`).join('')}</select></label><span class="muted xs">Muslim World League angles, Asr by shadow length one. ${['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'].map(k => k[0].toUpperCase() + k.slice(1) + ' ' + hm(SKY.T[k])).join(', ')}.</span></div>
  <div class="item" style="grid-template-columns:minmax(0,1fr)"><span class="muted sm">Sky colour</span><div class="seg">${[['auto', 'Live'], ['fajr', 'Fajr'], ['noon', 'Noon'], ['asr', 'Asr'], ['maghrib', 'Maghrib'], ['night', 'Night']].map(([k, l]) => `<button data-act="sset" data-k="sky" data-v="${k}" aria-pressed="${(st.sky || 'auto') === k}">${l}</button>`).join('')}</div></div></div>
  <div class="sech" style="margin-top:30px"><h2>Plan</h2></div><div class="rows">
  <div class="item" style="grid-template-columns:minmax(0,1fr) minmax(0,1fr)"><label class="f" for="goal">Daily revision, minutes<input type="number" id="goal" min="5" max="240" step="5" value="${st.goal}"></label><label class="f" for="newper">New verses per lesson<input type="number" id="newper" min="1" max="30" value="${st.newPer}"></label></div>
  <div class="item" style="grid-template-columns:minmax(0,1fr) minmax(0,1fr)"><label class="f" for="reps">Repetitions when learning<input type="number" id="reps" min="3" max="40" value="${st.reps || 10}"></label><label class="f" for="tgt">Surah I am memorizing<select id="tgt"><option value="0">Choose for me</option>${META.map(m => `<option value="${m.n}"${st.target === m.n ? ' selected' : ''}>${m.n}. ${esc(m.tr)}</option>`).join('')}</select></label></div></div>
  <div class="sech" style="margin-top:30px"><h2>Backup</h2></div><p class="muted sm">Progress lives in this browser. Move it between devices with a backup file. A backup from the Claude artifact version works here too.</p><div class="acts" style="gap:4px 22px;margin-top:4px"><button class="link" data-act="export">Download backup</button><label class="link" style="cursor:pointer">Restore from file<input type="file" id="impfile" accept=".json,application/json" hidden></label></div>
  <label class="f" for="imp" style="margin-top:14px">Or paste a backup<textarea id="imp" placeholder="Paste a backup here"></textarea></label><div class="acts" style="gap:4px 22px;margin-top:8px"><button class="link" data-act="import">Restore</button><button class="link" data-act="reset" style="color:var(--revive)">${RESET ? 'Tap again to erase everything' : 'Erase all progress'}</button></div>
  <div class="sech" style="margin-top:30px"><h2>More</h2></div><div class="acts" style="gap:4px 22px;margin-top:0"><a class="link" href="tajweed.html">Tajweed guide</a><a class="link" href="classic.html">Classic recitation tracker</a>${installEvt ? '<button class="link" data-act="install">Install as an app</button>' : ''}</div>
  <p class="muted sm" style="margin-top:18px">Text: quran.com Uthmani script with tajweed markup. English: Rowwad Translation Center; German: Frank Bubenheim and Nadeem Elyas, both via QuranEnc.com. Transliteration: Quran411 and quran.com. Recitations and word timings: quran.com, everyayah.com, mp3quran.net. Quran model: Tarteel's whisper-base-ar-quran (Apache 2.0), ONNX export "Basira". Look-alike verses are found by shared wording, so double-check them.</p></div></div>`;
}
let installEvt = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; });

/* ---------- events ---------- */
function cleanNote(k) { const n = S.notes[k]; if (n && !n.n && !n.f && !(n.m && n.m.length)) delete S.notes[k]; }
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const A = b.dataset.act, s = +b.dataset.s, v = +b.dataset.v;
  if (TAB === 'recite' || ['rword', 'whear', 'wmine', 'waccept', 'wwrong'].includes(A)) { if (await reciteHandle(A, b, e)) return; }
  switch (A) {
    case 'go': nav(b.dataset.t); break;
    case 'close': closeSheet(); break;
    case 'setup': M.bulk = 1; M.s = 0; nav('mushaf'); break;
    case 'startday': startQueue(plan().today); break;
    case 'crecite': R.queue = []; startLive({ s, a: +b.dataset.a, b: +b.dataset.b }, { vis: 'hidden' }); break;
    case 'clisten': Player.play(s, +b.dataset.a, +b.dataset.b, { rid: S.set.rid, repV: S.set.repV || 1, rate: S.set.rate || 1 }); break;
    case 'cself': startDrill('review', { s, a: +b.dataset.a, b: +b.dataset.b }); break;
    case 'learnnew': startShadow({ s, a: +b.dataset.a, b: +b.dataset.b }, { learn: true }); break;
    case 'learncount': startDrill('learn', { s, a: +b.dataset.a, b: +b.dataset.b }); break;
    case 'bulk': M.bulk = M.bulk ? 0 : 1; render(); break;
    case 'mf': M.f = b.dataset.f; render(); break;
    case 'bk': mark(s, 1, META[s - 1].v, b.dataset.k); render(); break;
    case 'open': M.s = s; M.sel = null; M.bulk = 0; if (TAB !== 'mushaf') nav('mushaf'); else render(); scrollTo(0, 0); break;
    case 'back': M.s = 0; M.sel = null; rSel(); render(); break;
    case 'smenu': surahSheet(M.s); break;
    case 'tj': S.set.tj = S.set.tj ? 0 : 1; touch(); render(); break;
    case 'tjkey': tjKey(); break;
    case 'selmode': M.sel = M.sel ? null : { a: 0, b: 0 }; { const y = scrollY; await rReader(); scrollTo(0, y); } break;
    case 'verse':
      if (M.sel && TAB === 'mushaf' && !sheetOpen()) { if (!M.sel.a || M.sel.b) M.sel = { a: v, b: 0 }; else { M.sel.b = Math.max(v, M.sel.a); M.sel.a = Math.min(v, M.sel.a); } const y = scrollY; await rReader(); scrollTo(0, y); }
      else { closeSheet(true); verseSheet(s, v); }
      break;
    case 'word': if (M.sel) break; if (Player.job && Player.job.s === s && Player.job.timed) Player.seekWord(v, +b.dataset.i + 1); else wordSheet(s, v, +b.dataset.i); break;
    case 'wplay': playOnce(wordAudioUrl(s, v, +b.dataset.i + 1)); break;
    case 'wfrom': closeSheet(true); playFrom(s, v); setTimeout(() => Player.seekWord(v, +b.dataset.i + 1), 600); break;
    case 'selmark': mark(M.s, M.sel.a, M.sel.b, b.dataset.k); toast(`Verses ${M.sel.a}–${M.sel.b}: ${b.dataset.k === 'none' ? 'cleared' : b.dataset.k === 'learn' ? 'learning' : b.dataset.k}`); M.sel = null; { const y = scrollY; await rReader(); scrollTo(0, y); } break;
    case 'selrec': { const r = { s: M.s, a: M.sel.a, b: M.sel.b }; M.sel = null; rSel(); R.queue = []; startLive(r); break; }
    case 'selplay': { Player.play(M.s, M.sel.a, M.sel.b, { rid: S.set.rid, repV: S.set.repV || 1, rate: S.set.rate || 1 }); break; }
    case 'vmark': mark(s, v, v, b.dataset.k); verseSheet(s, v); break;
    case 'smark': mark(s, 1, META[s - 1].v, b.dataset.k); toast(sname(s) + ' updated'); closeSheet(); break;
    case 'settarget': S.set.target = s; touch(); toast(sname(s) + ' is now your new-lesson surah'); closeSheet(); break;
    case 'mplay': closeSheet(true); playFrom(s, v); break;
    case 'mrecite': R.queue = []; R.rng = { s, a: 1, b: META[s - 1].v }; R.mode = 'home'; nav('recite'); break;
    case 'vrecite': closeSheet(true); R.queue = []; startLive({ s, a: v, b: Math.min(META[s - 1].v, v + 9) }); break;
    case 'vshadow': closeSheet(true); startShadow({ s, a: v, b: Math.min(META[s - 1].v, v + 4) }); break;
    case 'bm': { const n = S.notes[b.dataset.k] || (S.notes[b.dataset.k] = {}); n.f = n.f ? 0 : 1; cleanNote(b.dataset.k); touch(); const [ss, vv] = b.dataset.k.split(':').map(Number); verseSheet(ss, vv); break; }
    case 'vlink': { const k = b.dataset.k, val = ($('#vlink').value || '').trim().replace(/[^\d:]/g, ''), m = val.match(/^(\d{1,3}):(\d{1,3})$/);
      if (!m || !META[m[1] - 1] || +m[2] < 1 || +m[2] > META[m[1] - 1].v) { toast('Write it as surah:verse, like 56:70'); break; }
      const x = (+m[1]) + ':' + (+m[2]); if (x === k) break;
      for (const [a, c] of [[k, x], [x, k]]) { const n = S.notes[a] || (S.notes[a] = {}); n.m = [...new Set([...(n.m || []), c])]; }
      touch(); const [ss, vv] = k.split(':').map(Number); verseSheet(ss, vv); break; }
    case 'jump': case 'jopen': closeSheet(true); M.s = s; M.jump = v; M.sel = null; M.bulk = 0; if (TAB !== 'mushaf') nav('mushaf'); else render(); break;
    case 'minigo': { const j = Player.job; if (j) { M.s = j.s; M.jump = j.v; M.bulk = 0; if (TAB !== 'mushaf') nav('mushaf'); else render(); } break; }
    case 'mtoggle': Player.toggle(); break;
    case 'mprev': Player.jumpVerse(-1); break;
    case 'mnext': Player.jumpVerse(1); break;
    case 'mstop': Player.stop(); break;
    case 'mrep': { const seq = [1, 3, 5, 10], n = seq[(seq.indexOf(S.set.repV || 1) + 1) % seq.length]; S.set.repV = n; touch(); if (Player.job) { Player.job.repV = n; Player.job.vLeft = n; } renderMini(); toast(n === 1 ? 'Each verse once' : `Each verse ${n} times`); break; }
    case 'mrate': { const seq = [.75, .9, 1, 1.15, 1.3], n = seq[(seq.indexOf(+S.set.rate || 1) + 1) % seq.length]; S.set.rate = n; touch(); Player.setRate(n); renderMini(); break; }
    case 'sset': { const k = b.dataset.k; S.set[k] = ['tr', 'tj', 'rec'].includes(k) ? +b.dataset.v : b.dataset.v; if (k === 'dev') setDevicePref(S.set.dev); touch(); render(); break; }
    case 'mdl': { const p = $('#mdlp'); b.disabled = true; try { await loadModel(S.set.model, x => { if (p) p.textContent = x.total ? `${Math.round(x.loaded / x.total * 100)}% of ${Math.round(x.total / 1e6)} MB` : 'Starting…'; }); toast('The Quran model is ready'); } catch (err) { toast('Download failed: ' + err.message); } render(); break; }
    case 'delrecs': { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Tap again to delete every recording'; break; } const xs = await iall('sess').catch(() => []); for (const x of xs) { await idel('recs', x.id).catch(() => {}); await idel('sess', x.id).catch(() => {}); } toast('Recordings deleted'); render(); break; }
    case 'export': { const data = JSON.stringify({ app: 'hifdh-tracker', v: 2, at: new Date().toISOString(), data: serialize() }); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' })); a.download = 'hifdh-backup-' + dateOf(TODAY()).toLocaleDateString('en-CA') + '.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); break; }
    case 'import': importText($('#imp').value); break;
    case 'install': if (installEvt) { installEvt.prompt(); installEvt = null; } break;
    case 'reset': if (!RESET) { RESET = 1; render(); setTimeout(() => { RESET = 0; if (TAB === 'more') render(); }, 5000); break; } RESET = 0; resetState(); applySize(); toast('Everything erased'); render(); break;
  }
});
function importText(txtv) {
  try { const o = JSON.parse(txtv); if (!o || o.app !== 'hifdh-tracker' || !o.data) throw 0; replaceState(o.data); applySize(); toast('Backup restored'); render(); }
  catch (x) { toast('That does not look like a backup from this app'); }
}
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && sheetOpen()) closeSheet();
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role=button][data-act]')) { e.preventDefault(); e.target.click(); }
  if (e.key === ' ' && !e.target.closest('input,textarea,select,button,[role=button]') && Player.job) { e.preventDefault(); Player.toggle(); }
});
$('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') closeSheet(); });
let noteT = 0;
document.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'sq') { M.q = t.value; const pos = t.selectionStart; rMushaf(); const n = $('#sq'); n.focus(); try { n.setSelectionRange(pos, pos); } catch (x) {} }
  if (t.id === 'vnote') { const k = t.dataset.k, n = S.notes[k] || (S.notes[k] = {}); n.n = t.value.slice(0, 2000); cleanNote(k); clearTimeout(noteT); noteT = setTimeout(touch, 600); }
  if (t.id === 'qsize') { S.set.size = +t.value; applySize(); }
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'qsize') touch();
  if (t.id === 'goal') { S.set.goal = Math.max(5, Math.min(240, +t.value || 20)); touch(); }
  if (t.id === 'newper') { S.set.newPer = Math.max(1, Math.min(30, +t.value || 3)); touch(); }
  if (t.id === 'reps') { S.set.reps = Math.max(3, Math.min(40, +t.value || 10)); touch(); }
  if (t.id === 'keep') { S.set.keep = Math.max(5, Math.min(500, +t.value || 40)); touch(); }
  if (t.id === 'tgt') { S.set.target = +t.value; touch(); }
  if (t.id === 'city') { S.set.loc = CITIES[+t.value]; touch(); render(); }
  if (t.id === 'rid' || t.id === 'rsel') { S.set.rid = t.value; touch(); if (Player.job) { const j = Player.job; Player.play(j.s, j.v, j.b, { rid: S.set.rid, repV: j.repV, rate: S.set.rate }); } }
  if (t.id === 'rate') { S.set.rate = +t.value; touch(); Player.setRate(S.set.rate); }
  if (t.id === 'ps') { const n = META[+t.value - 1].v; $('#pa').max = n; $('#pb').max = n; $('#pa').value = 1; $('#pb').value = Math.min(n, 10); }
  if (t.id === 'impfile' && t.files[0]) { t.files[0].text().then(importText); }
});
setInterval(() => { if (!META.length) return; const ph = SKY.phase, cur = SKY.cur; computeSky(); if (ph !== SKY.phase || cur !== SKY.cur) { if (!sheetOpen() && !(TAB === 'recite' && R.mode !== 'home')) render(); } else { const p = document.querySelector('.pbar'); if (p) p.outerHTML = prayerBar(); } }, 60000);

/* ---------- boot ---------- */
(async () => {
  try { await loadMeta(); } catch (e) { $('#v-today').innerHTML = '<p class="empty">Could not load the Quran data. Please reload.</p>'; return; }
  loadState(); applySize(); setDevicePref(S.set.dev);
  go(location.hash.slice(1) || 'today');
  /* the service worker adds the cross-origin isolation headers; the first
   * visit reloads once so the page runs under them */
  if ('serviceWorker' in navigator && isSecureContext) {
    navigator.serviceWorker.register('sw.js').then(() => {
      if (crossOriginIsolated) return;
      let once = 0; try { once = sessionStorage.getItem('hifdh-coi'); } catch (e) {}
      if (once) return;
      const again = () => { if (R.live || R.mode === 'shadow') return; try { sessionStorage.setItem('hifdh-coi', '1'); } catch (e) {} location.reload(); };
      if (navigator.serviceWorker.controller) again(); else navigator.serviceWorker.addEventListener('controllerchange', again, { once: true });
    }).catch(() => {});
  }
})();
window.__hifdh = { S: () => S, R, Player };
