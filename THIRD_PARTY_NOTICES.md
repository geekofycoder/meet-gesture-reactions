# Third-party notices

The `vendor/` folder contains unmodified files from Google's MediaPipe, licensed under the Apache License 2.0.
A copy of that license is in [`vendor/mediapipe/LICENSE`](vendor/mediapipe/LICENSE).

| Files | Source | License |
|---|---|---|
| `vendor/mediapipe/vision_bundle.mjs`, `vision_wasm_module_internal.js`, `vision_wasm_module_internal.wasm` | [`@mediapipe/tasks-vision`](https://www.npmjs.com/package/@mediapipe/tasks-vision) 1.2.3 on npm (the source-map comment was removed from `vision_bundle.mjs`) | Apache 2.0, Copyright Google LLC |
| `vendor/models/gesture_recognizer.task` | [MediaPipe gesture recognizer model](https://ai.google.dev/edge/mediapipe/solutions/vision/gesture_recognizer), float16 | Apache 2.0, Copyright Google LLC |
| `vendor/models/face_landmarker.task` | [MediaPipe face landmarker model](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker), float16 | Apache 2.0, Copyright Google LLC |

Everything outside `vendor/` is this project's own code, under the MIT license in [`LICENSE`](LICENSE).
