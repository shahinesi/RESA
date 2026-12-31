"""Check publisher page reachability and catalog mapping without retaining responses."""
import concurrent.futures
import csv
import json
from pathlib import Path
import sys
import subprocess
import tomllib
import urllib.parse

root = Path(__file__).resolve().parents[2]
channels = tomllib.loads((root / "configs/catalog.toml").read_text())["channels"]
pages = {row["id"]: row["url"] for row in json.loads((root / "scripts/live/pages.json").read_text())
         if row["id"] != "ifilm-direct"}
ids = [channel["id"] for channel in channels]
if len(ids) != len(set(ids)) or set(ids) != pages.keys():
    sys.exit("Catalog and publisher page IDs differ")


def check(channel):
    url = pages[channel["id"]]
    try:
        result = subprocess.run(
            ["curl", "--silent", "--location", "--proto", "=https", "--proto-redir", "=https",
             "--max-time", "25", "--user-agent", "Mozilla/5.0", "--output", "/dev/null",
             "--write-out", "%{http_code} %{url_effective}", url],
            capture_output=True, text=True, timeout=30, check=False,
        )
        status, final = result.stdout.split(" ", 1)
        final_host = urllib.parse.urlparse(final).hostname or ""
        error = result.returncode
    except (OSError, ValueError, subprocess.TimeoutExpired):
        status, final_host, error = "000", "", -1
    return channel["id"], channel.get("source", {}).get("language", "fa"), status, final_host, error


writer = csv.writer(sys.stdout, lineterminator="\n")
writer.writerow(("id", "language", "page_http", "final_host", "curl_exit"))
with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
    writer.writerows(pool.map(check, channels))
