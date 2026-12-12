/* Surah picker: a searchable sheet instead of a native dropdown, and a verse
 * strip you can drag across to choose a range. */
import { $, esc, S, META, rec, catOf, CATCOL, surahStats, isDue, sname } from './core.js';
import { openSheet, closeSheet } from './ui.js';

const norm = s => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9؀-ۿ]/g, '');
const P = { q: '', f: 'all', hi: 0, list: [], onPick: null, cur: 0 };

function known(n) { const c = surahStats(n); return c[2] + c[3] + c[4] + c[5]; }
function rowsFor() {
  const q = norm(P.q), qa = P.q.trim();
  let L = META.filter(m => {
    if (P.f === 'mem' && !known(m.n)) return false;
    if (P.f === 'learn' && !surahStats(m.n)[1]) return false;
    if (P.f === 'due' && !(S.v[m.n] || []).some(r => isDue(r))) return false;
    if (!q) return true;
    return String(m.n) === q || norm(m.tr).includes(q) || norm(m.en).includes(q) || (qa && m.ar.includes(qa));
  });
  if (q) { // exact number first, then names that start with the query
    const rank = m => String(m.n) === q ? 0 : norm(m.tr).replace(/^(al|an|ar|as|at|ad|adh|ash|az)/, '').startsWith(q.replace(/^(al|an|ar|as|at|ad|adh|ash|az)/, '')) || norm(m.tr).startsWith(q) ? 1 : 2;
    L = L.slice().sort((a, b) => rank(a) - rank(b) || a.n - b.n);
  }
  return L;
}
/* "56:63-67", "56:63", "56 63 67" pick a range directly */
function parseRef(q) {
  const m = q.trim().match(/^(\d{1,3})\s*[:\s]\s*(\d{1,3})(?:\s*[-–\s]\s*(\d{1,3}))?$/);
  if (!m) return null;
  const s = +m[1], M = META[s - 1]; if (!M) return null;
  const a = Math.min(M.v, Math.max(1, +m[2])), b = Math.min(M.v, Math.max(a, +(m[3] || M.v)));
  return { s, a, b };
}
function meterHTML(n) {
  const m = META[n - 1], c = surahStats(n), k = known(n), parts = [[5, c[5]], [4, c[4]], [3, c[3]], [2, c[2]], [1, c[1]]].filter(x => x[1]);
  if (!parts.length) return '';
  return `<span class="pkm" aria-hidden="true">${parts.map(([cat, v]) => `<i style="width:${v / m.v * 100}%;background:${CATCOL[cat]}"></i>`).join('')}</span>`;
}
function rowHTML(m, i) {
  const k = known(m.n), l = surahStats(m.n)[1];
  return `<button class="pkr${m.n === P.cur ? ' cur' : ''}${i === P.hi ? ' hi' : ''}" data-pk="${m.n}" role="option" aria-selected="${m.n === P.cur}" id="pk-${m.n}">
  <span class="pkn"><span>${m.n}</span></span>
  <span class="pkt"><b>${esc(m.tr)}</b><small>${esc(m.en)} · ${m.v} verses${k ? ` · ${k === m.v ? 'memorized' : k + ' known'}` : l ? ` · ${l} learning` : ''}</small>${meterHTML(m.n)}</span>
  <span class="pka kufi">${esc(m.ar)}</span></button>`;
}
function paintList() {
  P.list = rowsFor(); if (P.hi >= P.list.length) P.hi = Math.max(0, P.list.length - 1);
  const ref = parseRef(P.q), box = $('#pklist'); if (!box) return;
  let h = '';
  if (ref) h += `<button class="pkr pkref hi" data-pkref="1"><span class="pkn"><span>→</span></span><span class="pkt"><b>${esc(META[ref.s - 1].tr)} ${ref.a}${ref.b > ref.a ? '–' + ref.b : ''}</b><small>Press Enter to recite this passage</small></span><span class="pka kufi">${esc(META[ref.s - 1].ar)}</span></button>`;
  let lastJ = 0; const group = !P.q.trim() && P.f === 'all';
  P.list.forEach((m, i) => { if (group && m.j[0] !== lastJ) { lastJ = m.j[0]; h += `<div class="pkj">Juz ${lastJ}</div>`; } h += rowHTML(m, ref ? -1 : i); });
  if (!P.list.length && !ref) h = `<p class="empty">No surah matches “${esc(P.q)}”. Try a number, a name like “mulk”, or a passage like 67:1-10.</p>`;
  box.innerHTML = h;
  const c = $('#pkcount'); if (c) c.textContent = P.list.length === 114 ? '' : `${P.list.length} of 114`;
}
/* scroll only the sheet, never the page behind it */
function reveal(el, center) {
  const box = $('#sheetbox'); if (!el || !box) return;
  const head = (box.querySelector('.pkhead') || {}).offsetHeight || 0, top = el.offsetTop - head, bottom = el.offsetTop + el.offsetHeight;
  if (center) box.scrollTop = top - (box.clientHeight - head) / 2;
  else if (top < box.scrollTop) box.scrollTop = top - 8;
  else if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = bottom - box.clientHeight + 8;
}
function scrollHi() { const m = P.list[P.hi]; reveal(m && document.getElementById('pk-' + m.n)); }

export function pickSurah({ current = 0, title = 'Choose a surah', onPick } = {}) {
  Object.assign(P, { q: '', f: 'all', onPick, cur: current, hi: Math.max(0, current - 1), y: scrollY });
  openSheet(`<div class="grab"></div><div class="pkhead"><div class="sech" style="margin:0"><h2 style="font-size:22px">${esc(title)}</h2><button class="link" data-act="close">Close</button></div>
  <label class="pks"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg><input type="search" id="pkq" placeholder="Name, number or 56:63-67" autocomplete="off" spellcheck="false" aria-label="Search surahs"><span id="pkcount" class="muted xs"></span></label>
  <div class="pkf" role="group" aria-label="Filter">${[['all', 'All'], ['mem', 'Memorized'], ['learn', 'Learning'], ['due', 'Due']].map(([k, l]) => `<button data-pkf="${k}" aria-pressed="${k === 'all'}">${l}</button>`).join('')}</div></div>
  <div id="pklist" class="pklist" role="listbox" aria-label="Surahs"></div>`);
  $('#sheetbox').classList.add('pkbox');
  paintList();
  requestAnimationFrame(() => { reveal(document.getElementById('pk-' + current), true); if (matchMedia('(pointer:fine)').matches) $('#pkq').focus({ preventScroll: true }); });
}
function choose(r) { const f = P.onPick, y = P.y; $('#sheetbox').classList.remove('pkbox'); closeSheet(true); if (f) f(r); scrollTo(0, y); }

/* events, bound once */
document.addEventListener('click', e => {
  const box = e.target.closest('#sheetbox.pkbox'); if (!box) return;
  const f = e.target.closest('[data-pkf]');
  if (f) { P.f = f.dataset.pkf; box.querySelectorAll('[data-pkf]').forEach(x => x.setAttribute('aria-pressed', x === f)); P.hi = 0; paintList(); return; }
  if (e.target.closest('[data-pkref]')) { const r = parseRef(P.q); if (r) choose(r); return; }
  const row = e.target.closest('[data-pk]');
  if (row) { const n = +row.dataset.pk; choose({ s: n }); }
});
document.addEventListener('input', e => { if (e.target.id === 'pkq') { P.q = e.target.value; P.hi = 0; paintList(); $('#sheetbox').scrollTop = 0; } });
document.addEventListener('keydown', e => {
  if (e.target.id !== 'pkq') return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!P.list.length) return; P.hi = Math.max(0, Math.min(P.list.length - 1, P.hi + (e.key === 'ArrowDown' ? 1 : -1))); paintList(); scrollHi(); }
  else if (e.key === 'Enter') { e.preventDefault(); const r = parseRef(P.q); if (r) return choose(r); const m = P.list[P.hi]; if (m) choose({ s: m.n }); }
});
document.addEventListener('sheetclose', () => { const b = $('#sheetbox'); if (b) b.classList.remove('pkbox'); });

/* ---------- verse strip ---------- */
export function stripHTML(s, a, b) {
  const n = META[s - 1].v;
  let ticks = '';
  for (let v = 1; v <= n; v++) { const r = rec(s, v), c = catOf(r); ticks += `<i style="--c:${c ? CATCOL[c] : 'var(--none)'}"></i>`; }
  return `<div class="vstrip" id="vstrip" style="--gap:${n > 140 ? 0 : n > 60 ? 1 : 2}px" data-s="${s}" data-n="${n}" role="slider" tabindex="0" aria-label="Verse range, drag to choose" aria-valuemin="1" aria-valuemax="${n}" aria-valuetext="verses ${a} to ${b}">
  <div class="vt">${ticks}</div><div class="vsel" id="vsel"></div><span class="vh" id="vha"></span><span class="vh" id="vhb"></span></div>
  <div class="vlab"><span>1</span><span class="muted xs">Drag across the strip to choose verses. Colours show what you know.</span><span>${n}</span></div>`;
}
export function paintStrip(a, b) {
  const el = $('#vstrip'); if (!el) return;
  const n = +el.dataset.n, L = (a - 1) / n * 100, W = (b - a + 1) / n * 100;
  $('#vsel').style.cssText = `left:${L}%;width:${W}%`;
  $('#vha').style.left = L + '%'; $('#vhb').style.left = (L + W) + '%';
  el.setAttribute('aria-valuetext', `verses ${a} to ${b}`);
}
/* drag to select; onChange(a, b, done) */
export function bindStrip(onChange) {
  const el = $('#vstrip'); if (!el) return;
  const n = +el.dataset.n;
  const at = x => { const r = el.getBoundingClientRect(); return Math.max(1, Math.min(n, Math.floor((x - r.left) / r.width * n) + 1)); };
  let anchor = 0, last = [0, 0];
  el.addEventListener('pointerdown', e => { e.preventDefault(); el.setPointerCapture(e.pointerId); anchor = at(e.clientX); last = [anchor, anchor]; el.classList.add('drag'); paintStrip(anchor, anchor); onChange(anchor, anchor, false); });
  el.addEventListener('pointermove', e => { if (!anchor) return; const v = at(e.clientX), a = Math.min(anchor, v), b = Math.max(anchor, v); if (a !== last[0] || b !== last[1]) { last = [a, b]; paintStrip(a, b); onChange(a, b, false); } });
  const end = () => { if (!anchor) return; anchor = 0; el.classList.remove('drag'); onChange(last[0], last[1], true); };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  el.addEventListener('keydown', e => { // arrows move the range, shift+arrows grow it
    const r = el.getAttribute('aria-valuetext').match(/(\d+) to (\d+)/); if (!r) return;
    let a = +r[1], b = +r[2]; const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (!d) return; e.preventDefault();
    if (e.shiftKey) b = Math.max(a, Math.min(n, b + d)); else if (a + d >= 1 && b + d <= n) { a += d; b += d; }
    paintStrip(a, b); onChange(a, b, true);
  });
}
export { sname };
