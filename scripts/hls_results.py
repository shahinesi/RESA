"""Aggregate a completed local ManaTTS HLS capture without exporting speech."""
import argparse
import csv
import hashlib
import json
from pathlib import Path

from analyze_soak import analyze
from quality import scores

parser = argparse.ArgumentParser()
parser.add_argument('capture', type=Path)
parser.add_argument('metadata', type=Path)
args = parser.parse_args()
folder = args.capture
usage = json.loads((folder/'usage.json').read_text())
if any(usage[k]['exit'] for k in ('ffmpeg', 'worker')):
    raise ValueError("child failed")
stats = analyze(folder)
pts = [tuple(map(int, line.split())) for line in (folder/'pts.tsv').read_text().splitlines()]
if len(pts) != stats['frames']:
    raise ValueError('frame count mismatch')
usage.update(first_filter_ms=pts[0][0], first_pts=pts[0][1], last_pts=pts[-1][1],
             pts_gaps=sum(b[1]-a[1] != 1600 for a,b in zip(pts,pts[1:])),
             rtf=round(stats['compute_s']/stats['input_s'],5), events=stats,
             vtt_cues=(folder/'recent.vtt').read_text().count(' --> '))
if hashlib.sha256(args.metadata.read_bytes()).hexdigest() != '0d93bd899dae8f238364a3c490056e578f32edc51956e66b0870be53c5428a12':
    raise ValueError('wrong reference')
with args.metadata.open(encoding='utf-8-sig') as f:
    ref = ' '.join(r['transcript'] for r in csv.DictReader(f) if r['match quality']=='HIGH')
lines = []
for line in (folder/'events.tsv').read_text().splitlines():
    elapsed, data = line.split('\t',1)
    cue = json.loads(data)
    if cue['is_final']:
        if not lines:
            usage['first_final_ms'] = int(elapsed)
        lines.append(cue['text'])
usage['quality'] = scores(ref, ' '.join(lines))
print(json.dumps(usage, indent=2))
