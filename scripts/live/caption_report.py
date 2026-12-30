"""List the original pending IDs or --languages cohort. With JSONL logs, export each attempt."""
import csv
import json
from pathlib import Path
import sys

fields = """id name checked language dir languageErrors buffer requested window startMs secondsPlayed frames dropped
audioBytes audioMs samples signal hidden stalls late partials finals history matched
distinct firstMatch foreign reconnects sessionChanged samePage state backstepMs rebased error result""".split()


languages = {"tv1": "fa", "presstv": "en", "ifilmen": "en", "alalam": "ar",
             "ifilmarabic": "ar", "alalam-syria": "ar", "alkosar": "ar", "hispan": "es"}


def classify(row, expected=None):
    if expected and (row.get("language") != expected
                     or row.get("dir") != ("ltr" if expected in ("en", "es") else "rtl")):
        return "wrong_language"
    if row.get("languageErrors"):
        return "wrong_language"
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
        catalog = list(csv.DictReader(f))
        names = {row["id"]: row["name"] for row in catalog}
        pending = {row["id"]: row["name"] for row in catalog if row["visible_final_samples"] == "0"}
    check_languages = bool(paths and paths[0] == "--languages")
    if check_languages:
        paths = paths[1:]
        pending = {key: names[key] for key in languages}
    if not paths:
        print(*pending)
        return
    writer = csv.DictWriter(sys.stdout, fieldnames=fields, extrasaction="ignore", lineterminator="\n")
    writer.writeheader()
    rows = [json.loads(line) for path in paths for line in Path(path).read_text().splitlines() if line]
    for row in sorted(rows, key=lambda r: r["checked"]):
        expected = languages[row["id"]] if check_languages else None
        writer.writerow(dict(row, name=pending[row["id"]], result=classify(row, expected)))
    missing = pending.keys() - {row["id"] for row in rows}
    if missing:
        sys.exit("Missing measurements for " + ", ".join(sorted(missing)))


if __name__ == "__main__":
    main(sys.argv[1:])
