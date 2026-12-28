"""Paced, private VOD measurement. One real recorded worker, no HTTP or browser."""
import argparse
import json
import subprocess
import threading
import time
from pathlib import Path

from soak import wait


def capture(manifest, worker, out):
    out.mkdir(parents=True, exist_ok=False)
    cmd = ['ffmpeg', '-nostdin', '-hide_banner', '-nostats', '-loglevel', 'info',
           '-protocol_whitelist', 'file,pipe', '-re', '-copyts', '-i', str(manifest.resolve()),
           '-map', '0:a:0', '-vn', '-sn', '-dn', '-threads', '1', '-af',
           'aresample=16000,aformat=sample_fmts=flt:channel_layouts=mono,'
           'asettb=1/16000,asetnsamples=n=1600:p=1,ashowinfo',
           '-c:a', 'pcm_f32le', '-f', 'f32le', 'pipe:1']
    with (out/'events.tsv').open('wb') as events, (out/'worker.log').open('wb') as log, \
            (out/'pts.tsv').open('w') as pts:
        start = time.monotonic()
        with subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE) as ff:
            def drain():
                for line in ff.stderr:
                    if line.startswith(b'[Parsed_ashowinfo_') and b'nb_samples:1600' in line:
                        tick = int(line.split(b' pts:')[1].split()[0])
                        print(round(1000*(time.monotonic()-start)), tick, sep='\t', file=pts)
            reader = threading.Thread(target=drain)
            reader.start()
            try:
                origin = time.monotonic()
                with subprocess.Popen([worker, str(out/'recent.vtt')], stdin=ff.stdout,
                                      stdout=events, stderr=log) as rust:
                    ff.stdout.close()
                    try:
                        stats = dict(worker_start_ms=round(1000*(origin-start)),
                                     ffmpeg=wait(ff, start), worker=wait(rust, origin))
                    finally:
                        if rust.poll() is None:
                            rust.kill()
            finally:
                if ff.poll() is None:
                    ff.kill()
                reader.join()
    (out/'usage.json').write_text(json.dumps(stats, indent=2)+'\n')
    print(stats)
    if stats['ffmpeg']['exit'] or stats['worker']['exit']:
        raise SystemExit('capture failed')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('manifest', type=Path, help='trusted local HLS VOD only')
    parser.add_argument('out', type=Path)
    parser.add_argument('--worker', default='target/release/examples/recorded')
    args = parser.parse_args()
    capture(args.manifest, args.worker, args.out)
