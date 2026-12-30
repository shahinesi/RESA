"""Join scan.cjs and check.cjs JSON lines by official URL / RESA id, without copying media URLs."""
import csv
import json
from pathlib import Path
import sys
import tomllib

root = Path(__file__).resolve().parents[2]
pages = json.loads((root / "scripts/live/pages.json").read_text())
channels = tomllib.loads((root / "configs/catalog.toml").read_text())["channels"]
observations = [json.loads(line) for path in sys.argv[1:] for line in Path(path).read_text().splitlines() if line]


def failure(row):
    if row.get("error"):
        return row["error"]
    if row.get("restricted") or row.get("encrypted"):
        return "restricted"
    if row.get("ended"):
        return "ended"
    if not row.get("player"):
        return "no_player"
    if row.get("manifest") not in (200, 206):
        return "manifest_" + str(row.get("manifest", "absent"))
    if not row.get("advanced"):
        return "no_progress"
    if not row.get("probe") or not row.get("ffmpeg") or not row.get("pcmBytes"):
        return "no_decode"
    if not row.get("audioBytes") or not row.get("secondsPlayed"):
        return "no_player_progress"
    return "ok"


def report(c):
    key = c["id"]
    url = next(p["url"] for p in pages if p["id"] == key)
    scans = [o for o in observations if o.get("url") == url]
    tests = [o for o in observations if o.get("id") == key and "samePage" in o]
    scan, test = (scans or [{}])[-1], (tests or [{}])[-1]
    streams = scan.get("streams", [])
    video = next((s for s in streams if s["codec_type"] == "video"), {})
    tracks = [s for s in streams if s["codec_type"] == "audio"]
    played = all(test.get(k, 0) > 0 for k in ("width", "frames", "secondsPlayed", "audioBytes", "audioMs"))
    return {
        "id": key, "name": c["name"], "category": c["category"], "official_player": url,
        "source_time_utc": scan.get("checked"), "page_http": scan.get("page"),
        "player": scan.get("player"), "channel_api": scan.get("channelApi"),
        "redirect": scan.get("redirect"), "manifest_http": scan.get("manifest"),
        "mime": scan.get("mime"), "cdn": scan.get("cdn"), "session_query": scan.get("parameters"),
        "referer_observed": scan.get("referer"), "variants": scan.get("variants"),
        "sequence": scan.get("sequence"), "advanced": scan.get("advanced"),
        "window_s": scan.get("seconds"), "source_video": video.get("codec_name"),
        "source_width": video.get("width"), "source_height": video.get("height"),
        "audio_tracks": len(tracks), "audio": "+".join(a["codec_name"] for a in tracks),
        "hz": tracks[0].get("sample_rate") if tracks else None, "ffprobe": scan.get("probe"),
        "ffmpeg": scan.get("ffmpeg"), "pcm_bytes": scan.get("pcmBytes"),
        "source_attempts": "|".join(map(failure, scans)) or "not_tested",
        "resa_time_utc": test.get("checked"), "internal": test.get("samePage"),
        "resa_av": "observed" if played and test["samePage"] else "failed" if tests else "not_tested",
        "resa_s": test.get("secondsPlayed"), "frames": test.get("frames"),
        "decoded_audio_bytes": test.get("audioBytes"), "asr_ms": test.get("audioMs"),
        "final_events": test.get("finals"), "visible_final_samples": test.get("matched"),
        "transcript_lines": test.get("history"), "foreign_events": test.get("foreign"),
        "reconnects": test.get("reconnects"), "last_state": test.get("status"),
        "redistribution": c["authorization"],
    }


reports = list(map(report, channels))
writer = csv.DictWriter(sys.stdout, fieldnames=reports[0].keys(), lineterminator="\n")
writer.writeheader()
writer.writerows(reports)
