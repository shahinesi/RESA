"""Collect isolated server and child process metrics on macOS or Linux."""
import argparse
import json
import subprocess
import time
import urllib.request

parser = argparse.ArgumentParser()
parser.add_argument("pid", type=int)
parser.add_argument("channel")
parser.add_argument("--samples", type=int, default=30)
args = parser.parse_args()
last = None
for _ in range(args.samples):
    url = f"http://127.0.0.1:8080/api/v1/channels/{args.channel}/status"
    with urllib.request.urlopen(url, timeout=3) as response:
        row = json.load(response)
    now = time.monotonic()
    if last:
        row["ws_per_s"] = (row["messages_sent"]-last[1])/(now-last[0])
    last = now, row["messages_sent"]
    for key, pid in (("app", args.pid), ("ffmpeg", row["metrics"]["ffmpeg_pid"])):
        if pid:
            data = subprocess.run(["ps", "-p", str(pid), "-o", "%cpu=,rss="],
                                  text=True, capture_output=True).stdout.split()
            if len(data) == 2:
                row[key] = dict(cpu_percent=data[0], rss_kib=int(data[1]))
    print(json.dumps(row), flush=True)
    time.sleep(2)
