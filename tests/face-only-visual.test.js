const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const historyStorage = fs.readFileSync(
  path.join(root, "history-storage.js"),
  "utf8",
);
const visualModel = fs.readFileSync(path.join(root, "visual-model.js"), "utf8");
const faceDetector = fs.readFileSync(path.join(root, "face-detector.js"), "utf8");
const wasmLoaders = ["vision_wasm_internal.js", "vision_wasm_nosimd_internal.js"]
  .map((file) => fs.readFileSync(path.join(root, "vendor", "mediapipe", "wasm", file), "utf8"));

assert.match(visualModel, /beespy-face-visual-v3/);
assert.match(historyStorage, /BeeSpyFaceDetector\.detect\(source\)/);
assert.match(historyStorage, /throw new Error\('No clear face detected'\)/);
assert.match(historyStorage, /faceOnly: true/);
assert.match(historyStorage, /detectorVersion: globalThis\.BeeSpyFaceDetector\.VERSION/);
assert.match(historyStorage, /const errors = \[\]/);
assert.match(historyStorage, /errors\.push\(message\)/);
assert.doesNotMatch(historyStorage, /const sourceX = Math\.max\(0, \(sourceWidth - side\) \/ 2\)/);
assert.match(faceDetector, /largest reliable face/);
assert.match(faceDetector, /return selectFaceCrop\(result\?\.detections, width, height\)/);
assert.match(faceDetector, /loaderModule\.default/);
assert.match(faceDetector, /wasmLoaderPath: undefined/);
assert.match(faceDetector, /function isBenignRuntimeDiagnostic/);
assert.match(faceDetector, /printErr: runtimePrintError/);
assert.doesNotMatch(faceDetector, /https:\/\//);
for (const wasmLoader of wasmLoaders) {
  assert.match(wasmLoader, /export default ModuleFactory/);
  assert.match(wasmLoader, /typeof globalThis\.custom_dbg === "function"/);
  assert.match(wasmLoader, /benignStartupMessage/);
  assert.match(wasmLoader, /debugMessage\.replace\(\/\\0\/g, ""\)\.trim\(\)/);
  assert.match(wasmLoader, /OpenGL error checking is disabled/);
  assert.match(wasmLoader, /Created TensorFlow Lite XNNPACK delegate for CPU/);
  assert.match(wasmLoader, /Disabling support for feedback tensors/);
}

const content = fs.readFileSync(path.join(root, "content.js"), "utf8");
assert.match(content, /Face analysis failed:/);
assert.match(content, /face scores and use high-confidence profile signals/);

console.log("BeeSpy face-only visual pipeline tests passed");
