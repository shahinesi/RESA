"""Repackage the trusted ManaTTS VOD into a bounded, local live-style HLS window."""
import argparse
from pathlib import Path
import subprocess
import tempfile


def rolling(source, output, seconds=None):
    output.mkdir(parents=True, exist_ok=False)
    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        clip = Path(tmp) / 'clip.mp4'
        ff = ['ffmpeg', '-nostdin', '-v', 'error', '-protocol_whitelist', 'file']
        streams = ['-map', '0:v:0', '-map', '0:a:0', '-c', 'copy']
        subprocess.run(ff + ['-i', str(source.resolve(strict=True))] + streams + [str(clip)],
                       check=True)
        cmd = ff + ['-stream_loop', '-1', '-re', '-i', str(clip)] + streams
        if seconds is not None:
            cmd += ['-t', str(seconds)]
        subprocess.run(cmd + ['-f', 'hls', '-hls_time', '4', '-hls_list_size', '24',
                              '-hls_flags', 'delete_segments+omit_endlist+temp_file',
                              str(output / 'index.m3u8')], check=True)


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('output', type=Path, help='fresh private output directory')
    ap.add_argument('--source', type=Path, default=Path('target/phase3/hls/index.m3u8'))
    ap.add_argument('--seconds', type=int, help='stop after this many seconds of media')
    args = ap.parse_args()
    if args.seconds is not None and args.seconds < 4:
        ap.error('need at least one segment')
    try:
        rolling(args.source, args.output, args.seconds)
    except KeyboardInterrupt:
        raise SystemExit(130)
