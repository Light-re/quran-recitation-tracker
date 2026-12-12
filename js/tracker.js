/* Recitation tracker: aligns what the recognizer heard against the known
 * verse text, like a teacher following a student with a finger on the page.
 *
 * Ported from the original Quran Recitation Tracker matcher (windowed fuzzy
 * alignment, delayed gap painting, local and whole-range re-anchoring) and
 * extended with strictness levels, user-taught aliases, heard-word capture and
 * timestamps for playback. Pure logic: no DOM. */

export function normWord(word) {
  // the Uthmani dagger alef is a written alef in modern spelling (ذَٰلِكَ = ذالك)
  return String(word)
    .replace(/[\u064B-\u0652]/g, '')
    .replace(/([\u0649\u064A])\u0670/g, '$1').replace(/\u0670/g, '\u0627')
    .replace(/[\u0610-\u061A\u064B-\u065F\u06D6-\u06ED\u0640\u08F0-\u08FF]/g, '')
    .replace(/[آأإٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ی/g, 'ي')
    .replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/ء/g, '')
    .replace(/[^ا-ي]/g, '');
}

/* second reading of an Uthmani word with the dagger alef dropped
 * (هَٰذَا may come back as هاذا or هذا) */
export const normWord2 = w => normWord(String(w).replace(/\u0670/g, ''));

function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = new Array(n + 1), cur = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    [prev, cur] = [cur, prev];
  }
  return prev[n];
}
const similarity = (a, b) => { const L = Math.max(a.length, b.length); return L ? 1 - levenshtein(a, b) / L : 0; };

/* Letters a recognizer (or a non-native mouth) confuses most. Folded only in
 * the lenient level, and only for comparing, never for display. */
const FOLD = { 'ث': 'س', 'ص': 'س', 'ذ': 'ز', 'ظ': 'ز', 'ض': 'د', 'ط': 'ت', 'ق': 'ك', 'ح': 'ه', 'غ': 'خ', 'ع': 'ا' };
const fold = w => w.replace(/[ثصذظضطقحغع]/g, c => FOLD[c]);

/* Thresholds by word length: short words must match near-exactly, longer
 * words tolerate recognition noise. */
const LEVELS = {
  lenient: { t: [0.99, 0.6, 0.62, 0.55], fold: true, al: true, soft: true, prefix: false },
  normal: { t: [0.99, 0.66, 0.7, 0.62], fold: false, al: true, soft: true, prefix: true },
  strict: { t: [0.99, 0.75, 0.8, 0.72], fold: false, al: false, soft: false, prefix: true },
};

/* Swapping an attached pronoun (ربنا → ربها) is a real memorization mistake
 * and must never be absorbed by fuzzy matching. */
const PRONOUN_SUFFIXES = ['كما', 'هما', 'كم', 'هم', 'هن', 'كن', 'نا', 'ها', 'ك', 'ه', 'ي'];
function splitSuffix(w) { for (const s of PRONOUN_SUFFIXES) if (w.length - s.length >= 2 && w.endsWith(s)) return [w.slice(0, w.length - s.length), s]; return [w, '']; }
/* An added or dropped one-letter prefix (لجعلناه / جعلناه, وما / ما) changes
 * the verse: counted as a mistake except in the lenient level. */
const PREFIX = 'لوفبكس';
const prefixSwap = (a, b) => (a.length === b.length + 1 && PREFIX.includes(a[0]) && a.slice(1) === b) || (b.length === a.length + 1 && PREFIX.includes(b[0]) && b.slice(1) === a);
const stripAl = w => w.length >= 4 && w.startsWith('ال') ? w.slice(2) : w;

/* Isti'adha and basmala said before reciting are not part of the passage
 * (except the basmala of al-Fatiha, which is its first verse). */
const ISTI = ['اعوذ', 'بالله', 'من', 'الشيطان', 'الرجيم'], BASM = ['بسم', 'الله', 'الرحمن', 'الرحيم'];
const near = (a, b) => similarity(a, b) >= 0.7;
/* how many leading tokens are this phrase, or 0; partial phrases count when
 * the tokens run out (an interim guess still being spoken) */
function leading(toks, seq, need) {
  if (!toks.length || !near(toks[0], seq[0])) return 0;
  let i = 0, j = 0, hit = 0;
  while (i < toks.length && j < seq.length) {
    if (near(toks[i], seq[j])) { hit++; i++; j++; }
    else if (j + 1 < seq.length && near(toks[i], seq[j + 1])) j++; // a word the recognizer dropped
    else break;
  }
  return hit >= need || (i === toks.length && hit >= 1) ? i : 0;
}
export function stripPreamble(toks, keepBasmala) {
  let k = 0, n;
  for (let guard = 0; guard < 4; guard++) {
    if ((n = leading(toks.slice(k), ISTI, 3))) { k += n; continue; }
    if (!keepBasmala && (n = leading(toks.slice(k), BASM, 3))) { k += n; continue; }
    break;
  }
  return k ? toks.slice(k) : toks;
}

const WINDOW = 8, BACK_WINDOW = 2, POSITION_BIAS = 0.04, LOCAL_BACK = 14, MIN_RELOC = 4, RELOC_COOLDOWN = 2;

export class Tracker {
  /* words: [{ n: normalized text, raw, v: verse number, i: word index in verse }] */
  constructor(words, { level = 'normal', aliases = {}, relocate = true, fatiha = false } = {}) {
    this.fatiha = fatiha;
    this.words = words.map(w => ({ ...w, n2: w.raw ? normWord2(w.raw) : w.n }));
    this.L = LEVELS[level] || LEVELS.normal;
    this.aliases = aliases;
    this.relocate = relocate;
    this.status = words.map(() => 'pending');
    this.heard = words.map(() => '');
    this.at = words.map(() => null);      // ms when the word was recited (session clock)
    this.seen = words.map(() => null);    // ms when it first showed up in an interim guess
    this.tentative = new Set();
    this.pos = 0; this.strayBuffer = []; this.provisional = []; this.relocCooldown = 0; this.flags = 0;
    this.log = [];                         // what was heard, for the results screen
  }
  thr(len) { const t = this.L.t; return len <= 2 ? t[0] : len === 3 ? t[1] : len <= 5 ? t[2] : t[3]; }
  sim(a, b) {
    if (a === b) return 1;
    const al = this.aliases[b];
    if (al && al.includes(a)) return 1;
    const [stemA, sufA] = splitSuffix(a), [stemB, sufB] = splitSuffix(b);
    if (sufA !== sufB && stemA === stemB) return 0;
    if (this.L.prefix && prefixSwap(a, b)) return 0.5;
    let s = similarity(a, b);
    if (this.L.fold) s = Math.max(s, similarity(fold(a), fold(b)) * 0.97);
    if (this.L.al) { const a2 = stripAl(a), b2 = stripAl(b); if (a2 !== a || b2 !== b) s = Math.max(s, similarity(a2, b2) * 0.95); }
    return s;
  }
  ok(a, b) { return this.sim(a, b) >= this.thr(Math.max(a.length, b.length)); }
  simW(a, j) {
    const w = this.words[j];
    if (this.L.prefix && (prefixSwap(a, w.n) || prefixSwap(a, w.n2))) return 0.5;
    return w.n2 === w.n ? this.sim(a, w.n) : Math.max(this.sim(a, w.n), this.sim(a, w.n2));
  }
  okW(a, j) { const w = this.words[j]; return this.simW(a, j) >= this.thr(Math.max(a.length, Math.min(w.n.length, w.n2.length))); }

  align(tokens, startPos) {
    const W = this.words; let p = startPos;
    const matches = [], skipped = [], wrong = [], heardFor = {};
    let stray = [];
    for (let t = 0; t < tokens.length; t++) {
      let n = tokens[t];
      if (!n) continue;
      // A recognizer sometimes splits one Quran word in two, or joins two.
      if (p < W.length && !this.okW(n, p) && t + 1 < tokens.length && this.simW(n + tokens[t + 1], p) >= 0.92) { n = n + tokens[t + 1]; t++; }
      let best = -1, bestBiased = -Infinity, bestRaw = 0;
      for (let j = p, seen = 0; j < W.length && seen < WINDOW; j++, seen++) {
        const raw = this.simW(n, j);
        if (!this.okW(n, j)) continue;
        const biased = raw - POSITION_BIAS * seen;
        if (biased > bestBiased) { bestBiased = biased; best = j; bestRaw = raw; }
      }
      if (best < 0 && p + 1 < W.length && this.sim(n, W[p].n + W[p + 1].n) >= 0.92) { matches.push(p); best = p + 1; bestRaw = 1; }
      let repeatSim = 0;
      for (let j = Math.max(0, p - BACK_WINDOW); j < p; j++) repeatSim = Math.max(repeatSim, this.simW(n, j));
      if (repeatSim === 1 && bestRaw < 1) continue;
      if (best >= 0) {
        const jumped = []; for (let j = p; j < best; j++) if (!matches.includes(j)) jumped.push(j);
        const wc = Math.min(stray.length, jumped.length);
        jumped.slice(0, wc).forEach((j, k) => { wrong.push(j); heardFor[j] = stray[k]; });
        skipped.push(...jumped.slice(wc));
        matches.push(best); p = best + 1; stray = [];
        continue;
      }
      if (repeatSim < 0.85) stray.push(n);
    }
    return { pos: p, matches, skipped, wrong, heardFor, strayTokens: stray };
  }
  findAnchor(tokens) {
    const W = this.words, need = Math.max(MIN_RELOC, Math.ceil(tokens.length * 0.75));
    if (tokens.length < need) return -1;
    let bestQ = -1, bestScore = -Infinity;
    for (let q = 0; q < W.length; q++) {
      if (q >= this.pos && q < this.pos + WINDOW) continue;
      if (!this.okW(tokens[0], q)) continue;
      let p = q + 1, m = 1;
      for (let t = 1; t < tokens.length; t++) for (let j = p, seen = 0; j < W.length && seen < 2; j++, seen++) if (this.okW(tokens[t], j)) { m++; p = j + 1; break; }
      if (m < need || (q < this.pos && m < need + 1)) continue;
      const score = m * 100 - Math.abs(q - this.pos) / W.length - (q < this.pos ? 30 : 0);
      if (score > bestScore) { bestScore = score; bestQ = q; }
    }
    return bestQ;
  }
  findRelocation(tokens) { const q = this.findAnchor(tokens); if (q >= 0 || tokens.length <= 3) return q; return this.findAnchor(tokens.slice(1)); }

  /* Interim guess: show where the reciter probably is, change nothing. */
  /* the basmala counts only where the next expected word is the basmala itself */
  pre(toks) { const w = this.words[this.pos]; return stripPreamble(toks, this.fatiha || !!(w && w.n === 'بسم')); }
  interim(text, now) {
    const toks = this.pre(String(text).split(/\s+/).map(normWord).filter(Boolean));
    this.tentative = new Set();
    if (!toks.length) return this.tentative;
    let r = this.align(toks, this.pos);
    if (!r.matches.length && this.relocate && toks.length >= 3) { const q = this.findRelocation(toks); if (q >= 0) r = this.align(toks, q); }
    for (const i of r.matches) if (this.status[i] === 'pending' || this.status[i] === 'skipped') { this.tentative.add(i); if (this.seen[i] == null) this.seen[i] = now; }
    return this.tentative;
  }

  /* A settled phrase. alts: [[word,...], ...] primary transcript first.
   * span: optional {from, to} audio time of the phrase (session clock). */
  final(alts, now, span) {
    alts = alts.map(a => this.pre((Array.isArray(a) ? a : String(a).split(/\s+/)).map(normWord).filter(Boolean))).filter(a => a.length);
    this.tentative = new Set();
    if (!alts.length) return;
    this.log.push(alts[0].join(' '));
    let best = this.align(alts[0], this.pos);
    if (!best.matches.length) for (const t of alts.slice(1)) { const r = this.align(t, this.pos); if (r.matches.length > best.matches.length) best = r; }
    const hadFlag = this.strayBuffer.length >= 2;
    const probe = best.matches.length === 0 ? this.strayBuffer.concat(alts[0]) : alts[0];
    let result = best, anchoredAt = -1;
    if (best.matches.length === 0 && this.pos > 0) {
      const from = Math.max(0, this.pos - LOCAL_BACK), local = this.align(probe, from);
      if (local.matches.length >= 2) { result = local; anchoredAt = from; }
    }
    if (this.relocate && anchoredAt < 0 && this.relocCooldown === 0 && best.matches.length === 0 && probe.length >= MIN_RELOC) {
      const q = this.findRelocation(probe);
      if (q >= 0) { const r2 = this.align(probe, q); if (r2.matches.length >= MIN_RELOC && r2.matches.length > best.matches.length) { result = r2; anchoredAt = q; this.relocCooldown = RELOC_COOLDOWN; } }
    }
    if (this.relocCooldown > 0) this.relocCooldown--;
    if (anchoredAt >= 0 && anchoredAt < this.pos) {
      this.discardGaps();
      for (let j = anchoredAt; j < this.pos; j++) if (['skipped', 'wrong', 'unclear'].includes(this.status[j])) this.status[j] = 'pending';
    }
    if (result.matches.length) this.settleGaps(result.matches[0]);
    // timestamps: spread the phrase's words over its audio span when known
    const ms = result.matches;
    ms.forEach((i, k) => {
      this.status[i] = 'correct';
      if (this.at[i] == null) this.at[i] = span ? span.from + (span.to - span.from) * (k + .5) / ms.length : (this.seen[i] ?? now);
    });
    this.provisional = [
      ...result.wrong.map(i => ({ i, kind: 'wrong', heard: result.heardFor[i] || '' })),
      ...result.skipped.map(i => ({ i, kind: 'skipped' })),
    ].filter(g => this.status[g.i] === 'pending');
    this.pos = Math.max(this.pos, result.pos);
    if (anchoredAt >= 0) this.pos = result.pos;
    this.strayBuffer = result.matches.length === 0 ? this.strayBuffer.concat(result.strayTokens) : result.strayTokens.slice();
    if (this.strayBuffer.length >= 2 && !hadFlag) this.flags++;
  }
  /* Gaps are painted one phrase late: a word only counts as skipped or wrong
   * once the next phrase confirms you really moved past it. */
  settleGaps(untilPos) {
    for (const g of this.provisional) {
      if (g.i < untilPos && this.status[g.i] === 'pending') {
        let kind = g.kind;
        if (kind === 'skipped' && this.L.soft && this.words[g.i].n.length <= 2) kind = 'unclear';
        this.status[g.i] = kind;
        if (g.heard) this.heard[g.i] = g.heard;
      }
    }
    this.provisional = [];
  }
  discardGaps() { this.provisional = []; }
  /* end of session: confirm the last gaps (they lie behind the pointer) */
  finish() { this.settleGaps(this.pos); this.tentative = new Set(); }
  peek(i) { if (this.status[i] === 'pending') this.status[i] = 'peeked'; }
  /* "I said it right": count it and teach the matcher this hearing */
  accept(i) {
    const h = normWord(this.heard[i] || '');
    this.status[i] = 'correct';
    if (h) { const k = this.words[i].n; (this.aliases[k] = this.aliases[k] || []).includes(h) || this.aliases[k].push(h); }
  }
  done() { return this.pos >= this.words.length; }
  summary() {
    const c = { correct: 0, wrong: 0, skipped: 0, unclear: 0, peeked: 0, pending: 0 };
    for (const s of this.status) c[s] = (c[s] || 0) + 1;
    const counted = c.correct + c.wrong + c.skipped + c.peeked;
    return { ...c, reached: this.pos, total: this.words.length, score: counted ? Math.round(c.correct / counted * 100) : 0 };
  }
}
