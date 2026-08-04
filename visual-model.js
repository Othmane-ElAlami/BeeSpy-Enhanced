/**
 * BeeSpy local face-crop descriptor.
 *
 * Converts already-decoded RGBA pixels into a small, non-reversible vector.
 * Only pixels inside a separately detected face crop reach this module.
 * No face templates, image bytes, names, or URLs enter the preference model.
 *
 * v3 replaces the old coarse colour descriptor with illumination-normalized
 * face structure: pooled luminance, chroma, HOG edges, and local texture.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.BeeSpyVisual = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const VERSION = "beespy-face-visual-v3";
  const LUMA_GRID_SIZE = 8;
  const CHROMA_GRID_SIZE = 4;
  const HOG_GRID_SIZE = 4;
  const HOG_BINS = 8;
  const LBP_BINS = 16;
  const VECTOR_LENGTH =
    LUMA_GRID_SIZE * LUMA_GRID_SIZE +
    CHROMA_GRID_SIZE * CHROMA_GRID_SIZE * 2 +
    HOG_GRID_SIZE * HOG_GRID_SIZE * HOG_BINS +
    LBP_BINS;

  function clampByte(value) {
    return Math.max(0, Math.min(255, Math.round(Number(value) || 0)));
  }

  function normalizeHistogram(values) {
    const total = values.reduce((sum, value) => sum + value, 0);
    if (!total) return values.map(() => 0);
    return values.map((value) => clampByte((value / total) * 255));
  }

  function descriptorFromRgba(data, width, height) {
    const pixels = data && typeof data.length === "number" ? data : [];
    const w = Math.max(1, Math.floor(Number(width) || 0));
    const h = Math.max(1, Math.floor(Number(height) || 0));
    if (pixels.length < w * h * 4) {
      throw new Error("RGBA buffer is smaller than the declared image");
    }

    const luminance = new Float32Array(w * h);
    const blueDifference = new Float32Array(w * h);
    const redDifference = new Float32Array(w * h);
    let luminanceSum = 0;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const pixelIndex = y * w + x;
        const offset = pixelIndex * 4;
        const alpha = pixels[offset + 3] / 255;
        const r = pixels[offset] * alpha + 255 * (1 - alpha);
        const g = pixels[offset + 1] * alpha + 255 * (1 - alpha);
        const b = pixels[offset + 2] * alpha + 255 * (1 - alpha);
        const light = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        luminance[pixelIndex] = light;
        luminanceSum += light;
        // YCbCr chroma retains broad colour preference without feeding raw RGB
        // or background pixels to the classifier.
        blueDifference[pixelIndex] = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
        redDifference[pixelIndex] = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
      }
    }

    const mean = luminanceSum / (w * h);
    let squaredDifference = 0;
    for (const value of luminance) squaredDifference += (value - mean) ** 2;
    // The floor prevents low-contrast crops from amplifying sensor noise.
    const deviation = Math.max(0.08, Math.sqrt(squaredDifference / (w * h)));
    const normalizedLuminance = new Float32Array(w * h);
    for (let index = 0; index < luminance.length; index++)
      normalizedLuminance[index] = (luminance[index] - mean) / deviation;

    const luminanceCells = Array.from(
      { length: LUMA_GRID_SIZE * LUMA_GRID_SIZE },
      () => [0, 0],
    );
    const chromaCells = Array.from(
      { length: CHROMA_GRID_SIZE * CHROMA_GRID_SIZE },
      () => [0, 0, 0],
    );

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const pixelIndex = y * w + x;
        const lumaCellX = Math.min(
          LUMA_GRID_SIZE - 1,
          Math.floor((x / w) * LUMA_GRID_SIZE),
        );
        const lumaCellY = Math.min(
          LUMA_GRID_SIZE - 1,
          Math.floor((y / h) * LUMA_GRID_SIZE),
        );
        const lumaCell = luminanceCells[lumaCellY * LUMA_GRID_SIZE + lumaCellX];
        lumaCell[0] += normalizedLuminance[pixelIndex];
        lumaCell[1]++;

        const chromaCellX = Math.min(
          CHROMA_GRID_SIZE - 1,
          Math.floor((x / w) * CHROMA_GRID_SIZE),
        );
        const chromaCellY = Math.min(
          CHROMA_GRID_SIZE - 1,
          Math.floor((y / h) * CHROMA_GRID_SIZE),
        );
        const chromaCell = chromaCells[
          chromaCellY * CHROMA_GRID_SIZE + chromaCellX
        ];
        chromaCell[0] += blueDifference[pixelIndex];
        chromaCell[1] += redDifference[pixelIndex];
        chromaCell[2]++;
      }
    }

    const pooledLuminance = luminanceCells.map((cell) => {
      const normalizedMean = cell[0] / Math.max(1, cell[1]);
      return clampByte(128 + normalizedMean * 42);
    });
    const pooledChroma = chromaCells.flatMap((cell) => [
      clampByte(cell[0] / Math.max(1, cell[2])),
      clampByte(cell[1] / Math.max(1, cell[2])),
    ]);

    // A compact histogram of oriented gradients preserves where facial edges
    // occur while discarding the original pixels.
    const hogCells = Array.from(
      { length: HOG_GRID_SIZE * HOG_GRID_SIZE },
      () => Array(HOG_BINS).fill(0),
    );
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const dx =
          normalizedLuminance[y * w + x + 1] -
          normalizedLuminance[y * w + x - 1];
        const dy =
          normalizedLuminance[(y + 1) * w + x] -
          normalizedLuminance[(y - 1) * w + x];
        const magnitude = Math.hypot(dx, dy);
        if (magnitude < 0.03) continue;
        // Unsigned orientation makes the descriptor less sensitive to light
        // direction changing an edge from bright-to-dark to dark-to-bright.
        let angle = Math.atan2(dy, dx);
        if (angle < 0) angle += Math.PI;
        if (angle >= Math.PI) angle -= Math.PI;
        const bin = Math.min(HOG_BINS - 1, Math.floor((angle / Math.PI) * HOG_BINS));
        const cellX = Math.min(HOG_GRID_SIZE - 1, Math.floor((x / w) * HOG_GRID_SIZE));
        const cellY = Math.min(HOG_GRID_SIZE - 1, Math.floor((y / h) * HOG_GRID_SIZE));
        hogCells[cellY * HOG_GRID_SIZE + cellX][bin] += magnitude;
      }
    }
    const hog = hogCells.flatMap(normalizeHistogram);

    // Local Binary Patterns summarize fine texture independently of absolute
    // brightness. Sixteen pooled bins are sufficient for the small classifier.
    const lbpHistogram = Array(LBP_BINS).fill(0);
    const neighbors = [
      [-1, -1], [0, -1], [1, -1], [1, 0],
      [1, 1], [0, 1], [-1, 1], [-1, 0],
    ];
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const center = normalizedLuminance[y * w + x];
        let pattern = 0;
        neighbors.forEach(([offsetX, offsetY], bit) => {
          if (normalizedLuminance[(y + offsetY) * w + x + offsetX] >= center)
            pattern |= 1 << bit;
        });
        lbpHistogram[pattern >>> 4]++;
      }
    }

    const vector = [
      ...pooledLuminance,
      ...pooledChroma,
      ...hog,
      ...normalizeHistogram(lbpHistogram),
    ];
    if (vector.length !== VECTOR_LENGTH) throw new Error("Unexpected visual descriptor length");
    return vector;
  }

  function averageDescriptors(descriptors) {
    const valid = (Array.isArray(descriptors) ? descriptors : []).filter(
      (vector) =>
        Array.isArray(vector) &&
        vector.length === VECTOR_LENGTH &&
        vector.every((value) => Number.isFinite(Number(value))),
    );
    if (!valid.length) return null;
    return Array.from({ length: VECTOR_LENGTH }, (_, index) =>
      clampByte(valid.reduce((sum, vector) => sum + Number(vector[index]), 0) / valid.length),
    );
  }

  function validDescriptor(value) {
    return Boolean(
      value &&
        value.version === VERSION &&
        Array.isArray(value.vector) &&
        value.vector.length === VECTOR_LENGTH &&
        value.vector.every((entry) => Number.isInteger(entry) && entry >= 0 && entry <= 255),
    );
  }

  return {
    VERSION,
    VECTOR_LENGTH,
    descriptorFromRgba,
    averageDescriptors,
    validDescriptor,
  };
});
