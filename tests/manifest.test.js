const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));

assert.equal(manifest.manifest_version, 3);
assert.equal(manifest.version, "1.6.0");
assert.deepEqual(manifest.permissions, ["storage", "unlimitedStorage", "debugger"]);
assert.equal(manifest.permissions.includes("debugger"), true);
assert.deepEqual(manifest.content_scripts[0].js, ["ai-model.js", "content.js"]);
assert.deepEqual(manifest.content_scripts[1].js, [
  "face-detector.js",
  "visual-model.js",
  "history-storage.js",
]);
assert.match(
  manifest.content_security_policy.extension_pages,
  /'wasm-unsafe-eval'/,
);
const resources = manifest.web_accessible_resources.flatMap(
  (entry) => entry.resources || [],
);
assert.equal(resources.includes("vendor/mediapipe/vision_bundle.mjs"), true);
assert.equal(resources.includes("vendor/mediapipe/wasm/*"), true);
assert.equal(
  resources.includes("vendor/mediapipe/blaze_face_short_range.tflite"),
  true,
);
assert.equal(resources.includes("vendor/mediapipe/face_landmarker.task"), false);
assert.equal(
  manifest.content_scripts.some((entry) =>
    (entry.js || []).includes("face-geometry.js"),
  ),
  false,
);

for (const script of manifest.content_scripts.flatMap((entry) => entry.js || [])) {
  assert.equal(fs.existsSync(path.join(root, script)), true, `${script} should exist`);
}

for (const asset of [
  "vendor/mediapipe/vision_bundle.mjs",
  "vendor/mediapipe/wasm/vision_wasm_internal.js",
  "vendor/mediapipe/wasm/vision_wasm_internal.wasm",
  "vendor/mediapipe/wasm/vision_wasm_nosimd_internal.js",
  "vendor/mediapipe/wasm/vision_wasm_nosimd_internal.wasm",
  "vendor/mediapipe/blaze_face_short_range.tflite",
]) {
  assert.equal(fs.existsSync(path.join(root, asset)), true, `${asset} should exist`);
}

for (const retiredAsset of [
  "face-geometry.js",
  "vendor/mediapipe/face_landmarker.task",
]) {
  assert.equal(
    fs.existsSync(path.join(root, retiredAsset)),
    false,
    `${retiredAsset} should be retired from the extension source`,
  );
}

console.log("BeeSpy manifest tests passed");
