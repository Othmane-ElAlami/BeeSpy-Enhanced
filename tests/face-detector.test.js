const assert = require("node:assert/strict");
const {
  VERSION,
  MIN_CONFIDENCE,
  selectFaceCrop,
} = require("../face-detector.js");

function detection(originX, originY, width, height, score) {
  return {
    boundingBox: { originX, originY, width, height },
    categories: [{ score }],
  };
}

assert.equal(VERSION, "beespy-face-crop-v1");
assert.equal(MIN_CONFIDENCE, 0.7);

{
  const crop = selectFaceCrop(
    [
      detection(30, 40, 80, 90, 0.99),
      detection(240, 80, 150, 170, 0.82),
    ],
    500,
    400,
  );
  assert.ok(crop);
  assert.equal(crop.faceCount, 2);
  assert.equal(crop.confidence, 0.82, "largest reliable face should win");
  assert.equal(crop.sourceWidth, crop.sourceHeight);
  assert.ok(crop.sourceX > 200);
}

assert.equal(
  selectFaceCrop([detection(20, 20, 100, 100, 0.69)], 300, 300),
  null,
  "low-confidence detections must not fall back to the whole picture",
);
assert.equal(
  selectFaceCrop([detection(20, 20, 12, 12, 0.99)], 300, 300),
  null,
  "tiny detections should be rejected",
);
assert.equal(selectFaceCrop([], 300, 300), null);

{
  const crop = selectFaceCrop([detection(-10, -8, 120, 130, 0.91)], 200, 180);
  assert.ok(crop);
  assert.equal(crop.sourceX, 0);
  assert.equal(crop.sourceY, 0);
  assert.ok(crop.sourceWidth <= 180);
}

console.log("BeeSpy face crop selection tests passed");
