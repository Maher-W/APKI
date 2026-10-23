#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
STAGE_DIR="$(mktemp -d)"
OUTPUT_DIR="$ROOT_DIR/generated-artifacts"
ARCHIVE="$OUTPUT_DIR/gemini-apk-builder-server.tar.gz"

cleanup() {
  rm -rf "$STAGE_DIR"
}
trap cleanup EXIT

mkdir -p "$STAGE_DIR/gemini-apk-builder" "$OUTPUT_DIR"
cp "$ROOT_DIR/package.json" \
  "$ROOT_DIR/pnpm-lock.yaml" \
  "$ROOT_DIR/pnpm-workspace.yaml" \
  "$ROOT_DIR/.npmrc" \
  "$ROOT_DIR/tsconfig.base.json" \
  "$STAGE_DIR/gemini-apk-builder/"

tar -C "$ROOT_DIR" \
  --exclude='node_modules' \
  --exclude='dist' \
  --exclude='*.tsbuildinfo' \
  -cf - \
  artifacts/api-server \
  lib/api-zod \
  lib/db \
  deploy/self-host \
  | tar -C "$STAGE_DIR/gemini-apk-builder" -xf -

tar -C "$STAGE_DIR" -czf "$ARCHIVE" gemini-apk-builder
printf 'Created %s\n' "$ARCHIVE"
