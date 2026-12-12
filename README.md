# Hifdh

All-in-one Quran memorization app: plan and track your hifdh, recite to it
and get followed word by word (like Tarteel), hear real reciters, read with
tajweed colours, and play your own recitation back next to the reciter.

## Run it

- **Online:** the GitHub Pages address of this repo (see Settings → Pages).
- **On your laptop:** double-click **start.bat** (or `node serve.js`) and open
  <http://localhost:8090>.

Use **Chrome or Edge**. Allow the microphone when asked. Your progress,
notes and recordings stay in your browser (localStorage and IndexedDB) and
never leave the device; use More → Download backup to move them.

## What is in it

- **Today**: spaced-repetition revision plan sized to your daily minutes,
  weakest portions first, plus the next new lesson.
- **Recite** (live tracking): pick a range, hide the text and recite. Words
  appear as you say them; wrong, skipped and swapped words light up, but only
  once you have clearly moved past them. Strictness: lenient, normal, strict.
  - Engines, switchable: Chrome speech recognition (instant, needs internet)
    or the on-device **Quran model** (Tarteel's whisper-base-ar-quran, run in
    the browser with transformers.js on WebGPU or WASM; downloads once).
  - Results: tap a word to hear the reciter say it, hear your own take, or
    tell the app you said it right (it learns that spelling).
  - **Compare**: your recording verse by verse next to the reciter, with
    pace bars and a waveform that marks your slips.
  - Listen and repeat, What comes next, Fill the gap, Order the verses,
    Self-check, Learn new verses (counter).
- **Mushaf**: all 114 surahs, tajweed colours (quran.com classes), tap a
  word for its meaning, rule and audio, karaoke highlight while the reciter
  plays, verse notes, bookmarks, look-alike verses (mutashābihāt), marking.
- **Reciters**: Yasser al-Dosari, Mishary Alafasy, Mahmoud al-Husary (also
  the teaching recitation), with word timings from quran.com. Muhammad
  al-Luhaidan plays whole surahs from mp3quran.net (no verse timings exist).
- **Progress**: the juz mountain range, accuracy over time, words you miss
  most, weakest surahs, upcoming reviews, practice heatmap.

## Files

- `index.html`, `js/` — the app (ES modules, no build step).
  `js/tracker.js` is the alignment engine, `js/engines.js` the two
  listening engines, `js/asr-worker.js` the model worker.
- `data/q/N.json` — text, transliteration, English (Rowwad) and German
  (Bubenheim) per surah; `data/meta.json`, `data/similar.json`.
  Rebuild with `python3 tools/build_data.py`.
- `sw.js`, `manifest.webmanifest` — offline support and install as an app.
- `classic.html`, `app.js`, `data/` — the original tracker, still working.

The site has `noindex` and a robots.txt that blocks crawlers, but a GitHub
Pages address on a free plan can still be opened by anyone who has the link.

## Classic tracker (classic.html)

Personal live recitation tracker for Quran memorization. Choose a surah, press
Start, recite — words turn green as you say them, amber if you skip them, red
if you said a different word in their place (e.g. ربك for ربنا), and the
current word gets a red flag when the app loses your position. English
translation is always shown; transliteration is a toggle.

### Run it

Double-click **start.bat** (or run `node serve.js` and open
<http://localhost:8090>). Use **Chrome or Edge** — recognition uses the Web
Speech API, which needs those browsers and an internet connection. Allow the
microphone when prompted.

### Content

Ar-Rahman, Al-Baqarah 285–286, Al-Mulk, As-Saff, Al-Ikhlas, Al-Falaq, An-Nas,
Al-Insan, Al-Qiyamah — Uthmani text, Sahih International translation, and
transliteration baked into `data.js` (fetched once from api.alquran.cloud),
plus color-coded tajweed markup per word (fetched from api.quran.com,
quran.com rule classes: ghunnah, ikhafa, qalqalah, madd grades, idgham …).

### Practice modes

- **Follow** (default): free recitation with live tracking, start anywhere.
- **Listen & repeat**: the qari recites an ayah (ayah-by-ayah from
  everyayah.com), then it's your turn; a clean repetition advances to the
  next ayah, mistakes replay the audio and reset the ayah. Recognition is
  suspended while the qari plays so it doesn't transcribe him. The qari is
  selectable in the audio row (Muhammad Ayyub by default; also Yasser
  Ad-Dussari, Al-Husary, Alafasy, Abdul Basit, Al-Minshawi, As-Sudais) and
  applies everywhere: ayah ▶ buttons, Listen & repeat, and full-surah play.
- **Loop**: tap an ayah (tap a later one to extend the passage), set a
  clean-reps target and how many attempts stay visible; the passage hides
  after those and you keep repeating until you hit the target.

Every ayah also has its own ▶ button to hear the qari on demand.

**Live qari position:** while the qari plays, the current verse glows with a
blue edge and auto-scrolls into view — and for reciters hosted on quran.com
(Yasser Ad-Dussari, Al-Husary, Alafasy, Abdul Basit, Al-Minshawi, As-Sudais)
the **exact word being recited** lifts and lights up karaoke-style, driven by
quran.com's word-level timestamps. Muhammad Ayyub isn't on quran.com, so he
gets verse-level tracking only (everyayah.com audio has no word timings).
For timestamped reciters all playback (ayah ▶, Listen & repeat, full surah)
uses quran.com's chapter audio, seeked per verse.

While the qari plays: **tap any word to jump the playback there** (to that
exact word for timestamped reciters, to that ayah for Muhammad Ayyub), and a
floating pill at the bottom of the screen offers pause/resume and stop, so
you never have to scroll back up.

**Keyboard:** `Space` pauses/resumes whatever is playing (qari or your own
take), `Esc` stops it. Ignored while typing in a field; space still scrolls
the page when nothing is playing.

**Hover any word** to see its transliteration pop up above it (word-by-word
data from quran.com), independent of the per-ayah transliteration toggle.

### Display options (persisted)

- **Tajweed** (default on): letters colored by tajweed rule using
  **quran.com's current palette**, hex-for-hex from their open-source
  frontend (TajweedBar.module.scss), with separate dark and light values
  exactly as they define them. Their 8 rule groups are mapped from the API's
  rule classes: silent/idgham gray, ghunna+ikhfa green, four madd grades
  (normal pink, separated orange, connected magenta, necessary red), qalqala
  cyan. One gap: *tafkhim* (heavy ra/lam, blue on quran.com) is a feature of
  their QCF v4 color font and isn't tagged in the text API, so it can't be
  colored here. Recitation status shows as background tints so rule colors
  stay readable.
- **☀ Light / 🌙 Dark**: both themes use quran.com's palette for that theme.
- **Text: Full / First words / Hidden**: three visibility levels. *First
  words* keeps only each ayah's opening word visible — the classic cue for
  practicing ayah-to-ayah linking. *Hidden* shows nothing until a word is
  confirmed recited (memorization test).
- **Heatmap**: tints each word by your historical error rate on it (needs
  at least 2 attempts on a word), so weak spots are visible before you start.
- **Transliteration**: Latin-script line per ayah.
- **★ marks**: star any ayah you want to come back to and improve; stars
  persist and the surah picker shows how many you've marked per surah.

### Tajweed guide

A separate teaching page (**tajweed.html**, linked from the surah picker)
explains, with a real Quran ayah + qari audio for every single item:

- all 15 color-coded rules the app displays (nasal family, idgham, the four
  madd grades, qalqalah, silent letters),
- the seven stop signs (must stop ۘ · don't stop ۙ · either ۚ · continue
  preferred ۖ · stop preferred ۗ · twin marks ۛ · silent pause ۜ), with the
  sign highlighted inside the example,
- the tanween endings (-un/-in/-an) and how endings change when you stop
  (-un/-in drop, -an becomes ā, ة becomes h).

Examples were found by scanning the Quran text programmatically — most come
from the app's own surahs (with tajweed coloring); the three stop signs that
don't occur there use verified external ayat (4:118, 15:60, 2:2). The page
shares the app's reciter and theme settings.

### Error memory & review

Results settle into localStorage whenever you finish, reset, leave a surah,
or complete a drill rep. The picker shows "N to review" per surah — ayat
whose last attempt had mistakes, or that you haven't recited in over a week.
Inside a surah, an amber ● marks ayat with mistakes on the last attempt.

### Recordings

Every listening session is recorded (best-effort, alongside recognition).
The app keeps the **two most recent takes per surah** — saving a third
deletes the oldest. Each take is its own compact player under the header
(Latest / Previous with date): round ▶/⏸ button, scrubbable progress bar,
elapsed/total time, and a delete ✕. Playing one take stops the other, the
qari, and the microphone — nothing talks over anything. The **▶ Qari**
button beside them plays the full surah for comparison. Stored locally in
IndexedDB; nothing leaves your machine.

### How the matching works

- Recognition runs continuously (`ar-SA`, interim results); blue = tentative
  words from interim results, confirmed green on final results.
- Both the expected text and what's heard are normalized (diacritics/Quranic
  marks stripped, alef/hamza variants unified) and matched fuzzily
  (Levenshtein), since the recognizer returns plain modern orthography and
  isn't trained on tajweed recitation.
- Each heard word matches against a window of the next 8 expected words —
  words jumped over are marked skipped (amber), or wrong (red) when a
  non-matching spoken word consumed them; two consecutive unmatched words
  raise a mismatch flag. Repeats of just-recited words (resuming after a
  pause) are ignored.
- Words that share a stem but differ in the attached pronoun (ربنا / ربها /
  ربكما) never fuzzy-match — a swapped suffix is always flagged. A dropped or
  added ال is tolerated (recognizer artifact).
- Only the recognizer's primary transcript is matched. Its alternative
  hypotheses often contain the language-model-corrected verse text, which
  would mask real mistakes; alternatives are consulted only when the primary
  transcript matched nothing at all.
- Start reciting from anywhere in the surah — when several words in a row
  don't match at the pointer, the app searches the whole surah for where that
  word sequence actually is and re-anchors there, in either direction. A far
  jump is treated as intentional repositioning (no skip marks); if the pointer
  ever falsely jumps ahead, continuing to recite where you really are pulls it
  back and erases the false marks. Nearby gaps (within the 8-word window)
  still count as real skips.
- Tap any word to continue from there; Reset starts the surah over.

Known limit: if Google's recognizer itself autocorrects your slip into the
actual verse wording (its language model knows the Quran), the mistake is
invisible client-side. And no free engine reliably catches tashkeel-level
errors — this tracks words, not vowels.

### Debug

In the browser console, `__simulate('بسم الله الرحمن الرحيم')` feeds text
through the matcher as if it were a final recognition result
(`__simulateInterim` for interim).
