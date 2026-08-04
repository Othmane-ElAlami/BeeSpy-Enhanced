const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const aiModel = fs.readFileSync(path.join(root, "ai-model.js"), "utf8");
const content = fs.readFileSync(path.join(root, "content.js"), "utf8");
const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");

assert.match(aiModel, /MIN_VISUAL_BALANCED_ACCURACY = 0\.65/);
assert.match(
  aiModel,
  /item\.decisionSource === "auto-swipe" \|\| item\.aiDecision/,
);
assert.match(aiModel, /item\.trainingLabel === "like"/);

assert.match(content, /function _visualSupportsAutoSwipe/);
assert.match(content, /const threshold = autoSwipeSettings\.confidence \/ 100/);
assert.match(content, /if \(!model\.visual\?\.usable\)/);
assert.match(content, /model\.visual\?\.usable &&[\s\S]*!_visualSupportsAutoSwipe/);
assert.match(content, /model\.visual\?\.usable && !currentHasPictures/);
assert.match(content, /predictionMode: model\.visual\?\.usable \? "face-assisted" : "profile-only"/);
assert.match(content, /Weak face signals are ignored · uncertainty pauses/);
assert.doesNotMatch(content, /Paused: face validation/);

assert.match(readme, /Below that gate, face scores are ignored/);
assert.match(readme, /profile model must independently cross the configured confidence threshold/);
assert.match(readme, /Automatic swipes are excluded from future training/);
assert.match(readme, /does not recognize identity, compare biometric identities/);

console.log("BeeSpy visual auto-swipe safety tests passed");
