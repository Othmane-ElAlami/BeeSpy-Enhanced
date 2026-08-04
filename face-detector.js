/**
 * BeeSpy local face cropper.
 *
 * Uses the bundled MediaPipe BlazeFace detector to locate faces on-device.
 * It returns only a crop rectangle and confidence metadata: no identity,
 * biometric template, age, gender, religion, or other face label is produced.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.BeeSpyFaceDetector = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  "use strict";

  const VERSION = "beespy-face-crop-v1";
  const MIN_CONFIDENCE = 0.7;
  const MIN_FACE_PIXELS = 32;
  const MIN_FACE_AREA_RATIO = 0.005;
  const FACE_MARGIN_RATIO = 0.12;
  let detectorPromise = null;

  function isBenignRuntimeDiagnostic(value) {
    const message = String(value || "").replace(/\0/g, "").trim();
    return (
      message.includes("Created TensorFlow Lite XNNPACK delegate for CPU") ||
      (message.includes("gl_context.cc:") &&
        message.includes("OpenGL error checking is disabled")) ||
      (message.includes("inference_feedback_manager.cc:") &&
        message.includes("Disabling support for feedback tensors"))
    );
  }

  function runtimePrintError(...parts) {
    const message = parts.map((part) => String(part || "")).join(" ");
    if (isBenignRuntimeDiagnostic(message)) return;
    root.console?.error?.(...parts);
  }

  function assetUrl(path) {
    const normalized = String(path || "").replace(/^\/+/, "");
    if (root.chrome?.runtime?.getURL) return root.chrome.runtime.getURL(normalized);
    if (root.__BEESPY_TEST__ === true && root.location?.origin) {
      return new URL(`/${normalized}`, root.location.origin).href;
    }
    throw new Error("BeeSpy face detector assets are unavailable");
  }

  function detectionScore(detection) {
    return Math.max(
      0,
      ...(Array.isArray(detection?.categories)
        ? detection.categories.map((category) => Number(category?.score) || 0)
        : []),
    );
  }

  function clamp(value, minimum, maximum) {
    return Math.max(minimum, Math.min(maximum, value));
  }

  /**
   * Choose the largest reliable face and turn its bounding box into a square,
   * lightly padded crop. Returns null rather than falling back to the photo.
   */
  function selectFaceCrop(detections, imageWidth, imageHeight, options = {}) {
    const width = Math.floor(Number(imageWidth) || 0);
    const height = Math.floor(Number(imageHeight) || 0);
    if (width < 1 || height < 1) return null;
    const minimumConfidence = clamp(
      Number(options.minimumConfidence ?? MIN_CONFIDENCE),
      0,
      1,
    );
    const minimumPixels = Math.max(
      1,
      Number(options.minimumFacePixels ?? MIN_FACE_PIXELS),
    );
    const minimumAreaRatio = Math.max(
      0,
      Number(options.minimumFaceAreaRatio ?? MIN_FACE_AREA_RATIO),
    );
    const candidates = (Array.isArray(detections) ? detections : [])
      .map((detection) => {
        const box = detection?.boundingBox;
        const boxWidth = Number(box?.width) || 0;
        const boxHeight = Number(box?.height) || 0;
        const score = detectionScore(detection);
        const area = boxWidth * boxHeight;
        return {
          box,
          boxWidth,
          boxHeight,
          score,
          area,
        };
      })
      .filter(
        (candidate) =>
          candidate.box &&
          candidate.score >= minimumConfidence &&
          candidate.boxWidth >= minimumPixels &&
          candidate.boxHeight >= minimumPixels &&
          candidate.area / (width * height) >= minimumAreaRatio,
      )
      .sort((left, right) => right.area - left.area || right.score - left.score);
    if (!candidates.length) return null;

    const chosen = candidates[0];
    const centerX = (Number(chosen.box.originX) || 0) + chosen.boxWidth / 2;
    const centerY = (Number(chosen.box.originY) || 0) + chosen.boxHeight / 2;
    const requestedSide = Math.max(chosen.boxWidth, chosen.boxHeight) *
      (1 + FACE_MARGIN_RATIO * 2);
    const side = Math.min(width, height, requestedSide);
    const sourceX = clamp(centerX - side / 2, 0, width - side);
    const sourceY = clamp(centerY - side / 2, 0, height - side);
    return {
      sourceX,
      sourceY,
      sourceWidth: side,
      sourceHeight: side,
      confidence: chosen.score,
      faceCount: candidates.length,
    };
  }

  async function createDetector() {
    const visionModule = await import(assetUrl("vendor/mediapipe/vision_bundle.mjs"));
    const modelResponse = await fetch(
      assetUrl("vendor/mediapipe/blaze_face_short_range.tflite"),
    );
    if (!modelResponse.ok) {
      throw new Error(`Local face model could not be loaded (${modelResponse.status})`);
    }
    const modelAssetBuffer = new Uint8Array(await modelResponse.arrayBuffer());
    const visionFiles = await visionModule.FilesetResolver.forVisionTasks(
      assetUrl("vendor/mediapipe/wasm"),
    );
    // MediaPipe normally adds the WASM loader as a <script>. In a browser
    // extension content script that tag runs in the host page's main world,
    // so its ModuleFactory is invisible from BeeSpy's isolated world. Import
    // the bundled loader here instead, then tell MediaPipe it is already loaded.
    const loaderModule = await import(
      `${visionFiles.wasmLoaderPath}?beespy=${encodeURIComponent(VERSION)}`
    );
    root.ModuleFactory = loaderModule.default;
    if (typeof root.ModuleFactory !== "function") {
      throw new Error("Local face runtime did not initialize");
    }
    const isolatedWorldFiles = {
      ...visionFiles,
      wasmLoaderPath: undefined,
    };
    root.Module = {
      ...(root.Module && typeof root.Module === "object" ? root.Module : {}),
      printErr: runtimePrintError,
    };
    return visionModule.FaceDetector.createFromOptions(isolatedWorldFiles, {
      baseOptions: {
        modelAssetBuffer,
        delegate: "CPU",
      },
      runningMode: "IMAGE",
      minDetectionConfidence: MIN_CONFIDENCE,
      minSuppressionThreshold: 0.3,
    });
  }

  async function detector() {
    if (!detectorPromise) {
      detectorPromise = createDetector().catch((error) => {
        detectorPromise = null;
        throw error;
      });
    }
    return detectorPromise;
  }

  async function detect(source) {
    const width = Number(source?.width || source?.naturalWidth || source?.videoWidth || 0);
    const height = Number(source?.height || source?.naturalHeight || source?.videoHeight || 0);
    if (!width || !height) throw new Error("Picture has no dimensions");
    const instance = await detector();
    const result = instance.detect(source);
    return selectFaceCrop(result?.detections, width, height);
  }

  return {
    VERSION,
    MIN_CONFIDENCE,
    detect,
    selectFaceCrop,
  };
});
