#!/usr/bin/env bash
# Creates generated-artifacts/gemini-apk-builder-server.tar.gz and .zip from the
# committed project (git archive), for copying to a server. Commit first.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
OUTPUT_DIR="$ROOT_DIR/generated-artifacts"
mkdir -p "$OUTPUT_DIR"

git -C "$ROOT_DIR" archive --format=tar.gz --prefix=gemini-apk-builder-server/ \
  -o "$OUTPUT_DIR/gemini-apk-builder-server.tar.gz" HEAD
# No top-level folder in the zip: Windows "Extract All" already creates one named after it.
git -C "$ROOT_DIR" archive --format=zip \
  -o "$OUTPUT_DIR/gemini-apk-builder-server.zip" HEAD
printf 'Created %s and .zip\n' "$OUTPUT_DIR/gemini-apk-builder-server.tar.gz"
