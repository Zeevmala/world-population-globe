#!/usr/bin/env bash
# The gate. The factory runs the default branch's copy of this file after every
# build, on a runner with a read-only token. Exit non-zero to fail the run.
# Mirrors the first job of .github/workflows/ci.yml: queue lint, verify, verify:data.
# Not here: qa:render (needs headless Chromium; it stays in ci.yml's render job).
set -euo pipefail
export CI=true

npm run queue -- lint
npm run verify        # eslint, vitest, tsc -b && vite build
npm run verify:data   # population sums, counts, CRS bounds, H3 roll-ups, file sizes
