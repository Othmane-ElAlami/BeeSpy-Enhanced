const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const calls = [];
let listener = null;
const chrome = {
  runtime: {
    lastError: null,
    onMessage: {
      addListener(value) {
        listener = value;
      },
    },
  },
  debugger: {
    attach(target, version, done) {
      calls.push(["attach", target, version]);
      done();
    },
    sendCommand(target, method, params, done) {
      calls.push(["command", target, method, params]);
      done({});
    },
    detach(target, done) {
      calls.push(["detach", target]);
      done();
    },
  },
};

vm.runInNewContext(
  fs.readFileSync(path.resolve(__dirname, "..", "export-worker.js"), "utf8"),
  {
    chrome,
    URL,
    Promise,
    Map,
    Uint8Array,
    ArrayBuffer,
    console,
    fetch: async () => {
      throw new Error("not used");
    },
    btoa: value => Buffer.from(value, "binary").toString("base64"),
    atob: value => Buffer.from(value, "base64").toString("binary"),
  },
);

assert.equal(typeof listener, "function");

function request(message, sender) {
  return new Promise(resolve => {
    const keepOpen = listener(message, sender, resolve);
    assert.equal(keepOpen, true);
  });
}

(async () => {
  const result = await request(
    {
      type: "__beespy_trusted_click_request__",
      requestId: "test-1",
      x: 760,
      y: 900,
    },
    { tab: { id: 42, url: "https://eu1.bumble.com/app" } },
  );
  assert.equal(result.ok, true);
  assert.deepEqual(
    calls.map(call => call[0] === "command" ? `${call[0]}:${call[2]}` : call[0]),
    [
      "attach",
      "command:Page.bringToFront",
      "command:Input.dispatchMouseEvent",
      "command:Input.dispatchMouseEvent",
      "command:Input.dispatchMouseEvent",
      "detach",
    ],
  );
  assert.equal(calls[2][3].type, "mouseMoved");
  assert.equal(calls[3][3].type, "mousePressed");
  assert.equal(calls[4][3].type, "mouseReleased");

  const beforeRejected = calls.length;
  const rejected = await request(
    {
      type: "__beespy_trusted_click_request__",
      requestId: "test-2",
      x: 10,
      y: 10,
    },
    { tab: { id: 43, url: "https://example.com/" } },
  );
  assert.equal(rejected.ok, false);
  assert.equal(calls.length, beforeRejected);

  console.log("BeeSpy trusted input tests passed");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
