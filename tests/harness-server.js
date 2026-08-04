const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const port = Number(process.env.BEESPY_TEST_PORT || 8765);
const files = new Map([
  ["/", ["tests/auto-swipe-harness.html", "text/html; charset=utf-8"]],
  ["/auto-swipe-harness.html", ["tests/auto-swipe-harness.html", "text/html; charset=utf-8"]],
  ["/visual-pipeline-harness.html", ["tests/visual-pipeline-harness.html", "text/html; charset=utf-8"]],
  ["/face-detector-harness.html", ["tests/face-detector-harness.html", "text/html; charset=utf-8"]],
  ["/ai-model.js", ["ai-model.js", "text/javascript; charset=utf-8"]],
  ["/face-detector.js", ["face-detector.js", "text/javascript; charset=utf-8"]],
  ["/visual-model.js", ["visual-model.js", "text/javascript; charset=utf-8"]],
  ["/content.js", ["content.js", "text/javascript; charset=utf-8"]],
  ["/history-storage.js", ["history-storage.js", "text/javascript; charset=utf-8"]],
  ["/styles.css", ["styles.css", "text/css; charset=utf-8"]],
  ["/vendor/mediapipe/vision_bundle.mjs", ["vendor/mediapipe/vision_bundle.mjs", "text/javascript; charset=utf-8"]],
  ["/vendor/mediapipe/blaze_face_short_range.tflite", ["vendor/mediapipe/blaze_face_short_range.tflite", "application/octet-stream"]],
  ["/vendor/mediapipe/wasm/vision_wasm_internal.js", ["vendor/mediapipe/wasm/vision_wasm_internal.js", "text/javascript; charset=utf-8"]],
  ["/vendor/mediapipe/wasm/vision_wasm_internal.wasm", ["vendor/mediapipe/wasm/vision_wasm_internal.wasm", "application/wasm"]],
  ["/vendor/mediapipe/wasm/vision_wasm_module_internal.js", ["vendor/mediapipe/wasm/vision_wasm_module_internal.js", "text/javascript; charset=utf-8"]],
  ["/vendor/mediapipe/wasm/vision_wasm_module_internal.wasm", ["vendor/mediapipe/wasm/vision_wasm_module_internal.wasm", "application/wasm"]],
  ["/vendor/mediapipe/wasm/vision_wasm_nosimd_internal.js", ["vendor/mediapipe/wasm/vision_wasm_nosimd_internal.js", "text/javascript; charset=utf-8"]],
  ["/vendor/mediapipe/wasm/vision_wasm_nosimd_internal.wasm", ["vendor/mediapipe/wasm/vision_wasm_nosimd_internal.wasm", "application/wasm"]],
]);

const server = http.createServer((request, response) => {
  if (request.url === "/mwebapi.phtml") {
    request.resume();
    request.on("end", () => {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end('{"body":[]}');
    });
    return;
  }

  const entry = files.get(new URL(request.url, "http://localhost").pathname);
  if (!entry) {
    response.writeHead(404);
    response.end("Not found");
    return;
  }
  const [relativePath, contentType] = entry;
  response.writeHead(200, { "Content-Type": contentType });
  fs.createReadStream(path.join(root, relativePath)).pipe(response);
});

server.listen(port, "127.0.0.1", () => {
  console.log(`BeeSpy harness listening on http://127.0.0.1:${port}`);
});
