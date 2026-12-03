#!/bin/sh
# Re-download the bundled MediaPipe library, gesture model and face model.
# Usage: scripts/update-vendor.sh [mediapipe-version]   (default: the version this extension was tested with)
#
# Sources: the @mediapipe/tasks-vision package on npm, and Google's model storage. After updating, reload the
# extension in chrome://extensions and check that a gesture still works. MediaPipe changes how it loads its
# WebAssembly between versions; content/content.js depends on vision_wasm_module_internal.js setting
# globalThis.ModuleFactory.
set -e
VERSION="${1:-1.2.3}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

cd "$WORK"
npm pack "@mediapipe/tasks-vision@$VERSION" --silent >/dev/null
tar xzf mediapipe-tasks-vision-*.tgz
cp package/vision_bundle.mjs \
   package/wasm/vision_wasm_module_internal.js \
   package/wasm/vision_wasm_module_internal.wasm \
   "$ROOT/vendor/mediapipe/"
sed -i.bak '/^\/\/# sourceMappingURL=/d' "$ROOT/vendor/mediapipe/vision_bundle.mjs" && rm "$ROOT/vendor/mediapipe/vision_bundle.mjs.bak"

curl -sSfL -o "$ROOT/vendor/models/gesture_recognizer.task" \
  "https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/latest/gesture_recognizer.task"

curl -sSfL -o "$ROOT/vendor/models/face_landmarker.task" \
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task"

echo "Updated MediaPipe to $VERSION and refreshed the gesture and face models. Then run scripts/build-bookmarklet.sh."
