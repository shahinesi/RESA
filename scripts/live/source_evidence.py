"""Convert official-player scan JSONL to a shareable, URL-free evidence table."""
import csv
import json
import sys

writer = csv.writer(sys.stdout, lineterminator="\n")
writer.writerow(("id", "checked_utc", "page_http", "player", "manifest_http", "mime",
                 "cdn_host", "redirect_http", "advanced", "encrypted", "ended", "restricted",
                 "video_codecs", "audio_codecs", "audio_hz", "ffprobe", "ffmpeg", "pcm_bytes",
                 "played_seconds", "decoded_audio_bytes", "error", "redistribution"))
with open(sys.argv[1]) as source:
    for line in source:
        if not line.strip():
            continue
        r = json.loads(line)
        streams = r.get("streams", [])
        video = [s.get("codec_name", "") for s in streams if s.get("codec_type") == "video"]
        audio = [s.get("codec_name", "") for s in streams if s.get("codec_type") == "audio"]
        rates = [str(s.get("sample_rate", "")) for s in streams if s.get("codec_type") == "audio"]
        writer.writerow((r.get("id"), r.get("checked"), r.get("page"), r.get("player"),
                         r.get("manifest"), r.get("mime"), r.get("cdn"), r.get("redirect"),
                         r.get("advanced"), r.get("encrypted"), r.get("ended"), r.get("restricted"),
                         "|".join(video), "|".join(audio), "|".join(rates), r.get("probe"),
                         r.get("ffmpeg"), r.get("pcmBytes"), r.get("secondsPlayed"),
                         r.get("audioBytes"), r.get("error"), "PENDING_AUTHORIZATION"))
