"""Summarize resource samples without retaining session IDs or caption text."""
import json
import statistics
import sys
from collections import defaultdict

samples = defaultdict(list)
with open(sys.argv[1]) as source:
    for line in source:
        if line.strip():
            row = json.loads(line)
            samples[row["count"]].append(row)

print("| Channels | Samples | Process | Mean CPU % | Mean RSS MiB | Peak RSS MiB | RSS change MiB |")
print("| ---: | ---: | --- | ---: | ---: | ---: | ---: |")
for count, rows in sorted(samples.items()):
    for group in ("rust", "ffmpeg", "browser", "other", "viewer", "total"):
        def value(row, key):
            groups = row["processes"]
            return sum(p[key] for p in groups.values()) if group == "total" else groups[group][key]
        cpu = [value(row, "cpu") for row in rows]
        rss = [value(row, "rssMiB") for row in rows]
        print(f"| {count} | {len(rows)} | {group} | {statistics.mean(cpu):.1f} | "
              f"{statistics.mean(rss):.1f} | {max(rss)} | {rss[-1]-rss[0]:+d} |")
print()
print("| Channels | Live channel samples | Caption matches | Foreign cues | First / last audio ms |")
print("| ---: | ---: | ---: | ---: | --- |")
for count, rows in sorted(samples.items()):
    live = sum(c["state"] == "live" for r in rows for c in r["channels"])
    matched = sum(sum(r["matched"]) for r in rows)
    foreign = sum(sum(r["foreign"]) for r in rows)
    first = ",".join(str(c["audioMs"]) for c in rows[0]["channels"])
    last = ",".join(str(c["audioMs"]) for c in rows[-1]["channels"])
    print(f"| {count} | {live}/{count * len(rows)} | {matched} | {foreign} | {first} / {last} |")
