#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
: "${JAVA_HOME:?Set JAVA_HOME to JDK 17}"
export PATH="$JAVA_HOME/bin:$PATH"
: "${ANDROID_HOME:?Set ANDROID_HOME to the Android SDK}"
: "${SMART_CLOTHESPIN_KEYSTORE:?Set the path to your private signing keystore}"
: "${SMART_CLOTHESPIN_SIGNING_PASSWORD:?Load the private signing password into the environment}"
INPUT="$ROOT/app/build/outputs/apk/release/app-release-unsigned.apk"
OUTPUT="${1:-$ROOT/artifacts/SmartClothespin.apk}"
[ -f "$INPUT" ] || { printf 'Build :app:assembleRelease first.\n' >&2; exit 1; }
[ -f "$SMART_CLOTHESPIN_KEYSTORE" ] || { printf 'Signing keystore not found.\n' >&2; exit 1; }
mkdir -p "$(dirname "$OUTPUT")"
"$ANDROID_HOME/build-tools/35.0.0/apksigner" sign \
  --ks "$SMART_CLOTHESPIN_KEYSTORE" --ks-key-alias smart-clothespin \
  --ks-pass env:SMART_CLOTHESPIN_SIGNING_PASSWORD \
  --key-pass env:SMART_CLOTHESPIN_SIGNING_PASSWORD \
  --out "$OUTPUT" "$INPUT"
"$ANDROID_HOME/build-tools/35.0.0/apksigner" verify --verbose "$OUTPUT"
sha256sum "$OUTPUT"
