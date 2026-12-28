"""Package a short recorded example with the built RESA UI. No server or model required."""
import argparse
import base64
import json
import re
import subprocess
import tempfile
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("results", type=Path)
parser.add_argument("--dist", type=Path, default=Path("apps/web/dist"))
parser.add_argument("--output", type=Path, required=True)
parser.add_argument("--manifest", type=Path, help="matching trusted ManaTTS HLS VOD and capture")
args = parser.parse_args()
assets = args.dist / "assets"
html = (args.dist / "index.html").read_text()
css = next(assets.glob("index-*.css")).read_text()
js = next(assets.glob("index-*.js")).read_text()
font = next(assets.glob("*.woff2"))
css = css.replace("/assets/"+font.name,
                  "data:font/woff2;base64,"+base64.b64encode(font.read_bytes()).decode())
lines = []
if args.manifest:
    for row in (args.results / "events.tsv").read_text().splitlines():
        cue = json.loads(row.split("\t", 1)[1])
        if cue["is_final"]:
            lines.append(dict(start=cue["start_ms"], end=cue["end_ms"], text=cue["text"]))
        if len(lines) == 2:
            break
else:
    for row in (args.results / "0.tsv").read_text().splitlines():
        kind, _, start, end, text = row.split("\t", 4)
        if kind == "final":
            lines.append(dict(start=round(float(start)*1000), end=round(float(end)*1000), text=text))
        if len(lines) == 2:
            break
if not lines or lines[-1]['end'] > 30000:
    raise ValueError("expected one or two short complete sentences")
with tempfile.TemporaryDirectory() as tmp:
    video = Path(tmp)/"wave.mp4"
    if args.manifest:
        subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-protocol_whitelist", "file,pipe",
                        "-i", str(args.manifest.resolve()), "-t", str(lines[-1]["end"]/1000+0.2),
                        "-map", "0:v:0", "-map", "0:a:0", "-c", "copy",
                        "-movflags", "+faststart", str(video)], check=True)
    else:
        subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-f", "f32le", "-ar", "16000",
                        "-ac", "1", "-t", str(lines[-1]["end"]/1000+0.2),
                        "-i", str(args.results/"audio.f32"), "-filter_complex",
                        "[0:a]showwaves=s=960x540:mode=cline:colors=0x70eed1:scale=sqrt,format=yuv420p[v]",
                        "-map", "[v]", "-map", "0:a", "-c:v", "libx264", "-crf", "24",
                        "-c:a", "aac", "-movflags", "+faststart", str(video)], check=True)
    media = "data:video/mp4;base64,"+base64.b64encode(video.read_bytes()).decode()
recording = json.dumps(dict(lines=lines, media=media)).replace("<", r"\u003c")
html = re.sub(r'<script type="module"[^>]*></script>', '', html)
html = re.sub(r'<link rel="stylesheet"[^>]*>', lambda _: "<style>"+css+"</style>", html)
html = html.replace("</body>", '<script id="resa-recording" type="application/json">'+recording+
                    '</script><script type="module">'+js+'</script></body>')
args.output.write_text(html)
