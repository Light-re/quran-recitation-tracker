/* Quran Recitation Tracker
 * Live recognition: Web Speech API (ar-SA), continuous + interim results.
 * Matching: diacritic-stripped normalization + windowed fuzzy alignment
 * against the known expected text, so imperfect recognition of tajweed
 * recitation still tracks position reliably.
 */

// The index carries every sūrah's metadata and per-āyah word counts (33 KB);
// the text itself lives in data/s/<n>.json and is fetched the first time you
// open a sūrah, then kept for the session.
const INDEX = window.QURAN_INDEX;
const DATA = { basmala: INDEX.basmala, surahs: INDEX.surahs };
const surahCache = new Map();

async function loadSurahText(entry) {
  if (surahCache.has(entry.number)) return surahCache.get(entry.number);
  const res = await fetch(`data/s/${entry.number}.json`);
  const d = await res.json();
  surahCache.set(entry.number, d.ayahs);
  return d.ayahs;
}

// ---------------------------------------------------------------- Arabic normalization

function normalizeArabic(word) {
  return word
    // diacritics (tashkeel), Quranic annotation marks, superscript alef, tatweel
    .replace(/[ؐ-ًؚ-ٰٟۖ-ۭـ]/g, '')
    // unify alef variants (incl. wasla) and hamza carriers
    .replace(/[آأإٱ]/g, 'ا') // آ أ إ ٱ -> ا
    .replace(/ة/g, 'ه')                     // ة -> ه
    .replace(/ى/g, 'ي')                     // ى -> ي
    .replace(/ؤ/g, 'و')                     // ؤ -> و
    .replace(/ئ/g, 'ي')                     // ئ -> ي
    .replace(/ء/g, '')                           // standalone ء
    // drop anything that is not a base Arabic letter
    .replace(/[^ا-ي]/g, '');
}

function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = new Array(n + 1), cur = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
    [prev, cur] = [cur, prev];
  }
  return prev[n];
}

function similarity(a, b) {
  const maxLen = Math.max(a.length, b.length);
  if (!maxLen) return 0;
  return 1 - levenshtein(a, b) / maxLen;
}

// Short words must match near-exactly; longer words tolerate recognition noise
// (one edit up to 5 letters, two on longer words).
function matchThreshold(len) {
  if (len <= 2) return 0.99;
  if (len === 3) return 0.66;
  if (len <= 5) return 0.7;
  return 0.62;
}

// Attached pronoun suffixes — swapping one (ربنا → ربها) is exactly the kind
// of memorization mistake that must NOT be absorbed by fuzzy matching.
const PRONOUN_SUFFIXES = ['كما', 'هما', 'كم', 'هم', 'هن', 'كن', 'نا', 'ها', 'ك', 'ه', 'ي'];

function splitSuffix(w) {
  for (const s of PRONOUN_SUFFIXES) {
    if (w.length - s.length >= 2 && w.endsWith(s)) return [w.slice(0, w.length - s.length), s];
  }
  return [w, ''];
}

function stripAl(w) {
  return w.length >= 4 && w.startsWith('ال') ? w.slice(2) : w;
}

function wordSimilarity(a, b) {
  if (a === b) return 1;
  // Same stem with a different pronoun suffix is a substitution, never a match.
  const [stemA, sufA] = splitSuffix(a), [stemB, sufB] = splitSuffix(b);
  if (sufA !== sufB && stemA === stemB) return 0;
  let sim = similarity(a, b);
  // The recognizer often drops/adds the definite article; ال-stripped
  // agreement counts as a near-match.
  const a2 = stripAl(a), b2 = stripAl(b);
  if (a2 !== a || b2 !== b) sim = Math.max(sim, similarity(a2, b2) * 0.95);
  return sim;
}

// ---------------------------------------------------------------- App state

// ---------------------------------------------------------------- Settings & marks

const settings = Object.assign(
  { translit: false, tajweed: true, textMode: 'full', heatmap: false, theme: 'day',
    reciter: 'Muhammad_Ayyoub_128kbps', autoScroll: true },
  JSON.parse(localStorage.getItem('qrt-settings') || '{}')
);
if (settings.hidden) { settings.textMode = 'hidden'; delete settings.hidden; } // migrate
// Themes were dark/light before the Miḥrāb design; now day (parchment) / lamp.
if (settings.theme === 'dark') settings.theme = 'lamp';
if (settings.theme === 'light') settings.theme = 'day';

// Arabic-Indic numerals, as the design sets every āyah number.
function arNum(n) {
  return String(n).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[+d]);
}

function saveSettings() {
  localStorage.setItem('qrt-settings', JSON.stringify(settings));
}

function loadJson(key) {
  try { return JSON.parse(localStorage.getItem(key)) || {}; } catch (_) { return {}; }
}

function saveJson(key, v) {
  localStorage.setItem(key, JSON.stringify(v));
}

let marked = JSON.parse(localStorage.getItem('qrt-marked') || '{}');

function isMarked(surahId, n) {
  return (marked[surahId] || []).includes(n);
}

function toggleMark(surahId, n) {
  const list = marked[surahId] || (marked[surahId] = []);
  const i = list.indexOf(n);
  if (i >= 0) list.splice(i, 1); else list.push(n);
  localStorage.setItem('qrt-marked', JSON.stringify(marked));
  return i < 0;
}

const els = {
  picker: document.getElementById('picker'),
  reciter: document.getElementById('reciter'),
  grid: document.getElementById('surah-grid'),
  verses: document.getElementById('verses'),
  title: document.getElementById('surah-title'),
  titleAr: document.getElementById('surah-title-ar'),
  micBtn: document.getElementById('mic-btn'),
  themeBtn: document.getElementById('theme-btn'),
  brandBtn: document.getElementById('brand-btn'),
  progressBtn: document.getElementById('progress-btn'),
  progress: document.getElementById('progress'),
  progStreak: document.getElementById('prog-streak'),
  tallies: document.getElementById('tallies'),
  reviseList: document.getElementById('revise-list'),
  weakList: document.getElementById('weak-list'),
  masteryList: document.getElementById('mastery-list'),
  allList: document.getElementById('all-list'),
  surahSearch: document.getElementById('surah-search'),
  filterRow: document.getElementById('filter-row'),
  listCount: document.getElementById('list-count'),
  modeList: document.getElementById('mode-list'),
  railKnow: document.getElementById('rail-know'),
  toggleList: document.getElementById('toggle-list'),
  visRow: document.getElementById('vis-row'),
  loopPanel: document.getElementById('loop-panel'),
  loopFrom: document.getElementById('loop-from'),
  loopTo: document.getElementById('loop-to'),
  loopReps: document.getElementById('loop-reps'),
  loopStatus: document.getElementById('loop-status'),
  qariSelect: document.getElementById('qari-select'),
  qariRow: document.getElementById('qari-row'),
  recordings: document.getElementById('recordings'),
  resetBtn: document.getElementById('reset-btn'),
  playFullBtn: document.getElementById('playfull-btn'),
  backBtn: document.getElementById('back-btn'),
  status: document.getElementById('status'),
  modeName: document.getElementById('mode-name'),
  progLabel: document.getElementById('prog-label'),
  progFill: document.getElementById('prog-fill'),
  surahMeta: document.getElementById('surah-meta'),
  statLine: document.getElementById('stat-line'),
  resumeWrap: document.getElementById('resume-wrap'),
  resumeBtn: document.getElementById('resume-btn'),
  resumeName: document.getElementById('resume-name'),
  ruler: document.getElementById('ruler'),
  astroTicks: document.getElementById('astro-ticks'),
  astroArm: document.getElementById('astro-arm'),
  astroCount: document.getElementById('astro-count'),
  astroTotal: document.getElementById('astro-total'),
  astroFlagged: document.getElementById('astro-flagged'),
  mainCol: document.getElementById('main-col'),
  lens: document.getElementById('lens'),
  lensAr: document.getElementById('lens-ar'),
  lensTl: document.getElementById('lens-tl'),
  lensRule: document.getElementById('lens-rule'),
  lensSwatch: document.getElementById('lens-swatch'),
  lensRname: document.getElementById('lens-rname'),
  doneBanner: document.getElementById('done-banner'),
  speechWarning: document.getElementById('speech-warning'),
};

const PLAY_ICON = '<svg width="24" height="24" viewBox="0 0 24 24" fill="var(--gold)"><path d="M6 3 20 12 6 21Z"></path></svg>';
const STOP_ICON = '<svg width="19" height="19" viewBox="0 0 19 19" fill="var(--gold)"><rect x="2" y="2" width="15" height="15"></rect></svg>';
const SM_PLAY = '<svg width="13" height="14" viewBox="0 0 12 13" fill="currentColor"><path d="M2 1 11 6.5 2 12Z"></path></svg>';
const SM_PAUSE = '<svg width="13" height="14" viewBox="0 0 12 13" fill="currentColor"><path d="M1 1h3.5v11H1ZM7.5 1H11v11H7.5Z"></path></svg>';
const STAR_ICON = '<svg width="14" height="14" viewBox="0 0 12 12" fill="currentColor"><path d="M6 0 7.6 4.4 12 6 7.6 7.6 6 12 4.4 7.6 0 6 4.4 4.4Z"></path></svg>';

// Tajwīd rule names for the word lens, keyed by the markup class in data.js.
const RULE_NAMES = {
  ghunnah: 'Ghunnah', ikhafa: 'Ikhfāʾ', ikhafa_shafawi: 'Ikhfāʾ shafawī',
  idgham_ghunnah: 'Idghām w/ ghunnah', idgham_wo_ghunnah: 'Idghām w/o ghunnah',
  idgham_shafawi: 'Idghām shafawī', iqlab: 'Iqlāb', qalaqah: 'Qalqalah',
  madda_normal: 'Madd — 2', madda_permissible: 'Madd — 2/4/6',
  madda_obligatory: 'Madd — 4/5', madda_necessary: 'Madd — 6',
  ham_wasl: 'Hamzat al-waṣl', laam_shamsiyah: 'Lām shamsiyya', slnt: 'Silent',
};

let words = [];        // matchable word objects: { el, norm, status, ayahIdx, counted }
let textSpans = [];    // every word span: { el, plain, tj } for tajweed/plain swap
let currentSurah = null;
let ayahRanges = [];   // per rendered block: { start, end, number, block, audio }

// Rendered views stay alive per surah for the session, so leaving a surah and
// coming back (in-app button, browser back/forward, deep link) keeps your
// progress — recited words, position, skips — instead of starting over.
// Cleared on reload; long-term results live in error memory (localStorage).
const sessions = new Map();

// Practice-mode state. mode: follow | lnr (listen & repeat) | loop.
// range is the word span being drilled; loopSel the tapped ayah selection.
const drill = {
  mode: 'follow',
  range: null,
  loopSel: null,   // { from, to } ayah indices
  awaiting: false, // rep finished, next rep not yet started
  loop: { target: 5, visible: 2, clean: 0, attempts: 0 },
};

// everyayah.com directory names, all verified to exist.
const RECITERS = [
  { id: 'Muhammad_Ayyoub_128kbps', name: 'Muhammad Ayyub' },
  { id: 'Yasser_Ad-Dussary_128kbps', name: 'Yasser Ad-Dussari' },
  { id: 'Husary_128kbps', name: 'Al-Husary' },
  { id: 'Alafasy_128kbps', name: 'Alafasy' },
  { id: 'Abdul_Basit_Murattal_192kbps', name: 'Abdul Basit' },
  { id: 'Minshawy_Murattal_128kbps', name: 'Al-Minshawi' },
  { id: 'Abdurrahmaan_As-Sudais_192kbps', name: 'As-Sudais' },
];

function reciterName() {
  const r = RECITERS.find(r => r.id === settings.reciter);
  return r ? r.name : settings.reciter;
}

function ayahAudioUrl(surahNumber, ayahNumber) {
  const pad = (n) => String(n).padStart(3, '0');
  return `https://everyayah.com/data/${settings.reciter}/${pad(surahNumber)}${pad(ayahNumber)}.mp3`;
}
let pos = 0;           // index into words[] of the next expected word
let strayCount = 0;    // consecutive final tokens that matched nothing
let strayBuffer = [];  // those tokens themselves (normalized), for re-anchoring
let provisional = [];  // gaps awaiting confirmation: [{ i, kind }]
let relocCooldown = 0; // commits left before another whole-surah relocation
let stats = { flags: 0 };
let listening = false;
let recognition = null;
let scrollTimer = null;

const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;

// ---------------------------------------------------------------- Picker

// Your working set — the sūrahs pinned to the top of the index. Starts as the
// ones this app was built around; the ★ on a card adds or removes any sūrah.
const DEFAULT_PINNED = ['s55', 's67', 's61', 's112', 's113', 's114', 's76', 's75', 's56', 's18'];
let pinned = JSON.parse(localStorage.getItem('qrt-pinned') || 'null') || DEFAULT_PINNED.slice();

function togglePinned(id) {
  const i = pinned.indexOf(id);
  if (i >= 0) pinned.splice(i, 1); else pinned.push(id);
  localStorage.setItem('qrt-pinned', JSON.stringify(pinned));
}

// Self-assessment: what *you* say you know, independent of what the tracker
// measured. 'memorised' | 'learning' | undefined.
let known = JSON.parse(localStorage.getItem('qrt-known') || '{}');

function setKnown(id, level) {
  if (level) known[id] = { level, ts: Date.now() };
  else delete known[id];
  localStorage.setItem('qrt-known', JSON.stringify(known));
}

const NICHE_SVG = (w, h) => `<svg width="${w}" height="${h}" viewBox="0 0 38 48" fill="none"
  stroke="var(--gold)" stroke-width="1" preserveAspectRatio="none"><path d="M2 47V19Q2 5 19 1Q36 5 36 19V47"></path></svg>`;

function surahMetaLine(s) {
  return [s.wc.length + ' āyāt', s.place, 'juzʾ ' + s.juz].join(' · ');
}

function buildPicker() {
  if (!SpeechRec) els.speechWarning.style.display = 'block';
  els.grid.innerHTML = '';

  let totalAyat = 0, flaggedAll = 0;
  for (const s of DATA.surahs) { totalAyat += s.wc.length; flaggedAll += reviewCount(s.id); }
  els.statLine.textContent =
    `${DATA.surahs.length} sūrahs · ${totalAyat} āyāt · ${flaggedAll} due for revision`;

  const last = localStorage.getItem('qrt-last');
  const lastS = last && DATA.surahs.find(s => s.id === last);
  els.resumeWrap.style.display = lastS ? 'flex' : 'none';
  if (lastS) {
    els.resumeName.textContent = lastS.name;
    els.resumeBtn.onclick = () => { location.hash = '#/surah/' + lastS.id; };
  }

  const pinnedSet = DATA.surahs.filter(s => pinned.includes(s.id));
  renderCards(pinnedSet.length ? pinnedSet : DATA.surahs.slice(0, 10));
  buildFilterChips();
  renderAllList(els.surahSearch.value, listFilter);
}

// Two plainly-labelled buttons; clicking the active one clears it.
function knowControl(s, onChange) {
  const wrap = document.createElement('div');
  wrap.className = 'know-row';
  const cur = known[s.id] && known[s.id].level;
  wrap.innerHTML = `<span class="know-lab">I know it:</span>`;
  for (const [level, label] of [['learning', 'Learning'], ['memorised', 'Memorised']]) {
    const b = document.createElement('button');
    b.className = 'know-btn' + (cur === level ? ' on' : '');
    b.textContent = label;
    b.title = cur === level ? 'Click again to clear' : `Mark this sūrah as ${label.toLowerCase()}`;
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      setKnown(s.id, cur === level ? '' : level);
      if (onChange) onChange();
    });
    wrap.appendChild(b);
  }
  return wrap;
}

function surahCard(s) {
  const stars = (marked[s.id] || []).length;
  const review = reviewCount(s.id);
  const card = document.createElement('div');
  card.className = 'surah-card';
  const main = document.createElement('button');
  main.className = 'card-main';
  main.innerHTML = `
    <div class="top">
      <div class="niche">${NICHE_SVG(38, 48)}<span>${arNum(s.number)}</span></div>
      <div class="name-ar">${s.arabicName}</div>
    </div>
    <div class="name-en">${s.name}</div>
    <div class="meaning">${s.meaning || ''}</div>
    <div class="foot">
      <span class="meta">${surahMetaLine(s)}</span>
      <span class="tags">
        ${stars ? `<span class="tag-star">${STAR_ICON}${stars}</span>` : ''}
        ${review ? `<span class="tag-review"><svg width="9" height="9" viewBox="0 0 10 10" fill="var(--brick)"><path d="M5 0 10 5 5 10 0 5Z"></path></svg>${review}</span>` : ''}
      </span>
    </div>`;
  main.addEventListener('click', () => { location.hash = '#/surah/' + s.id; });
  card.append(main, knowControl(s, refreshIndex));
  return card;
}

function refreshIndex() {
  renderCards(DATA.surahs.filter(x => pinned.includes(x.id)));
  renderAllList(els.surahSearch.value, listFilter);
}

function renderCards(list) {
  els.grid.innerHTML = '';
  for (const s of list) els.grid.appendChild(surahCard(s));
}

const LIST_FILTERS = [
  ['all', 'All 114'],
  ['pinned', 'My selection'],
  ['learning', 'Learning'],
  ['memorised', 'Memorised'],
  ['due', 'Needs revision'],
];
let listFilter = 'all';

function buildFilterChips() {
  els.filterRow.innerHTML = '';
  for (const [id, label] of LIST_FILTERS) {
    const b = document.createElement('button');
    b.className = 'vis-btn' + (listFilter === id ? ' on' : '');
    b.textContent = label;
    b.addEventListener('click', () => {
      listFilter = id;
      buildFilterChips();
      renderAllList(els.surahSearch.value, listFilter);
    });
    els.filterRow.appendChild(b);
  }
}

// The full muṣḥaf, searchable and filterable, under the pinned cards.
function renderAllList(filter, mode) {
  const q = (filter || '').trim().toLowerCase();
  const rows = DATA.surahs.filter(s => {
    const k = known[s.id] && known[s.id].level;
    if (mode === 'pinned' && !pinned.includes(s.id)) return false;
    if (mode === 'learning' && k !== 'learning') return false;
    if (mode === 'memorised' && k !== 'memorised') return false;
    if (mode === 'due' && !reviewCount(s.id)) return false;
    if (!q) return true;
    return s.name.toLowerCase().includes(q) || (s.meaning || '').toLowerCase().includes(q) ||
           s.arabicName.includes(q) || String(s.number) === q;
  });

  els.allList.innerHTML = '';
  els.listCount.textContent = rows.length + (rows.length === 1 ? ' sūrah' : ' sūrahs');
  if (!rows.length) {
    els.allList.innerHTML = '<div class="empty-note">Nothing matches.</div>';
    return;
  }
  for (const s of rows) {
    const review = reviewCount(s.id);
    const row = document.createElement('div');
    row.className = 'srow' + (pinned.includes(s.id) ? ' pinned' : '');

    const pin = document.createElement('button');
    pin.className = 'pin';
    pin.innerHTML = STAR_ICON;
    pin.title = pinned.includes(s.id) ? 'Remove from your selection' : 'Keep in your selection';
    pin.addEventListener('click', () => {
      togglePinned(s.id);
      refreshIndex();
    });

    const open = document.createElement('button');
    open.className = 'open';
    open.innerHTML = `
      <span class="no">${s.number}</span>
      <span class="nm">${s.name}</span>
      <span class="mn">${s.meaning || ''}</span>
      <span class="ar">${s.arabicName}</span>
      <span class="cnt">${s.wc.length} āyāt${review ? ` · <b class="due">${review} due</b>` : ''}</span>`;
    open.addEventListener('click', () => { location.hash = '#/surah/' + s.id; });

    row.append(pin, open, knowControl(s, refreshIndex));
    els.allList.appendChild(row);
  }
}

// ---------------------------------------------------------------- Rendering

function renderAyahBlock(container, arabic, translation, transliteration, ayahNumber, isBasmala, tajweedWords, wordStats, ayahStats, wordTl) {
  const block = document.createElement('div');
  block.className = 'ayah' + (isBasmala ? ' basmala-block' : '');
  const ayahIdx = ayahRanges.length;
  const rangeStart = words.length;

  // margin column — āyah numeral in its niche, then the qari and star marks
  const marg = document.createElement('div');
  marg.className = 'marg';
  if (ayahNumber) {
    const niche = document.createElement('div');
    niche.className = 'niche';
    niche.innerHTML = NICHE_SVG(34, 43) + `<span>${arNum(ayahNumber)}</span>`;
    marg.appendChild(niche);
  }

  const col = document.createElement('div');
  col.className = 'ayah-col';
  const ar = document.createElement('div');
  ar.className = 'arabic';

  const tokens = arabic.split(/\s+/);
  let isFirstWord = true;
  let lastWordSpan = null;
  tokens.forEach((token, ti) => {
    const norm = normalizeArabic(token);
    const span = document.createElement('span');
    span.className = 'w';
    const tj = tajweedWords ? tajweedWords[ti] : null;
    if (tj) span.innerHTML = tj; else span.textContent = token;
    textSpans.push({ el: span, plain: token, tj });
    ar.appendChild(span);
    ar.appendChild(document.createTextNode(' '));
    if (norm) {
      const w = { el: span, norm, plain: token, status: 'pending', ayahIdx, counted: false };
      const idx = words.length;
      words.push(w);
      lastWordSpan = span;
      const tlWord = wordTl && wordTl[ti];
      if (tlWord) span.dataset.tl = tlWord;
      if (isFirstWord) { span.classList.add('first-w'); isFirstWord = false; }
      const stat = wordStats && wordStats[idx];
      if (stat && stat.s >= 2 && stat.b > 0) {
        span.dataset.heat = '1';
        span.style.setProperty('--heat-pct', Math.round(Math.min(0.72, (stat.b / stat.s)) * 72) + '%');
      }
      span.addEventListener('click', () => onWordClick(idx));
      span.addEventListener('mouseenter', () => showLens(span, token, tlWord));
      span.addEventListener('mouseleave', hideLens);
    }
  });

  // the āyah's closing rosette rides with its last word
  if (ayahNumber && lastWordSpan) {
    const ros = document.createElement('span');
    ros.className = 'rosette';
    ros.textContent = arNum(ayahNumber);
    lastWordSpan.appendChild(ros);
  }

  col.appendChild(ar);

  const stack = document.createElement('div');
  stack.className = 'stack';
  const tl = document.createElement('div');
  tl.className = 'translit';
  tl.textContent = transliteration;
  const tr = document.createElement('div');
  tr.className = 'translation';
  tr.textContent = translation;
  stack.append(tl, tr);
  col.appendChild(stack);

  if (ayahNumber && currentSurah) {
    const play = document.createElement('button');
    play.className = 'icon-btn play-btn';
    play.innerHTML = SM_PLAY;
    play.title = 'Hear this āyah';
    play.addEventListener('click', () => playAyah(ayahIdx));

    const star = document.createElement('button');
    star.className = 'icon-btn star-btn';
    star.innerHTML = STAR_ICON;
    const on = isMarked(currentSurah.id, ayahNumber);
    star.classList.toggle('on', on);
    star.title = 'Mark this āyah to work on';
    star.addEventListener('click', () => {
      const nowOn = toggleMark(currentSurah.id, ayahNumber);
      star.classList.toggle('on', nowOn);
    });
    marg.append(play, star);

    const a = ayahStats && ayahStats[ayahNumber];
    if (a && a.lastErrors > 0) {
      const dot = document.createElement('span');
      dot.className = 'review-dot';
      dot.title = `${a.lastErrors} mistake${a.lastErrors > 1 ? 's' : ''} last attempt`;
      marg.appendChild(dot);
    }
  }

  if (currentSurah) {
    ayahRanges.push({
      start: rangeStart,
      end: words.length,
      number: isBasmala ? null : ayahNumber,
      block, playBtn: marg.querySelector('.play-btn'),
      // URL is computed at play time so switching qari applies immediately.
      audioKey: isBasmala ? [1, 1] : [currentSurah.surahNumber, ayahNumber],
    });
  }

  block.append(marg, col);
  container.appendChild(block);
}

// ---------------------------------------------------------------- word lens

function showLens(span, token, tl) {
  const tag = span.querySelector('tajweed');
  const rule = tag ? tag.className : null;
  els.lensAr.textContent = token;
  els.lensTl.textContent = tl || '';
  els.lensTl.style.display = tl ? '' : 'none';
  const named = rule && RULE_NAMES[rule];
  els.lensRule.classList.toggle('on', !!named);
  if (named) {
    els.lensRname.textContent = named;
    els.lensSwatch.style.background = `var(--tj-${ruleGroup(rule)})`;
  }
  const r = span.getBoundingClientRect();
  els.lens.style.left = Math.min(Math.max(r.left + r.width / 2, 190), window.innerWidth - 190) + 'px';
  els.lens.style.top = (r.top - 10) + 'px';
  els.lens.classList.add('on');
}

function hideLens() { els.lens.classList.remove('on'); }

// map a markup class onto quran.com's pigment groups
function ruleGroup(cls) {
  if (['ghunnah', 'ikhafa', 'ikhafa_shafawi', 'idgham_ghunnah', 'idgham_shafawi', 'iqlab'].includes(cls)) return 'ghunna';
  if (cls === 'qalaqah') return 'qalqala';
  if (cls === 'madda_normal') return 'madd2';
  if (cls === 'madda_permissible') return 'madd246';
  if (cls === 'madda_obligatory') return 'madd45';
  if (cls === 'madda_necessary') return 'madd6';
  return 'silent';
}

// Stash the live view + tracking state of the surah being left.
function saveSession() {
  if (!currentSurah || !sessions.has(currentSurah.id)) return;
  const sess = sessions.get(currentSurah.id);
  sess.words = words;
  sess.textSpans = textSpans;
  sess.ayahRanges = ayahRanges;
  sess.pos = pos;
  sess.strayCount = strayCount;
  sess.strayBuffer = strayBuffer;
  sess.provisional = provisional;
  sess.stats = stats;
  sess.scrollY = els.mainCol.scrollTop;
}

// Error memory changes while you're away (or in another surah), so the
// heatmap tints and review dots of a restored view are recomputed.
function refreshMemoryMarks(surahId) {
  const wordStats = loadJson('qrt-wordstats')[surahId] || {};
  words.forEach((w, i) => {
    const st = wordStats[i];
    const heat = (st && st.s >= 2 && st.b > 0)
      ? Math.min(0.5, (st.b / st.s) * 0.65).toFixed(3) : '';
    if (heat) w.el.style.setProperty('--heat', heat);
    else w.el.style.removeProperty('--heat');
  });

  const ayahStats = loadJson('qrt-ayahstats')[surahId] || {};
  for (const r of ayahRanges) {
    const old = r.block.querySelector('.review-dot');
    if (old) old.remove();
    const a = r.number !== null && ayahStats[r.number];
    if (a && a.lastErrors > 0) {
      const dot = document.createElement('span');
      dot.className = 'review-dot';
      dot.textContent = '●';
      dot.title = `${a.lastErrors} mistake${a.lastErrors > 1 ? 's' : ''} last attempt — review this ayah`;
      r.block.appendChild(dot);
    }
  }
}

async function openSurah(s) {
  flushStats(); // settle the previous surah's session into error memory
  stopListening();
  stopQariPlayback();
  stopMyPlayback();
  saveSession();

  const cached = sessions.get(s.id);
  if (!cached) {
    setStatus('Opening ' + s.name + '…');
    try {
      s.ayahs = await loadSurahText(s);
    } catch (_) {
      setStatus('Could not load ' + s.name + '.', true);
      return;
    }
  }
  if (cached) {
    // Restore the surah exactly as it was left.
    for (const other of sessions.values()) other.container.style.display = 'none';
    cached.container.style.display = '';
    currentSurah = s;
    words = cached.words;
    textSpans = cached.textSpans;
    ayahRanges = cached.ayahRanges;
    pos = cached.pos;
    strayCount = cached.strayCount;
    strayBuffer = cached.strayBuffer;
    provisional = cached.provisional || [];
    relocCooldown = 0;
    stats = cached.stats;
  } else {
    const container = document.createElement('div');
    for (const other of sessions.values()) other.container.style.display = 'none';
    els.verses.appendChild(container);
    currentSurah = s;
    words = [];
    textSpans = [];
    ayahRanges = [];
    pos = 0;
    strayCount = 0;
    strayBuffer = [];
    provisional = [];
    relocCooldown = 0;
    stats = { flags: 0 };

    const wordStats = loadJson('qrt-wordstats')[s.id] || {};
    const ayahStats = loadJson('qrt-ayahstats')[s.id] || {};
    if (s.hasBasmala) {
      renderAyahBlock(container, DATA.basmala.arabic, DATA.basmala.translation,
        DATA.basmala.transliteration, null, true, DATA.basmala.tajweed, wordStats, null, DATA.basmala.wordTl);
    }
    for (const a of s.ayahs) {
      renderAyahBlock(container, a.arabic, a.translation, a.transliteration, a.number, false, a.tajweed, wordStats, ayahStats, a.wordTl);
    }
    sessions.set(s.id, { container });
  }

  setMode('follow'); // drills don't survive navigation; word progress does
  els.doneBanner.style.display = 'none';
  els.title.textContent = s.name;
  els.titleAr.textContent = s.arabicName;
  els.surahMeta.textContent = surahMetaLine(s);
  els.picker.style.display = 'none';
  els.progress.classList.remove('on');
  els.reciter.classList.add('on');
  localStorage.setItem('qrt-last', s.id);
  applySettings();
  refreshMemoryMarks(s.id);
  buildRailKnow(s);
  buildLoopControls();
  buildRuler();
  updateCurrentMarker();
  updateStats();
  renderRecordings(s.id);
  getQdcTimings(); // prefetch word timings so the first qari play is instant
  els.mainCol.scrollTop = cached ? (cached.scrollY || 0) : 0;
  setStatus(cached && pos > 0
    ? 'Picked up where you left off — press play to continue.'
    : 'Microphone off. Press play to begin reciting.');
}

// Your own verdict on this sūrah, right where you finish reciting it.
function buildRailKnow(s) {
  els.railKnow.innerHTML = '<div class="rail-label">Your own verdict</div>';
  els.railKnow.appendChild(knowControl(s, () => buildRailKnow(s)));
}

// ---------------------------------------------------------------- rail instruments

// Right-edge āyah ruler: one key per āyah, flagged ones dotted.
function buildRuler() {
  els.ruler.innerHTML = '';
  const ayahStats = loadJson('qrt-ayahstats')[currentSurah.id] || {};
  ayahRanges.forEach((r, i) => {
    if (r.number === null) return;
    const b = document.createElement('button');
    b.className = 'rk';
    const a = ayahStats[r.number];
    if (a && a.lastErrors > 0) b.classList.add('flag');
    b.innerHTML = `<span>${arNum(r.number)}</span><span class="dot"></span>`;
    b.title = 'Go to āyah ' + r.number;
    b.addEventListener('click', () => {
      jumpTo(r.start);
      scrollToWord(r.start, true);
    });
    r.rulerKey = b;
    els.ruler.appendChild(b);
  });
}

// The astrolabe: one tick per āyah — gold when recited clean, brick when it
// carried mistakes — with the arm pointing at where you are now.
function updateAstro() {
  if (!ayahRanges.length) return;
  const real = ayahRanges.filter(r => r.number !== null);
  const N = real.length, C = 70;
  let clean = 0, flagged = 0, curIdx = 0;
  const ticks = real.map((r, i) => {
    let touched = 0, bad = 0;
    for (let j = r.start; j < r.end; j++) {
      const st = words[j].status;
      if (st === 'pending' || st === 'tentative') continue;
      touched++;
      if (st !== 'correct') bad++;
    }
    const done = touched >= (r.end - r.start) / 2;
    const ok = done && bad === 0;
    if (ok) clean++; else if (done) flagged++;
    if (pos >= r.start && pos < r.end) curIdx = i;
    const ang = (-90 + i * 360 / N) * Math.PI / 180;
    const r0 = done ? 55 : 60, r1 = 66;
    const x0 = (C + Math.cos(ang) * r0).toFixed(1), y0 = (C + Math.sin(ang) * r0).toFixed(1);
    const x1 = (C + Math.cos(ang) * r1).toFixed(1), y1 = (C + Math.sin(ang) * r1).toFixed(1);
    const col = ok ? 'var(--gold)' : (done ? 'var(--brick)' : 'var(--rule-2)');
    return `<path d="M${x0} ${y0}L${x1} ${y1}" stroke="${col}" stroke-width="${done ? 2.4 : 1}"></path>`;
  });
  els.astroTicks.innerHTML = ticks.join('');
  els.astroArm.style.transform = `rotate(${curIdx * 360 / N}deg)`;
  els.astroCount.textContent = clean + '/' + N;
  const here = real[curIdx];
  els.astroTotal.textContent = 'āyah ' + (here ? here.number : 1);
  els.astroFlagged.textContent = flagged + ' flagged';

  // footer progress + ruler highlight follow the same position
  els.progLabel.textContent = `āyah ${here ? here.number : 1} of ${real.length ? real[real.length - 1].number : 1}`;
  els.progFill.style.width = ((curIdx + 1) / N * 100) + '%';
  real.forEach((r, i) => {
    if (r.rulerKey) r.rulerKey.classList.toggle('on', i === curIdx);
    r.block.classList.toggle('here', i === curIdx && listening);
  });
}

const VIS_OPTS = [['full', 'All'], ['first', 'First only'], ['hidden', 'Blank']];

function applySettings() {
  const b = document.body;
  b.dataset.theme = settings.theme === 'lamp' ? 'lamp' : 'day';
  els.themeBtn.textContent = settings.theme === 'lamp' ? 'Daylight' : 'Lamplight';
  b.classList.toggle('show-translit', settings.translit);
  b.classList.toggle('text-hidden', settings.textMode === 'hidden');
  b.classList.toggle('text-first', settings.textMode === 'first');
  b.classList.toggle('heatmap', settings.heatmap);
  b.classList.toggle('tajweed-off', !settings.tajweed);
  buildToggles();
}

// The rail's checkbox list and the "words shown" segmented control.
function buildToggles() {
  const defs = [
    ['Tajwīd pigments', 'tajweed'],
    ['Transliteration line', 'translit'],
    ['Mistake heatmap', 'heatmap'],
    ['Follow my place', 'autoScroll'],
    ['Lamplight', 'theme'],
  ];
  els.toggleList.innerHTML = '';
  for (const [label, key] of defs) {
    const on = key === 'theme' ? settings.theme === 'lamp' : !!settings[key];
    const btn = document.createElement('button');
    btn.className = 'tg' + (on ? ' on' : '');
    btn.innerHTML = `<span class="box"></span><span class="lab">${label}</span>`;
    btn.addEventListener('click', () => {
      if (key === 'theme') settings.theme = settings.theme === 'lamp' ? 'day' : 'lamp';
      else settings[key] = !settings[key];
      if (key === 'autoScroll' && settings.autoScroll) { userScrolledAt = 0; scrollToCurrent(); }
      saveSettings();
      applySettings();
    });
    els.toggleList.appendChild(btn);
  }

  els.visRow.innerHTML = '';
  for (const [id, label] of VIS_OPTS) {
    const btn = document.createElement('button');
    btn.className = 'vis-btn' + (settings.textMode === id ? ' on' : '');
    btn.textContent = label;
    btn.addEventListener('click', () => {
      settings.textMode = id;
      saveSettings();
      applySettings();
    });
    els.visRow.appendChild(btn);
  }
}

const MODE_DEFS = [
  { id: 'follow', label: 'Follow', desc: 'Recite freely — the page tracks you word by word.' },
  { id: 'lnr', label: 'Listen & repeat', desc: 'Hear an āyah, then say it back. Mistakes replay it.' },
  { id: 'loop', label: 'Loop', desc: 'Drill a range until you hit a clean-run target.' },
];

function buildModeList() {
  els.modeList.innerHTML = '';
  for (const d of MODE_DEFS) {
    const btn = document.createElement('button');
    btn.className = 'mode-btn' + (drill.mode === d.id ? ' on' : '');
    btn.dataset.mode = d.id;
    btn.innerHTML = `<span class="bar"></span><span><span class="lab">${d.label}</span>
      <span class="desc">${d.desc}</span></span>`;
    btn.addEventListener('click', () => setMode(d.id));
    els.modeList.appendChild(btn);
  }
  els.modeName.textContent = (MODE_DEFS.find(d => d.id === drill.mode) || MODE_DEFS[0]).label;
}

// Loop range selects list the surah's real āyah numbers.
function buildLoopControls() {
  const nums = ayahRanges.filter(r => r.number !== null).map(r => r.number);
  const fill = (sel, list, val) => {
    sel.innerHTML = '';
    for (const n of list) {
      const o = document.createElement('option');
      o.value = n; o.textContent = n;
      sel.appendChild(o);
    }
    sel.value = val;
  };
  if (!nums.length) return;
  fill(els.loopFrom, nums, nums[0]);
  fill(els.loopTo, nums, nums[Math.min(2, nums.length - 1)]);
  fill(els.loopReps, [1, 2, 3, 4, 5, 6, 7, 8, 9], 3);
  els.loopStatus.textContent = '0 of 3 clean';
}

// ---------------------------------------------------------------- Error memory
// Word/ayah results settle into localStorage when a session portion is done
// (leaving the surah, finishing, resetting, or completing a drill rep).
// words are counted once per settled status; re-recitation counts anew.

function flushStats() {
  if (!currentSurah || !words.length) return;
  const allW = loadJson('qrt-wordstats');
  const allA = loadJson('qrt-ayahstats');
  const sw = allW[currentSurah.id] || (allW[currentSurah.id] = {});
  const sa = allA[currentSurah.id] || (allA[currentSurah.id] = {});
  let any = false;
  for (const r of ayahRanges) {
    let touched = 0, errors = 0;
    for (let i = r.start; i < r.end; i++) {
      const w = words[i];
      if (w.counted || w.status === 'pending' || w.status === 'tentative') continue;
      const st = sw[i] || (sw[i] = { s: 0, b: 0 });
      if (!st.t) { st.t = w.plain; st.a = r.number; } // remember the word itself
      st.s++;
      if (w.status !== 'correct') { st.b++; errors++; }
      w.counted = true;
      touched++;
      any = true;
    }
    // Count an ayah attempt only when most of it was actually recited.
    if (r.number !== null && touched >= (r.end - r.start) / 2) {
      const a = sa[r.number] || (sa[r.number] = { attempts: 0, totalErrors: 0, lastErrors: 0, lastTs: 0 });
      a.attempts++;
      a.totalErrors += errors;
      a.lastErrors = errors;
      a.lastTs = Date.now();
    }
  }
  if (any) {
    saveJson('qrt-wordstats', allW);
    saveJson('qrt-ayahstats', allA);
    notepracticeDay();
  }
}

// ---------------------------------------------------------------- Progress model
// Everything below is derived from the same error memory the tracker writes.
// mastery  — how well an āyah is known (0–1); doesn't decay.
// interval — how long that mastery should hold before it needs airing again.
// overdue  — how far past that interval you are; drives the revision queue.

const DAY_MS = 86400000;
const clamp01 = (x) => Math.max(0, Math.min(1, x));

// Rebuild a surah's matchable-word list from data.js — same order the page
// renders, so word-stat indices line up.

// Word counts come from the index, so progress works without loading text.
function ayahWordCount(s, number) {
  return (s.wc && s.wc[number - 1]) || 1;
}

function ayahState(st, len) {
  if (!st || !st.attempts) {
    return { seen: false, mastery: 0, intervalDays: 0, overdue: 0, priority: 0, daysSince: 0 };
  }
  const avgErr = clamp01(st.totalErrors / (st.attempts * len));
  const lastErr = clamp01(st.lastErrors / len);
  // the most recent run counts most, but one lucky pass isn't mastery
  const accuracy = clamp01(1 - (0.65 * lastErr + 0.35 * avgErr));
  const exposure = Math.min(1, st.attempts / 3);
  const mastery = accuracy * exposure;
  // a well-known āyah can rest longer; a shaky one comes back tomorrow
  const intervalDays = Math.max(1, Math.round((0.6 + 3.4 * mastery) * Math.min(st.attempts, 5)));
  const daysSince = (Date.now() - (st.lastTs || 0)) / DAY_MS;
  const overdue = daysSince / intervalDays;
  // weaker and longer āyāt come up sooner
  const priority = overdue * (1.4 - mastery) * (1 + len / 60);
  return { seen: true, mastery, intervalDays, overdue, priority, daysSince, lastErrors: st.lastErrors };
}

function surahProgress(s) {
  const stats = loadJson('qrt-ayahstats')[s.id] || {};
  const ayat = (s.wc || []).map((len, i) => {
    const number = i + 1;
    return { number, len, ...ayahState(stats[number], len) };
  });
  const seen = ayat.filter(a => a.seen);
  const memorized = ayat.filter(a => a.mastery >= 0.8).length;
  const due = seen.filter(a => a.overdue >= 1).length;
  const avgMastery = ayat.reduce((n, a) => n + a.mastery, 0) / (ayat.length || 1);
  const weakest = seen.slice().sort((a, b) => a.mastery - b.mastery)[0] || null;
  const topPriority = seen.reduce((m, a) => Math.max(m, a.priority), 0);
  return { id: s.id, name: s.name, arabicName: s.arabicName, total: ayat.length,
           ayat, seen: seen.length, memorized, due, avgMastery, weakest, topPriority };
}

// What to revise now, across everything, most urgent first.
function reviewQueue(limit = 8) {
  const rows = [];
  for (const s of DATA.surahs) {
    const p = surahProgress(s);
    for (const a of p.ayat) {
      if (!a.seen || a.overdue < 1) continue;
      let reason;
      if (a.lastErrors > 0) reason = `${a.lastErrors} mistake${a.lastErrors > 1 ? 's' : ''} last time`;
      else if (a.daysSince >= 1) reason = `not recited in ${Math.round(a.daysSince)} day${Math.round(a.daysSince) === 1 ? '' : 's'}`;
      else reason = 'due again';
      rows.push({ surah: s, number: a.number, mastery: a.mastery, priority: a.priority, reason });
    }
  }
  rows.sort((x, y) => y.priority - x.priority);
  return rows.slice(0, limit);
}

// Words you've fumbled most often, anywhere. The word itself is stored with
// its stat when it's recorded, so this needs no surah text loaded.
function weakWords(limit = 12) {
  const all = loadJson('qrt-wordstats');
  const rows = [];
  for (const s of DATA.surahs) {
    const stats = all[s.id];
    if (!stats) continue;
    for (const idx in stats) {
      const st = stats[idx];
      if (!st || st.s < 2 || !st.b || !st.t) continue;
      rows.push({ token: st.t, ayahNumber: st.a, surah: s, rate: st.b / st.s, seen: st.s, bad: st.b });
    }
  }
  rows.sort((x, y) => y.rate - x.rate || y.bad - x.bad);
  return rows.slice(0, limit);
}

// Days you actually practised, for the streak.
function notepracticeDay() {
  const key = new Date().toISOString().slice(0, 10);
  const days = JSON.parse(localStorage.getItem('qrt-days') || '[]');
  if (!days.includes(key)) {
    days.push(key);
    localStorage.setItem('qrt-days', JSON.stringify(days.slice(-400)));
  }
}

function practiceStreak() {
  const days = JSON.parse(localStorage.getItem('qrt-days') || '[]');
  if (!days.length) return 0;
  const set = new Set(days);
  let n = 0;
  const d = new Date();
  // today doesn't have to be practised yet for yesterday's streak to stand
  if (!set.has(d.toISOString().slice(0, 10))) d.setDate(d.getDate() - 1);
  for (;;) {
    if (!set.has(d.toISOString().slice(0, 10))) break;
    n++;
    d.setDate(d.getDate() - 1);
  }
  return n;
}

// How many āyāt of a surah are due for revision right now.
function reviewCount(surahId) {
  const s = DATA.surahs.find(x => x.id === surahId);
  if (!s) return 0;
  const stats = loadJson('qrt-ayahstats')[surahId] || {};
  let n = 0;
  for (let i = 0; i < (s.wc || []).length; i++) {
    const st = stats[i + 1];
    if (st && ayahState(st, s.wc[i]).overdue >= 1) n++;
  }
  return n;
}

window.addEventListener('beforeunload', flushStats);

// ---------------------------------------------------------------- Word status helpers

function setWordStatus(i, status) {
  const w = words[i];
  if (!w) return;
  w.status = status;
  w.counted = false; // a fresh status counts anew in error memory
  w.el.classList.remove('correct', 'tentative', 'skipped', 'wrong', 'current', 'flagged');
  if (status !== 'pending') w.el.classList.add(status);
}

function clearTentative() {
  // Tentative marks can appear anywhere (relocation preview), so scan all.
  for (let i = 0; i < words.length; i++) {
    if (words[i].status === 'tentative') setWordStatus(i, 'pending');
  }
}

function updateCurrentMarker() {
  document.querySelectorAll('.w.current, .w.flagged').forEach(el =>
    el.classList.remove('current', 'flagged'));
  if (pos < words.length) {
    words[pos].el.classList.add(strayCount >= 2 ? 'flagged' : 'current');
  }
}

// Auto-scroll yields to you: any manual scroll (wheel, touch, arrow keys)
// suspends it, so you can read ahead without being yanked back. It resumes
// once you stop, and the toolbar toggle turns it off entirely.
const SCROLL_YIELD_MS = 8000;
let userScrolledAt = 0;

function noteUserScroll() { userScrolledAt = Date.now(); }
window.addEventListener('wheel', noteUserScroll, { passive: true });
window.addEventListener('touchmove', noteUserScroll, { passive: true });
window.addEventListener('keydown', (e) => {
  if (/^(Arrow|Page)/.test(e.code) || e.code === 'Home' || e.code === 'End') noteUserScroll();
}, { passive: true });

function autoScrollSuspended() {
  return !settings.autoScroll || Date.now() - userScrolledAt < SCROLL_YIELD_MS;
}

function scrollToCurrent() {
  scrollToWord(Math.min(pos, words.length - 1));
}

function scrollToWord(i, force) {
  if (!force && autoScrollSuspended()) return;
  if (scrollTimer) return;
  scrollTimer = setTimeout(() => {
    scrollTimer = null;
    if (!force && autoScrollSuspended()) return;
    const w = words[i];
    if (!w) return;
    // The page scrolls inside the main column, not the window.
    const box = els.mainCol.getBoundingClientRect();
    const rect = w.el.getBoundingClientRect();
    if (rect.top < box.top + 40 || rect.bottom > box.top + box.height * 0.72) {
      els.mainCol.scrollTo({
        top: els.mainCol.scrollTop + (rect.top - box.top) - box.height * 0.34,
        behavior: 'smooth',
      });
    }
  }, 250);
}

function onWordClick(i) {
  // While the qari plays (outside a drill), a tap seeks the playback: to the
  // exact word for timestamped reciters, to the ayah otherwise.
  if (audioPlaying && !drill.range) {
    seekQariToWord(i);
    return;
  }
  jumpTo(i);
}

function jumpTo(i) {
  // Continue from a chosen word: everything before it stays as-is,
  // it and everything after resets to pending.
  for (let j = i; j < words.length; j++) setWordStatus(j, 'pending');
  pos = i;
  strayCount = 0;
  strayBuffer = [];
  provisional = [];
  relocCooldown = 0;
  els.doneBanner.style.display = 'none';
  updateCurrentMarker();
  updateStats();
}

function updateStats() {
  updateAstro();
}

function checkDone() {
  if (pos < words.length) return;
  stopListening();
  flushStats();
  const skippedCount = words.filter(w => w.status === 'skipped').length;
  const wrongCount = words.filter(w => w.status === 'wrong').length;
  els.doneBanner.innerHTML =
    `<b>Finished!</b> ${words.filter(w => w.status === 'correct').length}/${words.length} words recited` +
    (wrongCount ? `, <span style="color:var(--red)">${wrongCount} wrong</span>` : '') +
    (skippedCount ? `, <span style="color:var(--amber)">${skippedCount} skipped</span>` : '') +
    (stats.flags ? `, ${stats.flags} mismatch alert${stats.flags > 1 ? 's' : ''}` : '') + '.';
  els.doneBanner.style.display = 'block';
}

// ---------------------------------------------------------------- Alignment engine

const WINDOW = 8;      // how many upcoming words a heard token may match (enough to catch a skipped short ayah)
const BACK_WINDOW = 2; // repeats of just-recited words are ignored silently
const POSITION_BIAS = 0.04; // prefer nearer words so we don't jump ahead
const LOCAL_BACK = 14; // how far back a cheap local re-anchor may look
const MIN_RELOC = 4;   // matched words required for a whole-surah relocation
const RELOC_COOLDOWN = 2; // commits to wait before relocating again

// Align recognized tokens against words[] starting at startPos.
// Returns { pos, matches:[wordIdx], skipped:[wordIdx], wrong:[wordIdx], strays }
// where `wrong` are expected words consumed by a non-matching spoken word
// (substitutions) and `strays` counts trailing unmatched spoken words.
function alignTokens(tokens, startPos) {
  let p = startPos;
  const matches = [], skipped = [], wrong = [];
  let strayTokens = [];

  for (const token of tokens) {
    const n = normalizeArabic(token);
    if (!n) continue;

    // Best forward match: threshold on raw similarity; position bias only
    // ranks qualifying candidates so we prefer the nearest plausible word.
    let best = -1, bestBiased = -Infinity, bestRaw = 0;
    for (let j = p, seen = 0; j < words.length && seen < WINDOW; j++, seen++) {
      const raw = wordSimilarity(n, words[j].norm);
      if (raw < matchThreshold(Math.max(n.length, words[j].norm.length))) continue;
      const biased = raw - POSITION_BIAS * seen;
      if (biased > bestBiased) { bestBiased = biased; best = j; bestRaw = raw; }
    }

    // Repeat of a just-recited word (user restarting after a pause, or a
    // stutter). Looks behind pos globally, across utterance boundaries.
    let repeatSim = 0;
    for (let j = Math.max(0, p - BACK_WINDOW); j < p; j++) {
      repeatSim = Math.max(repeatSim, wordSimilarity(n, words[j].norm));
    }

    // An exact repeat outranks a merely-fuzzy forward match — otherwise a
    // stuttered word latches onto a similar upcoming word and falsely
    // marks the words between as skipped.
    if (repeatSim === 1 && bestRaw < 1) continue;

    if (best >= 0) {
      // Expected words jumped over: the ones consumed by immediately
      // preceding stray tokens were substituted (wrong), the rest skipped.
      const jumped = [];
      for (let j = p; j < best; j++) jumped.push(j);
      const wrongCount = Math.min(strayTokens.length, jumped.length);
      wrong.push(...jumped.slice(0, wrongCount));
      skipped.push(...jumped.slice(wrongCount));
      matches.push(best);
      p = best + 1;
      strayTokens = [];
      continue;
    }

    if (repeatSim < 0.85) strayTokens.push(n);
  }
  return { pos: p, matches, skipped, wrong, strayTokens };
}

// Search the whole surah for where a run of unmatched spoken words actually
// is, so the reciter can start anywhere and a wrongly-advanced pointer can
// recover. Returns the best anchor index, or -1.
function findRelocation(tokens) {
  const q = findAnchor(tokens);
  if (q >= 0 || tokens.length <= 3) return q;
  // The first token may itself be misheard — retry without it.
  return findAnchor(tokens.slice(1));
}

// Strict search: the first token must match AT the anchor, each further token
// within 2 words of the previous, and most of the run must match. Long surahs
// repeat phrases constantly (Ar-Rahman's 31 refrains, Al-Kahf's length), so a
// weak match must never teleport the pointer: we demand several matched words,
// prefer forward anchors, and break ties by nearest.
function findAnchor(tokens) {
  const need = Math.max(MIN_RELOC, Math.ceil(tokens.length * 0.75));
  if (tokens.length < need) return -1;
  let bestQ = -1, bestScore = -Infinity;
  for (let q = 0; q < words.length; q++) {
    // The active forward window belongs to normal matching.
    if (q >= pos && q < pos + WINDOW) continue;
    if (wordSimilarity(tokens[0], words[q].norm) <
        matchThreshold(Math.max(tokens[0].length, words[q].norm.length))) continue;
    let p = q + 1, m = 1;
    for (let t = 1; t < tokens.length; t++) {
      const n = tokens[t];
      for (let j = p, seen = 0; j < words.length && seen < 2; j++, seen++) {
        if (wordSimilarity(n, words[j].norm) >= matchThreshold(Math.max(n.length, words[j].norm.length))) {
          m++;
          p = j + 1;
          break;
        }
      }
    }
    // Going backwards is the rarer intent (restarting a verse) — make it earn it.
    if (m < need || (q < pos && m < need + 1)) continue;
    const dist = Math.abs(q - pos);
    const score = m * 100 - dist / words.length - (q < pos ? 30 : 0);
    if (score > bestScore) { bestScore = score; bestQ = q; }
  }
  return bestQ;
}

function applyTentative(tokens) {
  clearTentative();
  const r = alignTokens(tokens, pos);
  for (const i of r.matches) setWordStatus(i, 'tentative');
  // Skips stay uncolored while tentative — interim text is too unstable to alarm on.
  if (r.matches.length > 0) {
    if (r.pos > pos) scrollToCurrent();
    return;
  }
  // Nothing matches at the pointer — preview where the reciter seems to be.
  if (drill.range) return; // no relocation while drilling
  const norms = tokens.map(normalizeArabic).filter(Boolean);
  if (norms.length < 3) return;
  const q = findRelocation(norms);
  if (q < 0) return;
  const rr = alignTokens(norms, q);
  for (const i of rr.matches) {
    if (words[i].status === 'pending') setWordStatus(i, 'tentative');
  }
  if (rr.matches.length) scrollToWord(rr.matches[0]);
}

// Gaps are painted one utterance late: a word is only called skipped/wrong
// once the next utterance confirms you really moved past it. Recognizers drop
// words constantly, and an unconfirmed gap usually means a dropped word, not
// a mistake — so it stays quiet instead of turning the page red.
function settleGaps(untilPos) {
  for (const g of provisional) {
    if (g.i < untilPos && words[g.i].status === 'pending') setWordStatus(g.i, g.kind);
  }
  provisional = [];
}

function discardGaps() {
  for (const g of provisional) {
    if (words[g.i].status === g.kind) setWordStatus(g.i, 'pending');
  }
  provisional = [];
}

// Clear false marks over a span without erasing words you actually recited.
function clearMarksBetween(from, to) {
  for (let j = from; j < to; j++) {
    if (words[j].status === 'skipped' || words[j].status === 'wrong' || words[j].status === 'tentative') {
      setWordStatus(j, 'pending');
    }
  }
}

function commitTokens(tokenAlternatives) {
  // Match against the primary transcript — what the reciter most likely said.
  // Alternatives often contain the recognizer's language-model "correction"
  // toward the actual verse text, so using them per-word would mask real
  // mistakes; they only rescue an utterance where nothing matched at all.
  let bestResult = alignTokens(tokenAlternatives[0], pos);
  if (bestResult.matches.length === 0) {
    for (const tokens of tokenAlternatives.slice(1)) {
      const r = alignTokens(tokens, pos);
      if (r.matches.length > bestResult.matches.length) bestResult = r;
    }
  }

  const hadFlag = strayCount >= 2;
  clearTentative();

  const currentNorms = tokenAlternatives[0].map(normalizeArabic).filter(Boolean);
  const probe = bestResult.matches.length === 0 ? strayBuffer.concat(currentNorms) : currentNorms;
  let result = bestResult;
  let anchoredAt = -1;

  // Step 1 — cheap local re-anchor. The pointer over-advancing (a misheard
  // word matching something further on) is far more common than the reciter
  // actually being elsewhere, so first try re-reading this same utterance
  // from a little way back. Bounded, so it can never teleport.
  if (!drill.range && bestResult.matches.length === 0 && pos > 0) {
    const from = Math.max(0, pos - LOCAL_BACK);
    const local = alignTokens(probe, from);
    if (local.matches.length >= 2) {
      result = local;
      anchoredAt = from;
    }
  }

  // Step 2 — whole-surah relocation, only when genuinely lost: several
  // unplaceable words in a row, no local explanation, and not straight after
  // a previous relocation (which would let it ping-pong between refrains).
  if (!drill.range && anchoredAt < 0 && relocCooldown === 0 &&
      bestResult.matches.length === 0 && probe.length >= MIN_RELOC) {
    const q = findRelocation(probe);
    if (q >= 0) {
      const r2 = alignTokens(probe, q);
      if (r2.matches.length >= MIN_RELOC && r2.matches.length > bestResult.matches.length) {
        result = r2;
        anchoredAt = q;
        relocCooldown = RELOC_COOLDOWN;
      }
    }
  }

  if (relocCooldown > 0) relocCooldown--;

  if (anchoredAt >= 0 && anchoredAt < pos) {
    // Re-anchored backwards: the marks we made getting ahead were wrong.
    discardGaps();
    clearMarksBetween(anchoredAt, pos);
  }

  // Confirm the previous utterance's gaps only if we've now moved past them.
  if (result.matches.length > 0) settleGaps(result.matches[0]);

  for (const i of result.matches) setWordStatus(i, 'correct');
  // This utterance's gaps stay unpainted until the next one confirms them.
  provisional = [
    ...result.wrong.map(i => ({ i, kind: 'wrong' })),
    ...result.skipped.map(i => ({ i, kind: 'skipped' })),
  ].filter(g => words[g.i].status === 'pending');
  pos = result.pos;

  // Unmatched words that not even relocation could place accumulate across
  // utterances; two in a row means the reciter is somewhere the text isn't.
  strayBuffer = result.matches.length === 0
    ? strayBuffer.concat(result.strayTokens)
    : result.strayTokens.slice();
  strayCount = strayBuffer.length;
  if (strayCount >= 2 && !hadFlag) stats.flags++;

  updateCurrentMarker();
  updateStats();
  scrollToCurrent();
  if (drill.range) checkDrillProgress();
  else checkDone();
}

// ---------------------------------------------------------------- Qari audio
// Ayah-by-ayah MP3s from everyayah.com. While the qari plays, recognition is
// suspended (it would transcribe his voice) and the session recorder pauses.

const qariAudio = new Audio();
let audioPlaying = false;
let qariPlaylist = null; // { i } everyayah chain, { continuous } QDC full-surah

// quran.com (QDC) recitation ids for reciters they host — these come with
// word-level timestamps, enabling exact-word highlighting during playback.
// Reciters not listed (Muhammad Ayyub) fall back to everyayah per-ayah audio
// with verse-level highlighting.
const QDC_IDS = {
  'Yasser_Ad-Dussary_128kbps': 97,
  'Husary_128kbps': 6,
  'Alafasy_128kbps': 7,
  'Abdul_Basit_Murattal_192kbps': 2,
  'Minshawy_Murattal_128kbps': 9,
  'Abdurrahmaan_As-Sudais_192kbps': 3,
};
const qdcCache = {};

// One full-surah MP3 + per-verse timestamps + word segments [n, from, to].
async function getQdcTimings() {
  const id = QDC_IDS[settings.reciter];
  if (!id || !currentSurah) return null;
  const key = id + ':' + currentSurah.surahNumber;
  if (key in qdcCache) return qdcCache[key];
  try {
    const res = await fetch(`https://api.qurancdn.com/api/qdc/audio/reciters/${id}/audio_files?chapter=${currentSurah.surahNumber}&segments=true`);
    const f = (await res.json()).audio_files[0];
    const verses = {};
    for (const v of f.verse_timings) {
      verses[parseInt(v.verse_key.split(':')[1], 10)] =
        { from: v.timestamp_from, to: v.timestamp_to, segments: v.segments || [] };
    }
    qdcCache[key] = { url: f.audio_url, verses };
  } catch (_) {
    qdcCache[key] = null; // offline or API change — everyayah fallback
  }
  return qdcCache[key];
}

// ---- Playback position tracker: verse edge-glow + word karaoke highlight.

let qariTracker = null;

function startTracker(verses, stopAtMs, onStop) {
  stopTracker();
  // setInterval, not requestAnimationFrame: rAF freezes in hidden tabs, which
  // would also freeze the stop-at-verse-end check that Listen & repeat needs.
  const step = () => {
    const t = qariTracker;
    if (!t) return;
    const ms = qariAudio.currentTime * 1000;
    if (ms >= t.stopAtMs) {
      try { qariAudio.pause(); } catch (_) {}
      const cb = t.onStop;
      stopTracker();
      if (cb) cb();
      return;
    }
    updateQariHighlight(ms);
  };
  qariTracker = { verses, stopAtMs, onStop, wordEl: null, blockIdx: -1, lastActive: null, timer: setInterval(step, 50) };
}

function stopTracker() {
  const t = qariTracker;
  if (t && t.blockIdx >= 0 && ayahRanges[t.blockIdx] && ayahRanges[t.blockIdx].playBtn) {
    ayahRanges[t.blockIdx].playBtn.classList.remove('playing');
    ayahRanges[t.blockIdx].playBtn.innerHTML = SM_PLAY;
  }
  if (!t) return;
  clearInterval(t.timer);
  if (t.wordEl) t.wordEl.classList.remove('qari');
  if (t.blockIdx >= 0 && ayahRanges[t.blockIdx]) {
    ayahRanges[t.blockIdx].block.classList.remove('qari-playing');
  }
  qariTracker = null;
}

function updateQariHighlight(ms) {
  const t = qariTracker;
  if (!t) return;
  let active = t.lastActive; // hold through inter-verse pauses
  for (const v of t.verses) {
    if (v.from < 0 || (ms >= v.from && ms < v.to)) { active = v; break; }
  }
  if (!active) return;
  t.lastActive = active;

  if (active.ayahIdx !== t.blockIdx) {
    const prev = ayahRanges[t.blockIdx];
    if (t.blockIdx >= 0 && prev) {
      prev.block.classList.remove('qari-playing');
      if (prev.playBtn) { prev.playBtn.classList.remove('playing'); prev.playBtn.innerHTML = SM_PLAY; }
    }
    const now = ayahRanges[active.ayahIdx];
    now.block.classList.add('qari-playing');
    if (now.playBtn) { now.playBtn.classList.add('playing'); now.playBtn.innerHTML = SM_PAUSE; }
    t.blockIdx = active.ayahIdx;
    scrollToWord(now.start);
  }

  let el = null;
  for (const s of active.segments) {
    if (ms >= s[1] && ms < s[2]) {
      const r = ayahRanges[active.ayahIdx];
      const wordIdx = r.start + Math.min(Math.max(s[0], 1), r.end - r.start) - 1;
      el = words[wordIdx] && words[wordIdx].el;
      break;
    }
  }
  if (el !== t.wordEl) {
    if (t.wordEl) t.wordEl.classList.remove('qari');
    if (el) el.classList.add('qari');
    t.wordEl = el;
  }
}

// Set src only when it changes (keeps the buffered chapter file), seek, play.
function seekAndPlay(src, sec) {
  const begin = () => {
    try { if (Math.abs(qariAudio.currentTime - sec) > 0.05) qariAudio.currentTime = sec; } catch (_) {}
    qariAudio.play().then(() => setStatus('🔊 Listen…'))
      .catch(() => {
        setStatus('Audio blocked — recite when ready.', true);
        if (qariAudio.onended) qariAudio.onended();
      });
  };
  const abs = new URL(src, location.href).href;
  if (qariAudio.src !== abs) {
    qariAudio.src = src;
    qariAudio.addEventListener('loadedmetadata', begin, { once: true });
  } else if (qariAudio.readyState >= 1) {
    begin();
  } else {
    qariAudio.addEventListener('loadedmetadata', begin, { once: true });
  }
}

function suspendRecognition() {
  if (recognition) {
    recognition.onend = null;
    try { recognition.stop(); } catch (_) {}
    recognition = null;
  }
  if (mediaRecorder && mediaRecorder.state === 'recording') {
    try { mediaRecorder.pause(); } catch (_) {}
  }
}

function resumeRecognition() {
  if (mediaRecorder && mediaRecorder.state === 'paused') {
    try { mediaRecorder.resume(); } catch (_) {}
  }
  if (listening && !recognition) startRecognitionInstance();
}

async function playAyah(ayahIdx, then, startMs) {
  const r = ayahRanges[ayahIdx];
  if (!r || window.__noAudio) { if (then) then(); return; }
  stopMyPlayback();
  audioPlaying = true;
  suspendRecognition();
  const done = () => {
    if (!audioPlaying) return;
    audioPlaying = false;
    stopTracker();
    qariAudio.onended = qariAudio.onerror = null;
    resumeRecognition();
    if (then) then();
  };
  qariAudio.onended = done;
  qariAudio.onerror = () => { setStatus('Qari audio unavailable (offline?) — recite when ready.', true); done(); };

  // Word-level path: this reciter has word timestamps on quran.com — play the
  // chapter file seeked to this verse and stop at its end.
  const qdc = r.number !== null ? await getQdcTimings() : null;
  if (!audioPlaying) return; // stopped while timings were loading
  if (qdc && qdc.verses[r.number]) {
    const v = qdc.verses[r.number];
    startTracker([{ ayahIdx, ...v }], v.to, done);
    seekAndPlay(qdc.url, (startMs != null ? startMs : v.from) / 1000);
  } else {
    // everyayah per-ayah file: verse-level highlight only.
    startTracker([{ ayahIdx, from: -1, to: Infinity, segments: [] }], Infinity, null);
    seekAndPlay(ayahAudioUrl(r.audioKey[0], r.audioKey[1]), 0);
  }
}

// Jump the running qari playback to a tapped word: exact word position when
// timestamps exist, otherwise the word's ayah.
async function seekQariToWord(wordIdx) {
  const ayahIdx = words[wordIdx].ayahIdx;
  const r = ayahRanges[ayahIdx];
  const qdc = r.number !== null ? await getQdcTimings() : null;
  const v = qdc && qdc.verses[r.number];
  let ms = v ? v.from : 0;
  if (v) {
    const n = wordIdx - r.start + 1; // 1-based word number in the ayah
    const seg = v.segments.find(s => s[0] === n);
    if (seg) ms = seg[1];
  }
  if (qariPlaylist && qariPlaylist.continuous) {
    // Same chapter file — just seek; the tracker follows on the next frame.
    try { qariAudio.currentTime = ms / 1000; } catch (_) {}
    return;
  }
  if (qariPlaylist) {
    playChainFrom(ayahIdx); // everyayah full-surah: restart chain at that ayah
    return;
  }
  playAyah(ayahIdx, null, v ? ms : undefined); // single-ayah playback
}

function stopQariPlayback() {
  qariPlaylist = null;
  stopTracker();
  if (audioPlaying) {
    audioPlaying = false;
    qariAudio.onended = qariAudio.onerror = null;
    try { qariAudio.pause(); } catch (_) {}
    resumeRecognition();
  }
}

// Full-surah qari playback (for comparing against your own recordings).
// With word timestamps: one continuous chapter file with live word tracking;
// otherwise a chain of everyayah per-ayah files with verse tracking.
async function playQariSurah() {
  if (qariPlaylist) { stopQariPlayback(); renderRecordings(currentSurah.id); return; }
  stopListening();
  stopMyPlayback();
  const qdc = await getQdcTimings();
  const real = ayahRanges.filter(r => r.number !== null);
  if (qdc && real.length && real.every(r => qdc.verses[r.number])) {
    qariPlaylist = { continuous: true };
    audioPlaying = true;
    const verses = real.map(r => ({ ayahIdx: ayahRanges.indexOf(r), ...qdc.verses[r.number] }));
    // Chapter files start with the basmala; highlight its block until verse 1.
    if (currentSurah.hasBasmala && verses[0].from > 500) {
      verses.unshift({ ayahIdx: 0, from: 0, to: verses[0].from, segments: [] });
    }
    const finish = () => {
      audioPlaying = false;
      stopTracker();
      qariAudio.onended = qariAudio.onerror = null;
      qariPlaylist = null;
      renderRecordings(currentSurah.id);
    };
    qariAudio.onended = finish;
    qariAudio.onerror = finish;
    startTracker(verses, verses[verses.length - 1].to, finish);
    seekAndPlay(qdc.url, verses[0].from / 1000);
  } else {
    playChainFrom(0);
  }
  renderRecordings(currentSurah.id);
}

// everyayah full-surah playback: chained per-ayah files starting at `start`.
function playChainFrom(start) {
  qariPlaylist = { i: start };
  const next = () => {
    if (!qariPlaylist || qariPlaylist.continuous || qariPlaylist.i >= ayahRanges.length) {
      if (qariPlaylist && !qariPlaylist.continuous) {
        qariPlaylist = null;
        renderRecordings(currentSurah.id);
      }
      return;
    }
    qariPlaylist.i++;
    playAyah(qariPlaylist.i - 1, next);
  };
  next();
}

// ---------------------------------------------------------------- Practice modes

function setMode(m) {
  if (listening) stopListening();
  stopQariPlayback();
  drill.mode = m;
  drill.range = null;
  drill.loopSel = null;
  drill.loop.clean = 0;
  drill.loop.attempts = 0;
  document.body.classList.remove('drill-hide');
  for (const r of ayahRanges) r.block.classList.remove('loop-sel', 'active-drill');
  buildModeList();
  els.loopPanel.classList.toggle('show', m === 'loop');
  if (m === 'loop') els.loopStatus.textContent = '0 of ' + (els.loopReps.value || 3) + ' clean';
  if (m === 'lnr') setStatus('Press play — the qari recites an āyah, you say it back.');
  if (m === 'follow') setStatus('Microphone off. Press play to begin reciting.');
}

function ayahIndexOfPos() {
  for (const [i, r] of ayahRanges.entries()) {
    if (pos >= r.start && pos < r.end) return i;
  }
  return pos >= words.length ? -1 : 0;
}

function resetRange() {
  if (!drill.range) return;
  drill.awaiting = false;
  for (let j = drill.range.start; j < drill.range.end; j++) setWordStatus(j, 'pending');
  pos = drill.range.start;
  strayBuffer = [];
  strayCount = 0;
  updateCurrentMarker();
  updateStats();
  scrollToCurrent();
}

function rangeClean() {
  for (let j = drill.range.start; j < drill.range.end; j++) {
    if (words[j].status !== 'correct') return false;
  }
  return true;
}

function markActiveDrill(fromIdx, toIdx) {
  for (const [i, r] of ayahRanges.entries()) {
    r.block.classList.toggle('active-drill', i >= fromIdx && i <= toIdx);
  }
}

// --- Listen & repeat: qari plays one ayah, you repeat; clean -> next ayah.

function lnrSetAyah(ayahIdx) {
  if (ayahIdx < 0 || ayahIdx >= ayahRanges.length) {
    stopListening();
    els.doneBanner.innerHTML = '<b>Listen &amp; repeat complete.</b> You worked through the whole sūrah.';
    els.doneBanner.style.display = 'block';
    markActiveDrill(-1, -1);
    return;
  }
  const r = ayahRanges[ayahIdx];
  drill.range = { start: r.start, end: r.end, ayahIdx };
  resetRange();
  markActiveDrill(ayahIdx, ayahIdx);
  playAyah(ayahIdx, () => setStatus('Your turn — say it back.'));
}

function lnrAttemptDone(clean) {
  flushStats();
  if (clean) {
    setStatus('Clean — on to the next āyah.');
    lnrSetAyah(drill.range.ayahIdx + 1);
  } else {
    setStatus('Not quite — listen once more.');
    const idx = drill.range.ayahIdx;
    setTimeout(() => { if (drill.range && drill.range.ayahIdx === idx) { resetRange(); playAyah(idx, () => setStatus('Your turn — say it back.')); } }, 1200);
  }
}

// --- Loop: drill a chosen passage until N clean reps; hide after first few.

// The loop range comes from the rail's From / to selects.
function loopIndexOf(ayahNumber) {
  return ayahRanges.findIndex(r => r.number === ayahNumber);
}

function highlightLoopRange() {
  const from = loopIndexOf(+els.loopFrom.value);
  const to = loopIndexOf(+els.loopTo.value);
  for (const [i, r] of ayahRanges.entries()) {
    r.block.classList.toggle('loop-sel', from >= 0 && i >= from && i <= to);
  }
}

function loopStart() {
  let from = loopIndexOf(+els.loopFrom.value);
  let to = loopIndexOf(+els.loopTo.value);
  if (from < 0) from = ayahRanges.findIndex(r => r.number !== null);
  if (to < from) to = from;
  drill.loopSel = { from, to };
  drill.range = { start: ayahRanges[from].start, end: ayahRanges[to].end, ayahIdx: from };
  drill.loop.target = Math.max(1, parseInt(els.loopReps.value, 10) || 3);
  drill.loop.visible = 2; // the design shows the passage for the first two runs
  drill.loop.clean = 0;
  drill.loop.attempts = 0;
  document.body.classList.remove('drill-hide');
  markActiveDrill(from, to);
  resetRange();
  updateLoopStatus();
}

function updateLoopStatus() {
  const { clean, target } = drill.loop;
  els.loopStatus.textContent = `${clean} of ${target} clean`;
}

function loopAttemptDone(clean) {
  flushStats();
  drill.loop.attempts++;
  if (clean) drill.loop.clean++;
  if (drill.loop.clean >= drill.loop.target) {
    stopListening();
    document.body.classList.remove('drill-hide');
    els.loopStatus.textContent = `${drill.loop.clean} of ${drill.loop.target} clean — done`;
    els.doneBanner.innerHTML = `<b>Loop complete.</b> ${drill.loop.clean} clean runs in ${drill.loop.attempts} attempts.`;
    els.doneBanner.style.display = 'block';
    return;
  }
  if (drill.loop.attempts >= drill.loop.visible) document.body.classList.add('drill-hide');
  setStatus(clean ? 'Clean run — again.' : 'That run had mistakes — again.');
  updateLoopStatus();
  resetRange();
}

// Called after each commit while a drill is active.
function checkDrillProgress() {
  if (!drill.range || drill.awaiting || pos < drill.range.end) return;
  drill.awaiting = true;
  const clean = rangeClean();
  if (drill.mode === 'loop') loopAttemptDone(clean);
  else lnrAttemptDone(clean);
}

// ---------------------------------------------------------------- Recordings
// Audio of each session is kept per surah, two most recent — saving a third
// deletes the oldest. Stored as blobs in IndexedDB.

let mediaRecorder = null;
let recUrls = [];

// Playback of your own takes: one shared element, custom compact controls.
const myAudio = new Audio();
let myActive = null; // { id, playBtn, fill, timeEl } of the take being played

function fmtTime(sec) {
  if (!isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
  return m + ':' + String(s).padStart(2, '0');
}

function stopMyPlayback() {
  if (!myActive) return;
  try { myAudio.pause(); } catch (_) {}
  myActive.playBtn.textContent = '▶';
  myActive = null;
}

myAudio.addEventListener('loadedmetadata', () => {
  // Chrome's MediaRecorder webm blobs report Infinity duration until seeked.
  if (myAudio.duration === Infinity) {
    const fix = () => { myAudio.removeEventListener('timeupdate', fix); myAudio.currentTime = 0; };
    myAudio.addEventListener('timeupdate', fix);
    myAudio.currentTime = 1e7;
  }
});

myAudio.addEventListener('timeupdate', () => {
  if (!myActive) return;
  const d = myAudio.duration;
  if (isFinite(d) && d > 0) {
    myActive.fill.style.width = (myAudio.currentTime / d * 100) + '%';
  }
  myActive.timeEl.textContent = fmtTime(myAudio.currentTime) + (isFinite(d) ? ' / ' + fmtTime(d) : '');
});

myAudio.addEventListener('ended', () => {
  if (!myActive) return;
  myActive.playBtn.textContent = '▶';
  myActive.fill.style.width = '0%';
  myActive.timeEl.textContent = fmtTime(0);
  myActive = null;
});

function toggleMyPlayback() {
  if (!myActive) return;
  if (myAudio.paused) { myAudio.play().catch(() => {}); myActive.playBtn.textContent = '⏸'; }
  else { myAudio.pause(); myActive.playBtn.textContent = '▶'; }
}

function playRecording(recId, url, playBtn, fill, timeEl) {
  // Toggling the take that's already loaded
  if (myActive && myActive.id === recId) {
    toggleMyPlayback();
    return;
  }
  // Nothing else may talk over the take: qari off, mic off, other take off.
  stopMyPlayback();
  stopQariPlayback();
  if (listening) stopListening();
  myActive = { id: recId, playBtn, fill, timeEl };
  myAudio.src = url;
  myAudio.play().then(() => { playBtn.textContent = '⏸'; }).catch(() => { myActive = null; });
}

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('qrt-recordings', 1);
    req.onupgradeneeded = () =>
      req.result.createObjectStore('recordings', { keyPath: 'id', autoIncrement: true });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function dbReq(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function startRecording() {
  if (mediaRecorder || !navigator.mediaDevices) return;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const rec = new MediaRecorder(stream);
    const chunks = [];
    const surahId = currentSurah.id;
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
      stream.getTracks().forEach(t => t.stop());
      const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
      if (blob.size > 15000) saveRecording(surahId, blob); // skip accidental blips
    };
    rec.start(1000);
    mediaRecorder = rec;
  } catch (_) {
    // Recording is best-effort — recognition has its own mic stream.
  }
}

function stopRecording() {
  if (!mediaRecorder) return;
  try { mediaRecorder.stop(); } catch (_) {}
  mediaRecorder = null;
}

async function saveRecording(surahId, blob) {
  const db = await openDb();
  const store = db.transaction('recordings', 'readwrite').objectStore('recordings');
  await dbReq(store.add({ surahId, ts: Date.now(), blob }));
  const mine = (await dbReq(store.getAll()))
    .filter(r => r.surahId === surahId)
    .sort((a, b) => b.ts - a.ts);
  for (const old of mine.slice(2)) await dbReq(store.delete(old.id));
  if (currentSurah && currentSurah.id === surahId) renderRecordings(surahId);
}

async function deleteRecording(id) {
  const db = await openDb();
  await dbReq(db.transaction('recordings', 'readwrite').objectStore('recordings').delete(id));
  if (currentSurah) renderRecordings(currentSurah.id);
}

async function renderRecordings(surahId) {
  const db = await openDb();
  const mine = (await dbReq(db.transaction('recordings').objectStore('recordings').getAll()))
    .filter(r => r.surahId === surahId)
    .sort((a, b) => b.ts - a.ts);

  for (const u of recUrls) URL.revokeObjectURL(u);
  recUrls = [];
  els.recordings.innerHTML = '';
  stopMyPlayback();

  if (!mine.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = 'Nothing recorded yet.';
    els.recordings.appendChild(empty);
  }

  mine.forEach((r, i) => {
    const url = URL.createObjectURL(r.blob);
    recUrls.push(url);
    const item = document.createElement('div');
    item.className = 'rec-take';

    const head = document.createElement('div');
    head.className = 'rec-head';

    const playBtn = document.createElement('button');
    playBtn.className = 'rec-play';
    playBtn.innerHTML = SM_PLAY;
    playBtn.title = 'Play this take';

    const label = document.createElement('span');
    label.className = 'rec-label';
    label.textContent = (i === 0 ? 'Latest' : 'Previous') + ' · ' +
      new Date(r.ts).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

    const timeEl = document.createElement('span');
    timeEl.className = 'rec-time';
    timeEl.textContent = '0:00';

    const del = document.createElement('button');
    del.className = 'rec-del';
    del.innerHTML = '<svg width="11" height="11" viewBox="0 0 11 11" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M1 1l9 9M10 1l-9 9"></path></svg>';
    del.title = 'Delete this take';
    del.addEventListener('click', () => deleteRecording(r.id));

    const bar = document.createElement('div');
    bar.className = 'rec-bar';
    const fill = document.createElement('div');
    fill.className = 'rec-bar-fill';
    bar.appendChild(fill);

    playBtn.addEventListener('click', () => playRecording(r.id, url, playBtn, fill, timeEl));
    bar.addEventListener('click', (e) => {
      if (!myActive || myActive.id !== r.id || !isFinite(myAudio.duration)) return;
      const rect = bar.getBoundingClientRect();
      myAudio.currentTime = ((e.clientX - rect.left) / rect.width) * myAudio.duration;
    });

    head.append(playBtn, label, timeEl, del);
    item.append(head, bar);
    els.recordings.appendChild(item);
  });

  // whole-sūrah qari playback sits under the register, for comparison
  els.qariRow.innerHTML = '';
  const qariBtn = document.createElement('button');
  qariBtn.className = 'qari-play';
  qariBtn.textContent = qariPlaylist ? 'Stop the sūrah' : 'Play the sūrah · ' + reciterName();
  qariBtn.addEventListener('click', playQariSurah);
  els.qariRow.appendChild(qariBtn);
}

// ---------------------------------------------------------------- Speech recognition

function setStatus(msg, isError) {
  els.status.textContent = msg;
  els.status.className = isError ? 'err' : '';
}

function startListening() {
  if (!SpeechRec) {
    setStatus('Speech recognition not supported — use Chrome or Edge.', true);
    return;
  }
  stopMyPlayback();
  listening = true;
  setRunUI(true);
  startRecording();
  startRecognitionInstance();
}

// The footer's round transport button and the dimmed-page reciting state.
function setRunUI(on) {
  els.micBtn.innerHTML = on ? STOP_ICON : PLAY_ICON;
  els.micBtn.classList.toggle('listening', on);
  document.body.classList.toggle('running', on);
  if (!on) for (const r of ayahRanges) r.block.classList.remove('here');
  updateAstro();
}

function startRecognitionInstance() {
  recognition = new SpeechRec();
  recognition.lang = 'ar-SA';
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.maxAlternatives = 3;

  recognition.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const res = e.results[i];
      if (res.isFinal) {
        const alternatives = [];
        for (let k = 0; k < res.length; k++) {
          const t = res[k].transcript.trim();
          if (t) alternatives.push(t.split(/\s+/));
        }
        if (alternatives.length) commitTokens(alternatives);
      } else {
        interim += res[0].transcript + ' ';
      }
    }
    if (interim.trim()) applyTentative(interim.trim().split(/\s+/));
    setStatus(followStatus());
  };

  recognition.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
      listening = false;
      setRunUI(false);
      setStatus('Microphone access denied — allow the mic for localhost and try again.', true);
    } else if (e.error === 'network') {
      setStatus('Network error — speech recognition needs internet. Retrying…', true);
    }
    // 'no-speech' and 'aborted' are routine; onend handles the restart.
  };

  // Chrome ends recognition after silence or ~a minute of audio; restart seamlessly.
  recognition.onend = () => {
    if (listening) setTimeout(() => { if (listening) startRecognitionInstance(); }, 200);
  };

  try {
    recognition.start();
    setStatus('Listening…');
  } catch (err) {
    setStatus('Could not start recognition: ' + err.message, true);
  }
}

function stopListening() {
  listening = false;
  settleGaps(pos); // nothing more is coming to confirm them
  stopRecording();
  if (recognition) {
    recognition.onend = null;
    try { recognition.stop(); } catch (_) {}
    recognition = null;
  }
  setRunUI(false);
  setStatus('Microphone off. Press play to begin reciting.');
}

// ---------------------------------------------------------------- Controls

function followStatus() {
  if (!listening) return 'Microphone off. Press play to begin reciting.';
  const r = ayahRanges[ayahIndexOfPos()] || ayahRanges[0];
  const n = r && r.number !== null ? r.number : null;
  return n ? `Following you — āyah ${n}, word ${pos - r.start + 1}` : 'Following you…';
}

els.micBtn.innerHTML = PLAY_ICON;

els.micBtn.addEventListener('click', () => {
  if (listening) { stopListening(); return; }
  stopQariPlayback();
  if (drill.mode === 'loop') loopStart();
  startListening();
  if (drill.mode === 'lnr') {
    const i = ayahIndexOfPos();
    lnrSetAyah(i < 0 ? 0 : i);
  }
});

els.playFullBtn.addEventListener('click', playQariSurah);

for (const sel of [els.loopFrom, els.loopTo, els.loopReps]) {
  sel.addEventListener('change', () => {
    if (sel === els.loopFrom && +els.loopTo.value < +els.loopFrom.value) els.loopTo.value = els.loopFrom.value;
    if (sel === els.loopTo && +els.loopTo.value < +els.loopFrom.value) els.loopFrom.value = els.loopTo.value;
    if (sel === els.loopReps) {
      drill.loop.target = Math.max(1, parseInt(els.loopReps.value, 10) || 3);
      updateLoopStatus();
    }
    highlightLoopRange();
  });
}

// Keyboard: Space pauses/resumes whatever is playing (own take or qari),
// Escape stops it. Inactive while typing in inputs; space still scrolls the
// page when nothing is playing.
document.addEventListener('keydown', (e) => {
  if (e.code !== 'Space' && e.key !== 'Escape') return;
  const tag = (e.target.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'select' || tag === 'textarea' || e.target.isContentEditable) return;

  if (e.code === 'Space') {
    if (myActive) {
      e.preventDefault();
      toggleMyPlayback();
    } else if (audioPlaying) {
      e.preventDefault();
      if (qariAudio.paused) qariAudio.play().catch(() => {});
      else qariAudio.pause();
    }
    return;
  }
  // Escape
  if (myActive) {
    stopMyPlayback();
  } else if (audioPlaying || qariPlaylist) {
    stopQariPlayback();
    if (currentSurah) renderRecordings(currentSurah.id);
  }
});

els.themeBtn.addEventListener('click', () => {
  settings.theme = settings.theme === 'lamp' ? 'day' : 'lamp';
  saveSettings();
  applySettings();
});

els.qariSelect.addEventListener('change', () => {
  settings.reciter = els.qariSelect.value;
  saveSettings();
  if (currentSurah) renderRecordings(currentSurah.id);
});

els.resetBtn.addEventListener('click', () => {
  flushStats();
  jumpTo(0);
  stats = { flags: 0 };
  if (drill.mode !== 'follow') setMode(drill.mode); // clears drill state/selection
  updateStats();
});

els.backBtn.addEventListener('click', () => { location.hash = '#/'; });
els.brandBtn.addEventListener('click', () => { location.hash = '#/'; });
els.progressBtn.addEventListener('click', () => { location.hash = '#/progress'; });
els.surahSearch.addEventListener('input', () => renderAllList(els.surahSearch.value, listFilter));

// Debug hook: simulate a final recognition result from the console, e.g.
//   __simulate('بسم الله الرحمن الرحيم')
window.__simulate = (text) => commitTokens([text.trim().split(/\s+/)]);
window.__simulateInterim = (text) => applyTentative(text.trim().split(/\s+/));

// ---------------------------------------------------------------- Progress screen

function buildProgress() {
  const all = DATA.surahs.map(surahProgress);
  const totalAyat = all.reduce((n, p) => n + p.total, 0);
  const memorized = all.reduce((n, p) => n + p.memorized, 0);
  const started = all.reduce((n, p) => n + p.seen, 0);
  const due = all.reduce((n, p) => n + p.due, 0);
  const streak = practiceStreak();

  els.progStreak.textContent = streak
    ? `${streak} day${streak === 1 ? '' : 's'} in a row`
    : 'no streak yet';

  const tally = (num, sub, cap) =>
    `<div class="tally"><div class="num">${num}${sub ? `<small> ${sub}</small>` : ''}</div><div class="cap">${cap}</div></div>`;
  const selfSaid = Object.values(known).filter(k => k.level === 'memorised').length;
  const selfAyat = DATA.surahs
    .filter(s => known[s.id] && known[s.id].level === 'memorised')
    .reduce((n, s) => n + s.wc.length, 0);
  els.tallies.innerHTML =
    tally(selfSaid, 'sūrahs', 'you call memorised') +
    tally(selfAyat, 'āyāt', 'in those sūrahs') +
    tally(memorized, '', 'āyāt the tracker confirms') +
    tally(started, '', 'āyāt attempted') +
    tally(due, '', 'due for revision');

  // revise now
  const queue = reviewQueue(8);
  els.reviseList.innerHTML = queue.length ? '' :
    '<div class="empty-note">Nothing is due. Recite anything and it will schedule itself.</div>';
  for (const r of queue) {
    const b = document.createElement('button');
    b.className = 'rev';
    b.innerHTML = `
      <span class="ref">${r.surah.arabicName}</span>
      <span class="body">
        <span class="nm">${r.surah.name} · āyah ${r.number}</span>
        <span class="why">${r.reason}</span>
      </span>
      <span class="pct">${Math.round(r.mastery * 100)}%</span>`;
    b.addEventListener('click', () => { location.hash = `#/surah/${r.surah.id}/${r.number}`; });
    els.reviseList.appendChild(b);
  }

  // weak words
  const weak = weakWords(10);
  els.weakList.innerHTML = weak.length ? '' :
    '<div class="empty-note">No stumbles recorded yet.</div>';
  for (const w of weak) {
    const row = document.createElement('div');
    row.className = 'weak';
    row.innerHTML = `
      <span class="ar">${w.token}</span>
      <span class="where">${w.surah.name}${w.ayahNumber ? ' · āyah ' + w.ayahNumber : ' · basmala'}</span>
      <span class="bar"><i style="width:${Math.round(w.rate * 100)}%"></i></span>
      <span class="pct">${w.bad}/${w.seen}</span>`;
    els.weakList.appendChild(row);
  }

  // every surah you've touched or claimed
  els.masteryList.innerHTML = '';
  const shown = all.filter(p => p.seen > 0 || known[p.id] || pinned.includes(p.id));
  for (const p of shown.sort((a, b) => b.topPriority - a.topPriority || b.avgMastery - a.avgMastery)) {
    const row = document.createElement('div');
    row.className = 'mrow';
    const pips = p.ayat.map(a => {
      const cls = a.overdue >= 1 ? 'due' : a.mastery >= 0.8 ? 'full' : a.mastery > 0 ? 'part' : '';
      return `<span class="pip ${cls}"></span>`;
    }).join('');
    const k = known[p.id];
    const claim = k ? `<span class="tag-known ${k.level}">${k.level}</span>` : '';
    const sub = p.seen === 0 ? 'not started here'
      : `${p.memorized}/${p.total} confirmed${p.due ? ` · ${p.due} due` : ''}` +
        (p.weakest && p.weakest.mastery < 0.8 ? ` · weakest āyah ${p.weakest.number}` : '');
    row.innerHTML = `
      <div><div class="nm">${p.name} ${claim}</div><div class="sub">${sub}</div></div>
      <div class="pips">${pips}</div>
      <div class="pct">${Math.round(p.avgMastery * 100)}%</div>`;
    row.addEventListener('click', () => { location.hash = '#/surah/' + p.id; });
    els.masteryList.appendChild(row);
  }
}

function showProgress() {
  flushStats();
  stopListening();
  stopQariPlayback();
  stopMyPlayback();
  saveSession();
  els.reciter.classList.remove('on');
  els.picker.style.display = 'none';
  els.progress.classList.add('on');
  hideLens();
  buildProgress();
}

// ---------------------------------------------------------------- Routing
// The URL hash is the single source of truth: #/ shows the picker,
// #/surah/<id> opens a surah. All navigation (cards, the back button, and
// the browser's own back/forward) goes through it, so browser history works.

function showPicker() {
  flushStats();
  stopListening();
  stopQariPlayback();
  stopMyPlayback();
  saveSession(); // keep the surah's progress alive for this session
  els.reciter.classList.remove('on');
  els.progress.classList.remove('on');
  els.picker.style.display = '';
  hideLens();
  buildPicker(); // refresh ★ / review counts
}

function route() {
  const m = location.hash.match(/^#\/surah\/([\w-]+)(?:\/(\d+))?/);
  const s = m && DATA.surahs.find(x => x.id === m[1]);
  if (s) {
    openSurah(s).then(() => {
      // #/surah/<id>/<ayah> — land on a specific āyah (used by "revise now")
      if (!m[2]) return;
      const r = ayahRanges.find(x => x.number === +m[2]);
      if (r) { jumpTo(r.start); scrollToWord(r.start, true); }
    });
  } else if (location.hash.startsWith('#/progress')) {
    showProgress();
  } else {
    showPicker();
  }
}

window.addEventListener('hashchange', route);

// reciter list lives in the rail
for (const r of RECITERS) {
  const opt = document.createElement('option');
  opt.value = r.id;
  opt.textContent = r.name;
  opt.selected = r.id === settings.reciter;
  els.qariSelect.appendChild(opt);
}

buildModeList();
buildPicker();
applySettings(); // theme applies on the picker too, before any surah opens
route();         // honor a deep link like #/surah/al-mulk on load
