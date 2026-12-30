#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
dest="$PWD/target/test-web"
apps/web/node_modules/.bin/tsc --target es2022 --strict --skipLibCheck --module commonjs --outDir "$dest" \
  apps/web/timing.ts apps/web/continuity.ts apps/web/catalog.ts apps/web/remote.ts
RESA_CONTINUITY_JS="$dest/continuity.js" RESA_TIMING_JS="$dest/timing.js" \
  RESA_CATALOG_JS="$dest/catalog.js" RESA_REMOTE_JS="$dest/remote.js" node --test apps/web/*.test.cjs
