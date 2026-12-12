/* Shared rendering helpers: tajweed, verse words, sheets, icons. */
import { $, esc, AR, S } from './core.js';

export const ICON = {
  mic: '<svg viewBox="0 0 24 24"><path d="M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3z"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M7 4l13 8-13 8z"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>',
  prev: '<svg viewBox="0 0 24 24"><path d="M6 5h2v14H6zM20 5v14L9 12z"/></svg>',
  next: '<svg viewBox="0 0 24 24"><path d="M16 5h2v14h-2zM4 5v14l11-7z"/></svg>',
  stop: '<svg viewBox="0 0 24 24"><path d="M6 6h12v12H6z"/></svg>',
};

/* quran.com tajweed classes -> colour groups (their own palette families) */
export const TJ = {
  ghunnah: ['ghunna', 'Ghunnah', 'Nasal sound held for two counts on noon or meem with shadda.'],
  ikhafa: ['ghunna', 'Ikhfāʾ', 'Noon sākinah or tanwīn hidden before one of 15 letters, with a nasal sound.'],
  ikhafa_shafawi: ['ghunna', 'Ikhfāʾ shafawī', 'Meem sākinah hidden before bāʾ, with a nasal sound.'],
  idgham_ghunnah: ['ghunna', 'Idghām with ghunnah', 'Noon sākinah or tanwīn merged into ي ن م و with a nasal sound.'],
  idgham_shafawi: ['ghunna', 'Idghām shafawī', 'Meem sākinah merged into a following meem.'],
  iqlab: ['ghunna', 'Iqlāb', 'Noon sākinah or tanwīn before bāʾ turns into a hidden meem.'],
  qalaqah: ['qalqala', 'Qalqalah', 'Echo on ق ط ب ج د when it carries sukūn.'],
  madda_normal: ['madd2', 'Natural madd, 2 counts', 'Plain lengthening of alif, wāw or yāʾ.'],
  madda_permissible: ['madd246', 'Madd 2, 4 or 6', 'Lengthening you may stretch, for example when stopping at a verse end.'],
  madda_obligatory: ['madd45', 'Connected madd, 4 or 5', 'A madd letter followed by hamzah in the same word or the next.'],
  madda_necessary: ['madd6', 'Necessary madd, 6 counts', 'A madd letter followed by a sukūn or shaddah.'],
  ham_wasl: ['silent', 'Hamzat al-waṣl', 'Joining hamzah: silent when reading on from the word before.'],
  laam_shamsiyah: ['silent', 'Lām shamsiyyah', 'The lām of al- is silent before a sun letter.'],
  slnt: ['silent', 'Silent letter', 'Written but not pronounced.'],
  idgham_wo_ghunnah: ['silent', 'Idghām without ghunnah', 'Noon sākinah or tanwīn merged into ل or ر, no nasal sound.'],
  idgham_mutajanisayn: ['silent', 'Idghām mutajānisayn', 'Two letters from the same point of articulation merge.'],
  idgham_mutaqaribayn: ['silent', 'Idghām mutaqāribayn', 'Two close letters merge.'],
};
const tjCache = new Map();
export function tjHTML(src) {
  if (!src) return null;
  if (tjCache.has(src)) return tjCache.get(src);
  const doc = new DOMParser().parseFromString('<div>' + src + '</div>', 'text/html');
  const walk = n => {
    let o = '';
    for (const c of n.childNodes) {
      if (c.nodeType === 3) o += esc(c.textContent);
      else if (c.nodeType === 1) {
        const cls = (c.getAttribute('class') || '').split(/\s+/).find(x => TJ[x]);
        o += cls ? `<span class="tj ${TJ[cls][0]}" data-r="${cls}">${walk(c)}</span>` : walk(c);
      }
    }
    return o;
  };
  const h = walk(doc.body.firstChild);
  tjCache.set(src, h);
  return h;
}
/* one verse as word spans. opts: { tj, cls(i) -> extra classes, attrs(i) } */
export function wordsHTML(s, v, vr, opts = {}) {
  const useTj = opts.tj ?? (S.set.tj && vr.j);
  return vr.w.map((w, i) => {
    const inner = useTj && vr.j && vr.j[i] ? tjHTML(vr.j[i]) : esc(w);
    const extra = opts.cls ? ' ' + opts.cls(i) : '';
    const attrs = opts.attrs ? ' ' + opts.attrs(i) : '';
    return `<span class="wd${extra}" data-s="${s}" data-v="${v}" data-i="${i}"${attrs}>${inner}</span>${vr.p[i] ? `<span class="pm">${esc(vr.p[i])}</span>` : ''}`;
  }).join(' ');
}
export const ayahBtn = (s, v, col) => `<span class="ayn" role="button" tabindex="0" data-act="verse" data-s="${s}" data-v="${v}" style="--c:${col || 'var(--line2)'}" aria-label="Verse ${v} options">${AR(v)}</span>`;
export function translations(vr) {
  const lang = S.set.lang;
  return `${S.set.tr ? `<div class="tr">${esc(vr.t)}</div>` : ''}${lang === 'en' || lang === 'both' ? `<div class="tl">${lang === 'both' ? '<i>EN</i>' : ''}${esc(vr.e)}</div>` : ''}${lang === 'de' || lang === 'both' ? `<div class="tl">${lang === 'both' ? '<i>DE</i>' : ''}${esc(vr.d)}</div>` : ''}`;
}

let onClose = null;
export function openSheet(h, close) { $('#sheetbox').innerHTML = h; $('#sheet').classList.add('on'); document.body.style.overflow = 'hidden'; onClose = close || null; }
export function closeSheet(silent) { if (!$('#sheet').classList.contains('on')) return; $('#sheet').classList.remove('on'); document.dispatchEvent(new Event('sheetclose')); document.body.style.overflow = ''; const f = onClose; onClose = null; if (!silent && f) f(); }
export const sheetOpen = () => $('#sheet').classList.contains('on');
