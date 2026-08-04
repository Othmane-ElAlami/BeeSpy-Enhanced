const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const content = fs.readFileSync(path.join(root, "content.js"), "utf8");
const styles = fs.readFileSync(path.join(root, "styles.css"), "utf8");

assert.match(content, /const AUTO_SWIPE_LOG_LIMIT = 100/);
assert.match(content, /id="bi-ai-log-tools"/);
assert.match(content, /id="bi-ai-log-list" role="log"/);
assert.match(content, /Right\/left is recorded only after Bumble confirms the vote/);

const confirmedBranch = content.match(
  /if \(pendingAutoSwipe\.phase === "clicked"\) \{([\s\S]*?)\} else \{/,
);
assert.ok(confirmedBranch, "confirmed auto-swipe branch should exist");
assert.match(confirmedBranch[1], /_appendAutoSwipeLog/);
assert.match(content, /aiDecision: confirmedAutoSwipeLog/);
assert.match(content, /const aiDecision = vote\.aiDecision/);
assert.match(content, /decisionSource:[\s\S]*?"auto-swipe"/);
assert.match(content, /autoSwipeState\.logs = _autoSwipeLogsFromHistory\(history\)/);
assert.match(content, /data-bi-ai-correction=/);
assert.match(content, /Teach AI: should/);
assert.match(content, /function _correctAutoSwipe/);
assert.match(content, /item\.trainingLabel = normalizedLabel/);
assert.match(content, /item\.decisionSource = "corrected"/);

assert.match(content, /Face pattern resembles \$\{learnedSide\}/);
assert.match(content, /Profile wording[\s\S]*appeared more often in \$\{learnedSide\}/);
assert.match(content, /matched \$\{learnedSide\}/);
assert.match(content, /Bumble confirmed the opposite direction from the AI request/);

assert.match(styles, /\.bi-ai-log-tools/);
assert.match(styles, /\.bi-ai-log-entry--like/);
assert.match(styles, /\.bi-ai-log-entry--pass/);
assert.match(styles, /\.bi-ai-log-feedback/);

console.log("BeeSpy confirmed auto-swipe log tests passed");
