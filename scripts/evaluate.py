"""Score one consented, local Persian speech recording. No network access."""
import argparse
import pathlib
import subprocess
import unicodedata


def distance(a, b):
    row = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        next_row = [i]
        for j, y in enumerate(b, 1):
            next_row.append(min(row[j] + 1, next_row[-1] + 1, row[j-1] + (x != y)))
        row = next_row
    return row[-1]


def clean(text):
    text = unicodedata.normalize("NFC", text).replace("ي", "ی").replace("ك", "ک")
    return " ".join("".join(" " if unicodedata.category(c).startswith("P") else c
                            for c in text).split())


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("audio", type=pathlib.Path)
    parser.add_argument("reference", type=pathlib.Path)
    args = parser.parse_args()
    ref = clean(args.reference.read_text(encoding="utf-8"))
    if not ref:
        parser.error("empty reference")
    with subprocess.Popen(["ffmpeg", "-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe",
                           "-i", str(args.audio.resolve(strict=True)), "-vn", "-ar", "16000",
                           "-ac", "1", "-f", "f32le", "-"], stdout=subprocess.PIPE) as proc:
        result = subprocess.run(["target/release/examples/listen"], stdin=proc.stdout,
                                capture_output=True, text=True)
        proc.stdout.close()
        if proc.wait() or result.returncode:
            raise SystemExit(result.stderr or "audio extraction failed")
    hyp = clean(result.stdout)
    print(result.stderr.strip())
    print("WER", distance(ref.split(), hyp.split()) / len(ref.split()))
    print("CER", distance(ref, hyp) / len(ref))
