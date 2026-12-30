#!/bin/bash
# Official TinyASR archives. Do not overwrite locally supplied weights.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
dir=${RESA_MODELS:-models}
mkdir -p "$dir"
revision=0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239
base="https://huggingface.co/TelegramMessenger/TinyASR/resolve/$revision/models"
tmp=$(mktemp -d "$dir/.tinyasr.XXXXXXXX")
trap 'rm -f "$tmp/archive.gz" "$tmp/weight" && rmdir "$tmp"' EXIT

verify_digest() {
  local file=$1 digest=$2
  [[ "$(shasum -a 256 < "$file" | cut -d ' ' -f1)" == "$digest" ]] ||
    { echo "SHA-256 mismatch for $file" >&2; return 1; }
}

install_weight() {
  local name=$1 archive_hash=$2 weight_hash=$3
  if [[ -e "$dir/$name" ]]; then
    verify_digest "$dir/$name" "$weight_hash"
  else
    curl -fsSL --proto '=https' --proto-redir '=https' --connect-timeout 20 --max-time 300 \
      "$base/$name.gz" -o "$tmp/archive.gz"
    verify_digest "$tmp/archive.gz" "$archive_hash"
    gzip -dc "$tmp/archive.gz" > "$tmp/weight"
    verify_digest "$tmp/weight" "$weight_hash"
    ln "$tmp/weight" "$dir/$name"
    rm "$tmp/weight"
  fi
  echo "Verified $name"
}

install_weight silero_vad.onnx \
  4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13 \
  f6f4407b41e05e277e7f5cfd9b9ae957b1dfe763c6076a934734c0b448e09b31
install_weight fa.tzf \
  88dce8f9af55e337f325834222808017fe5764a35e5a8ac52375b4779808e71f \
  a80a02ad9ebf8d07b44ab748f7117a76406dab060b4db24d919095e4aab18d8e
install_weight en-es-it-pt.tzf \
  7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20 \
  93d31b5893148bc52012611ad0075fd84d1b51eee5b32bac8fca39fa1c8afdf3
install_weight ar.tzf \
  ab77dcb6a17fd2b4b0d0ecf1534f6b1147ab28dbabcd6e5a4c4340bdd5eeb4e3 \
  9d7104277ee5cb5e6e2b66ad135ea1eea841ea43b1eb4108227e1ad47bcfaf41
