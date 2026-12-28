"""Evaluate one CC0 ManaTTS sample archive, one process at a time. No network."""
import argparse
import csv
import hashlib
import json
import os
from pathlib import Path
import re
import statistics
import subprocess
import sys
import tempfile
import time
import zipfile

from evaluate import clean, distance

ARCHIVE = '1c3bedc0c65fd20d0d1c885293beba2d7ab5dcd4281e50d6e81698fa7f0a6c7b'


def measure(args, source, output, errors):
    start = time.monotonic()
    with subprocess.Popen(args, stdin=source, stdout=output, stderr=errors) as p:
        _, status, usage = os.wait4(p.pid, 0)
        p.returncode = os.waitstatus_to_exitcode(status)
        if p.returncode:
            raise RuntimeError(f'{args[0]} exited {p.returncode}')
    wall = time.monotonic() - start
    return dict(wall_s=round(wall, 4),
                cpu_pct=round(100*(usage.ru_utime+usage.ru_stime)/wall, 2),
                max_mib=round(usage.ru_maxrss/(1048576 if sys.platform == 'darwin' else 1024), 2))


def scores(ref, text):
    a, b = clean(ref), clean(text)
    words = distance(a.split(), b.split())
    chars = distance(a, b)
    return dict(word_edits=words, words=len(a.split()), char_edits=chars, chars=len(a),
                wer=round(words/len(a.split()), 5), cer=round(chars/len(a), 5))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('data', type=Path, help='contains metadata.csv and data.zip')
    parser.add_argument('--binary', default='target/release/examples/quality')
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--variant', choices=['clean', 'fast', 'noise'], default='clean')
    args = parser.parse_args()
    args.out.mkdir(exist_ok=True, parents=True)
    archive = args.data / 'data.zip'
    if hashlib.sha256(archive.read_bytes()).hexdigest() != ARCHIVE:
        raise ValueError('unexpected sample revision')
    with (args.data / 'metadata.csv').open(encoding='utf-8-sig') as f:
        rows = [r for r in csv.DictReader(f) if r['match quality'] == 'HIGH']
    reference = ' '.join(r['transcript'] for r in rows)
    with tempfile.TemporaryDirectory() as tmp, zipfile.ZipFile(archive) as z:
        files = []
        for row in rows:
            name = row['file name']
            if not re.fullmatch(r'[0-9-]+\.wav', name):
                raise ValueError(name)
            path = Path(tmp)/name
            path.write_bytes(z.read(name))
            files.append(f"file '{path}'")
        listing = Path(tmp)/'input.txt'
        listing.write_text('\n'.join(files)+'\n')
        params = ['ffmpeg', '-nostdin', '-v', 'error', '-protocol_whitelist', 'file,pipe',
                  '-f', 'concat', '-safe', '0', '-i', str(listing)]
        if args.variant == 'fast':
            params += ['-af', 'atempo=1.25']
        if args.variant == 'noise':
            params += ['-f', 'lavfi', '-i', 'anoisesrc=c=pink:a=0.04:s=17:r=16000',
                       '-filter_complex', '[0:a][1:a]amix=inputs=2:duration=first:normalize=0']
        pcm = args.out/'audio.f32'
        with pcm.open('wb') as out:
            ff = measure(params+['-ar', '16000', '-ac', '1', '-f', 'f32le', '-'],
                         subprocess.DEVNULL, out, None)
    print('clips', len(rows), 'FFmpeg', ff, flush=True)
    results = dict(variant=args.variant, clips=len(rows), ffmpeg=ff, runs=[])
    for window in [0, 30, 60, 120]:
        path = args.out/f'{window}.tsv'
        err = path.with_suffix('.log')
        with pcm.open('rb') as src, path.open('wb') as out, err.open('wb') as log:
            run = measure([args.binary, str(window)], src, out, log)
        run.update({k:float(v) for k,v in re.findall(r'(\w+)=([0-9.]+)', err.read_text())})
        run['window_s'] = window
        final = []
        lag = {'partial': [], 'final': []}
        for line in path.read_text().splitlines():
            kind, at, _, end, text = line.split('\t', 4)
            lag[kind].append(round(float(at)-1000*float(end), 1))
            if kind == 'final':
                final.append(text)
        for kind, values in lag.items():
            if values:
                run[kind+'_median_ms'] = statistics.median(values)
                run[kind+'_p95_ms'] = sorted(values)[(95*len(values)-1)//100]
        run.update(scores(reference, ' '.join(final)))
        print(run, flush=True)
        results['runs'].append(run)
    (args.out/'summary.json').write_text(json.dumps(results, indent=2)+'\n')


if __name__ == '__main__':
    main()
