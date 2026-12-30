"""With no arguments list the missing IDs. With JSONL logs, export every attempt."""
import csv
import json
from pathlib import Path
import sys

fields = """id name checked buffer requested window startMs secondsPlayed frames dropped
audioBytes audioMs samples signal hidden stalls late partials finals history matched
distinct firstMatch foreign reconnects sessionChanged samePage state backstepMs rebased error result""".split()


def classify(row):
    if row["foreign"]:
        return "wrong_channel"
    if (row.get("error") or not row.get("samePage") or row["buffer"] != 30
            or row["window"] < 30 or row["sessionChanged"] or row["state"] != "live"
            or row["secondsPlayed"] < row["requested"] or row["requested"] < 90
            or min(row["frames"], row["audioBytes"], row["audioMs"], row["samples"] - row["hidden"]) <= 0):
        return "incomplete"
    if not row["signal"]:
        return "no_signal"
    if not row["finals"]:
        return "no_final"
    if not row["matched"]:
        return "not_seen"
    return "visible"


def main(paths):
    with (Path(__file__).resolve().parents[2] / "docs/live-inventory.csv").open() as f:
        pending = {row["id"]: row["name"] for row in csv.DictReader(f)
                   if row["visible_final_samples"] == "0"}
    if not paths:
        print(*pending)
        return
    writer = csv.DictWriter(sys.stdout, fieldnames=fields, extrasaction="ignore", lineterminator="\n")
    writer.writeheader()
    rows = [json.loads(line) for path in paths for line in Path(path).read_text().splitlines() if line]
    for row in sorted(rows, key=lambda r: r["checked"]):
        writer.writerow(dict(row, name=pending[row["id"]], result=classify(row)))
    missing = pending.keys() - {row["id"] for row in rows}
    if missing:
        sys.exit("Missing measurements for " + ", ".join(sorted(missing)))


if __name__ == "__main__":
    main(sys.argv[1:])
