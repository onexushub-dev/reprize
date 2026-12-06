"""Cut bench, step 1: the labelled clips.

Reads every phone dump in docs/modelos/_gravacoes-do-app (the app's MMKV + clips/) and keeps the clips whose cut the player
changed in the editor: that cut is the label ("where the play is", as Victor cut it). Clips left as saved are kept too,
marked unlabelled (they say nothing about where the play starts). Writes dataset.json.

    python3 dataset.py
"""
import datetime, glob, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
DUMPS = os.path.join(HERE, '..', '_gravacoes-do-app')
sys.path.insert(0, os.path.join(HERE, '..', '_lab', 'tools', 'lab'))
from dump_inventory import mmkv_objects  # noqa: E402

TZ = datetime.timezone(datetime.timedelta(hours=-3))
# Older dumps first: a clip present in several dumps keeps its latest state.
ORDER = ['2026-10-26-gravacao3', '.', '2026-11-11-4k', '2026-11-12-speedtest']
# Sport of recordings the app never classified, set by looking at them (sport_fix.json, `python3 dataset.py` re-reads it).
FIX = os.path.join(HERE, 'sport_fix.json')
EDITED_MS = 200  # a handle moved less than this is not an edit
# Clips marked by eye instead (the October prototype, docs/highlights/labels.json): file name -> [start, end] in s.
EYE = os.path.join(HERE, 'labels_eye.json')


def main():
    fix = json.load(open(FIX)) if os.path.exists(FIX) else {}
    eye = json.load(open(EYE)) if os.path.exists(EYE) else {}
    clips = {}
    for d in ORDER:
        mm = [m for m in glob.glob(os.path.join(DUMPS, d, 'mmkv', '*')) if not m.endswith('.crc')]
        if not mm:
            continue
        raw = open(mm[0], 'rb').read().decode('latin-1')
        sessions = mmkv_objects(raw, 'session:')
        for cid, c in mmkv_objects(raw, 'clip:').items():
            f = os.path.join(DUMPS, d, 'clips', os.path.basename(c['path']))
            if not os.path.exists(f):
                continue
            s = sessions.get(c['sessionId'], {})
            bs = s.get('ballSport') or {}
            b = c.get('bounds') or {'startMs': 0, 'endMs': c['durationMs']}
            t = c['trim']
            edited = abs(t['startMs'] - b['startMs']) > EDITED_MS or abs(t['endMs'] - b['endMs']) > EDITED_MS
            sport = bs.get('sport') or bs.get('auto') or fix.get(c['sessionId'])
            clips[cid] = {
                'id': cid, 'session': c['sessionId'], 'file': os.path.relpath(f, HERE), 'source': c['source'],
                'createdAt': c['createdAt'],
                'day': datetime.datetime.fromtimestamp(c['createdAt'] / 1000, TZ).strftime('%Y-%m-%d %H:%M'),
                'sport': sport, 'shortSide': c.get('shortSide', 1080),
                'window': [b['startMs'] / 1000, min(b['endMs'], c['durationMs']) / 1000],
                'label': [t['startMs'] / 1000, t['endMs'] / 1000] if edited else None,
                'labelBy': 'editor' if edited else None,
            }
            name = os.path.basename(f)
            if not edited and name in eye:
                clips[cid]['label'], clips[cid]['labelBy'] = eye[name], 'olho'
    out = sorted(clips.values(), key=lambda c: c['createdAt'])
    json.dump(out, open(os.path.join(HERE, 'dataset.json'), 'w'), indent=1)
    by = {}
    for c in out:
        k = (c['sport'] or '?', 'rotulado' if c['label'] else 'sem rótulo')
        by[k] = by.get(k, 0) + 1
    for k in sorted(by):
        print(k, by[k])
    unknown = sorted({(c['session'], c['day'][:13]) for c in out if not c['sport']})
    print('sessões sem esporte:', len(unknown))
    for s in unknown:
        print(' ', s)


main()
