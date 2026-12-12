"""Builds data/q/<n>.json (one file per surah) for the all-in-one app.

Words come from the existing data/s/<n>.json (quran.com Uthmani text, so word
positions line up with quran.com's audio word timings), with pause marks
attached to the word before them. Translations: Rowwad (EN) and Bubenheim &
Elyas (DE) via QuranEnc; verse transliteration from Quran411.
Usage: python3 tools/build_data.py <raw editions dir> <artifact data dir>
"""
import json, sys, os, re
RAW, ART = sys.argv[1], sys.argv[2]
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
L = lambda e: {(v['chapter'], v['verse']): v['text'] for v in json.load(open(f'{RAW}/{e}'))['quran']}
en, de, la = L('eng-rowwadtranslati.json'), L('deu-frankbubenheima.json'), L('ara-quran-la1.json')
MARK = re.compile('^[ۖ-ۜ۞۩]+$')
os.makedirs(f'{ROOT}/data/q', exist_ok=True)
stats = {'ayahs': 0, 'no_tj': 0}
for s in range(1, 115):
    src = json.load(open(f'{ROOT}/data/s/{s}.json'))
    out = []
    for a in src['ayahs']:
        toks = a['arabic'].split()
        tj = a.get('tajweed') or [None] * len(toks)
        tl = a.get('wordTl') or [None] * len(toks)
        if len(tj) != len(toks): tj = [None] * len(toks)
        if len(tl) != len(toks): tl = [None] * len(toks)
        W, P, J, T = [], [], [], []
        for k, t in enumerate(toks):
            if MARK.match(t):
                if t == '۞' and not W: continue  # rub' al-hizb sign before the first word
                if W: P[-1] += t
                continue
            W.append(t); P.append(''); J.append(tj[k]); T.append(tl[k] or '')
        n = a['number']
        rec = {'w': W, 'p': P, 'l': T, 't': la[(s, n)].strip(), 'e': en[(s, n)].strip(), 'd': de[(s, n)].strip()}
        if any(J): rec['j'] = J
        else: stats['no_tj'] += 1
        out.append(rec)
        stats['ayahs'] += 1
    json.dump({'n': s, 'basmala': src.get('hasBasmala', s not in (1, 9)), 'v': out},
              open(f'{ROOT}/data/q/{s}.json', 'w'), ensure_ascii=False, separators=(',', ':'))
for f in ('meta.json', 'similar.json'):
    open(f'{ROOT}/data/{f}', 'w').write(open(f'{ART}/{f}').read())
print(stats)
