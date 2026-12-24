const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");

function setup() {
  let time = 0, tick;
  const messages = [];
  const elements = { strong: {}, small: {}, progress: {
    removeAttribute(k) { delete this[k]; }, setAttribute(k, v) { this[k] = v; },
  } };
  const panel = { dataset: {}, querySelector: key => elements[key] };
  const source = fs.readFileSync(require.resolve("../renderer/task-progress.js"), "utf8");
  const create = vm.runInNewContext(source + "\ncreateTaskProgress", {
    Date: { now: () => time }, setInterval(fn) { tick = fn; }, clearInterval() { tick = null; },
  });
  return { ...create(panel, s => messages.push(s)), elements, messages,
    advance(ms) { time += ms; tick?.(); }, active: () => Boolean(tick) };
}

test("split worker events, ASR progress and silent periods", async () => {
  const ui = setup();
  await ui.track(1, async () => {
    ui.receive('{"eve');
    ui.receive('nt":"start","title":"demo"}\n[asr] 45% 90/200s\n');
    assert.equal(ui.elements.progress.value, 45);
    ui.receive("[阶段] 等待 AI 提炼结果\n");
    assert.equal(ui.elements.progress.value, undefined);
    ui.advance(30000);
    assert.match(ui.messages.at(-1), /30 秒没有新输出/);
    ui.receive('{"event":"done","statuses":["written"],"durationSec":42}\n');
    return { ok: true };
  });
  assert.equal(ui.elements.progress.value, 100);
  assert.equal(ui.active(), false);
});

test("exit code zero with a failed item is not a successful run", async () => {
  const ui = setup();
  const result = await ui.track(20, async () => {
    ui.receive('{"event":"done","statuses":["failed"],"durationSec":397}\n');
    return { ok: true };
  });
  assert.equal(result.ok, false);
  assert.match(ui.elements.strong.textContent, /失败/);
});

test("exceptions, cancellation and empty queues clear the timer", async () => {
  const ui = setup();
  await assert.rejects(ui.track(1, async () => { throw Error("offline"); }));
  assert.equal(ui.active(), false);
  await ui.track(1, async () => ({ stopped: true }));
  assert.match(ui.elements.strong.textContent, /停止/);
  await ui.track(1, async () => ({ ok: true }));
  assert.equal(ui.elements.progress.hidden, true);
  assert.equal(ui.active(), false);
});
