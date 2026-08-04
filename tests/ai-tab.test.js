const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const content = fs.readFileSync(path.join(root, "content.js"), "utf8");
const styles = fs.readFileSync(path.join(root, "styles.css"), "utf8");
const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");

assert.match(
  content,
  /const PANEL_TABS = \["queue", "ai", "rules", "history", "fields"\]/,
);
assert.match(content, /id="bi-tab-ai"[^>]+data-bi-tab="ai"/);
assert.doesNotMatch(content, /bi-history-count|bi-fields-count/);
assert.match(content, /function _aiBadgeLabel/);
assert.match(content, /return "AI Review"/);
assert.match(content, /function _aiCardInsight/);
assert.match(content, /profile-only · .*face signal ignored/);
assert.match(content, /new Set\(\["Age", "Verified", "They voted"\]\)/);
assert.match(content, /const toOpen = openUid[\s\S]*?: null;/);
assert.doesNotMatch(content, /total \? `Queue \$\{total\}`/);
assert.match(content, /<section class="bi-ai-panel" id="bi-ai-panel" hidden>/);
assert.match(content, /"#bi-ai-panel": activeTab === "ai"/);
assert.match(content, /tab !== "ai" && autoSwipeState\.enabled/);
assert.match(content, /Stopped: left the AI tab/);

const queueStart = content.indexOf('<section class="bi-tools" id="bi-tools">');
const queueEnd = content.indexOf("</section>", queueStart);
const aiStart = content.indexOf('<section class="bi-ai-panel" id="bi-ai-panel"');
assert.ok(queueStart >= 0 && queueEnd > queueStart && aiStart > queueEnd);
assert.equal(content.slice(queueStart, queueEnd).includes('id="bi-ai-tools"'), false);

assert.match(content, /id="bi-ai-history-metric"/);
assert.match(content, /id="bi-ai-picture-metric"/);
assert.match(content, /id="bi-ai-accuracy-metric"/);
assert.match(content, /mean balanced accuracy across.*fixed 3-fold held-out runs/);
assert.match(content, /validationMin/);
assert.match(content, /validationMax/);
assert.match(content, /Likes and Passes receive equal total weight/);
assert.match(content, /never falls back to the full picture/);
assert.match(content, /It is not the chance of getting a match/);
assert.match(
  content,
  /if \(diagnostics\.historyStorage !== "extension"\) \{[\s\S]*?localStorage\.setItem\(STORAGE_HISTORY/,
);
assert.doesNotMatch(content, /_warn\("history save failed:/);

assert.match(styles, /\.bi-tabs\s*\{[\s\S]*?grid-template-columns: repeat\(5,/);
assert.match(styles, /\.bi-badges\s*\{[\s\S]*?flex-wrap: wrap;[\s\S]*?overflow: visible;/);
assert.match(styles, /\.bi-ai-card-insight\s*\{/);
assert.match(styles, /\.bi-footer-meta:empty \{ display: none; \}/);
assert.match(styles, /\.bi-ai-panel\[hidden\] \{ display: none; \}/);
assert.match(styles, /\.bi-ai-explainer/);

assert.match(readme, /dedicated `AI` tab/);
assert.match(readme, /five fixed 3-fold held-out runs/);
assert.match(readme, /A history such as 69 Likes and 233 Passes does not need to be made even/);
assert.match(readme, /does not claim one overall accuracy number/);

console.log("BeeSpy dedicated AI tab tests passed");
