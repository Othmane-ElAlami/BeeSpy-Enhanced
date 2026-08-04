const assert = require("node:assert/strict");
const {
  VERSION,
  VECTOR_LENGTH,
  descriptorFromRgba,
  averageDescriptors,
  validDescriptor,
} = require("../visual-model.js");

function solidRgba(red, green, blue, width = 16, height = 16) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let offset = 0; offset < pixels.length; offset += 4) {
    pixels[offset] = red;
    pixels[offset + 1] = green;
    pixels[offset + 2] = blue;
    pixels[offset + 3] = 255;
  }
  return { pixels, width, height };
}

const warm = solidRgba(230, 90, 40);
const cool = solidRgba(25, 80, 220);
const warmVector = descriptorFromRgba(warm.pixels, warm.width, warm.height);
const coolVector = descriptorFromRgba(cool.pixels, cool.width, cool.height);

assert.equal(VERSION, "beespy-face-visual-v3");
assert.equal(VECTOR_LENGTH, 240);
assert.equal(warmVector.length, VECTOR_LENGTH);
assert.equal(coolVector.length, VECTOR_LENGTH);
assert.notDeepEqual(warmVector, coolVector);
assert.ok(warmVector.every((value) => Number.isInteger(value) && value >= 0 && value <= 255));

const average = averageDescriptors([warmVector, coolVector]);
assert.equal(average.length, VECTOR_LENGTH);
assert.equal(
  validDescriptor({ version: VERSION, vector: average, photoCount: 2 }),
  true,
);
assert.equal(validDescriptor({ version: "wrong", vector: average }), false);
assert.throws(() => descriptorFromRgba(new Uint8ClampedArray(3), 1, 1));

function structuredRgba({ brightness = 0, contrast = 1, eyeShift = 0 } = {}) {
  const width = 32;
  const height = 32;
  const pixels = new Uint8ClampedArray(width * height * 4);
  function adjusted(value) {
    return Math.max(0, Math.min(255, (value - 128) * contrast + 128 + brightness));
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = (x - 15.5) / 14;
      const dy = (y - 16) / 15;
      let value = 185 - (dx * dx + dy * dy) * 55;
      const leftEye = Math.hypot(x - (10 + eyeShift), y - 12) < 2.2;
      const rightEye = Math.hypot(x - (21 + eyeShift), y - 12) < 2.2;
      const mouth = y >= 22 && y <= 24 && Math.abs(x - 16) <= 6;
      if (leftEye || rightEye) value = 45;
      if (mouth) value = 75;
      const offset = (y * width + x) * 4;
      const gray = adjusted(value);
      pixels[offset] = gray;
      pixels[offset + 1] = gray * 0.94;
      pixels[offset + 2] = gray * 0.88;
      pixels[offset + 3] = 255;
    }
  }
  return { pixels, width, height };
}

function meanDistance(left, right) {
  return left.reduce((sum, value, index) => sum + Math.abs(value - right[index]), 0) /
    left.length;
}

const neutralFace = structuredRgba();
const relitFace = structuredRgba({ brightness: 32, contrast: 0.78 });
const changedFace = structuredRgba({ eyeShift: 4 });
const neutralDescriptor = descriptorFromRgba(
  neutralFace.pixels,
  neutralFace.width,
  neutralFace.height,
);
const relitDescriptor = descriptorFromRgba(relitFace.pixels, relitFace.width, relitFace.height);
const changedDescriptor = descriptorFromRgba(
  changedFace.pixels,
  changedFace.width,
  changedFace.height,
);
assert.ok(
  meanDistance(neutralDescriptor, relitDescriptor) <
    meanDistance(neutralDescriptor, changedDescriptor),
  "lighting changes should alter the descriptor less than facial structure changes",
);

console.log("BeeSpy visual descriptor tests passed");
