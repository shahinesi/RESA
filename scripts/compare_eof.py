"""Score provisional and committed text on the same individual ManaTTS clips."""
import argparse
import csv
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import zipfile
from quality import ARCHIVE, scores


def decode(stream):
    committed = []
    provisional = ''
    before = None
    for row in stream.splitlines():
        if row == 'eof':
            before = ' '.join(committed+[provisional]).strip()
        elif row == 'clear':
            provisional = ''
        else:
            kind, _, _, _, text = row.split('\t', 4)
            if kind == 'partial':
                provisional = text
            elif kind == 'final':
                committed.append(text)
                provisional = ''
    if before is None:
        raise ValueError('missing pre-flush marker')
    return before, ' '.join(committed)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('data', type=Path)
    parser.add_argument('--binary', default='target/release/examples/quality')
    args = parser.parse_args()
    archive = args.data/'data.zip'
    if hashlib.sha256(archive.read_bytes()).hexdigest() != ARCHIVE:
        raise ValueError('unexpected recording archive')
    results = []
    with zipfile.ZipFile(archive) as z, (args.data/'metadata.csv').open(encoding='utf-8-sig') as f:
        for row in csv.DictReader(f):
            if row['match quality'] != 'HIGH':
                continue
            pcm = subprocess.run(['ffmpeg', '-v', 'error', '-protocol_whitelist', 'pipe',
                                  '-f', 'wav', '-i', 'pipe:0', '-ac', '1', '-ar', '16000',
                                  '-f', 'f32le', '-'], input=z.read(row['file name']),
                                 stdout=subprocess.PIPE, check=True).stdout
            stream = subprocess.run([args.binary, '0'], env={**os.environ, 'RESA_EOF_TRACE':'1'},
                                    input=pcm, capture_output=True, check=True).stdout.decode()
            before, after = decode(stream)
            ref = row['transcript']
            results.append(dict(file=row['file name'], reference=ref, provisional=before,
                                committed=after, pre=scores(ref, before), post=scores(ref, after)))
    for key in ('pre','post'):
        stats = {k:sum(item[key][k] for item in results)
                 for k in ('word_edits','words','char_edits','chars')}
        print(key, stats, file=sys.stderr)
    print(json.dumps(results, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
