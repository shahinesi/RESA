"""Paced single-reader test of the native worker. Unix, local PCM input only."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import time


def wait(child, started):
    _, status, ru = os.wait4(child.pid, 0)
    child.returncode = os.waitstatus_to_exitcode(status)
    seconds = time.monotonic()-started
    return dict(exit=child.returncode, duration_s=round(seconds, 3),
                cpu_pct=round(100*(ru.ru_utime+ru.ru_stime)/seconds, 3),
                peak_mib=round(ru.ru_maxrss/(1048576 if sys.platform == 'darwin' else 1024), 2))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('pcm', type=Path, help="mono 16 kHz f32le")
    parser.add_argument('--binary', default='target/release/examples/recorded')
    parser.add_argument('--seconds', type=int, default=1800)
    parser.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()
    if not 1 <= args.seconds <= 7200 or not args.pcm.is_file():
        parser.error("expected a local file and 1 to 7200 seconds")
    args.out.mkdir(parents=True, exist_ok=True)
    cmd = ['ffmpeg', '-nostdin', '-v', 'error', '-re', '-stream_loop', '-1',
           '-protocol_whitelist', 'file,pipe', '-f', 'f32le', '-ar', '16000', '-ac', '1',
           '-i', str(args.pcm.resolve()), '-t', str(args.seconds), '-threads', '1',
           '-af', 'aresample=16000,aformat=sample_fmts=flt:channel_layouts=mono,asettb=1/16000,asetnsamples=n=1600:p=1',
           '-c:a', 'pcm_f32le', '-f', 'f32le', 'pipe:1']
    with (args.out/'events.tsv').open('wb') as out, (args.out/'worker.log').open('wb') as log:
        start = time.monotonic()
        ffmpeg = subprocess.Popen(cmd, stdout=subprocess.PIPE)
        try:
            worker = subprocess.Popen([args.binary, str(args.out/'recent.vtt')],
                                      stdin=ffmpeg.stdout, stdout=out, stderr=log)
            ffmpeg.stdout.close()
            try:
                result = dict(ffmpeg=wait(ffmpeg, start), worker=wait(worker, start))
            finally:
                if worker.poll() is None:
                    worker.kill()
                    worker.wait()
        finally:
            if ffmpeg.poll() is None:
                ffmpeg.kill()
                ffmpeg.wait()
    print(result)
    print((args.out/'worker.log').read_text())
    (args.out/'usage.json').write_text(json.dumps(result, indent=2)+'\n')
    if any(v['exit'] for v in result.values()):
        raise SystemExit('child failed')


if __name__ == '__main__':
    main()
