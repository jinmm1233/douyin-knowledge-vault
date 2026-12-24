// Keep the task timer separate from actual worker activity.
function createTaskProgress(panel, log) {
  const label = panel.querySelector("strong");
  const bar = panel.querySelector("progress");
  const detail = panel.querySelector("small");
  let task;
  let timer;

  function render() {
    const elapsed = Math.floor((Date.now() - task.start) / 1000);
    const silent = Math.floor((Date.now() - task.last) / 1000);
    label.textContent = task.stage;
    detail.textContent = "已结束 " + task.done + " 条" + (task.finished ? "" : "（上限 " + task.limit + "）") + " · 失败 " + task.failed +
      " 条 · 用时 " + Math.floor(elapsed / 60) + " 分 " + elapsed % 60 + " 秒" +
      (task.finished ? "" : " · " + silent + " 秒前有输出");
    const value = task.percent ?? (task.limit && task.done ? task.done * 100 / task.limit : null);
    if (value == null) bar.removeAttribute("value");
    else bar.value = Math.min(100, value);
    bar.hidden = task.finished && !task.done;
    bar.setAttribute("aria-label", task.percent == null ? "本轮条数进度（按上限）" : "当前音视频转录进度");
    if (!task.finished && silent >= task.warnAt) {
      log("[等待] " + task.stage + "，已有 " + silent + " 秒没有新输出，仍在等待任务返回。\n");
      task.warnAt = silent + 60;
    }
  }

  function line(text) {
    let event;
    if (text.startsWith('{"event"')) {
      try { event = JSON.parse(text); } catch {}
    }
    const asr = text.match(/^\[asr\] (\d+)% (\d+)\/(\d+)s/);
    if (asr) {
      task.percent = Number(asr[1]);
      task.stage = "语音转录 " + asr[1] + "% · " + asr[2] + " / " + asr[3] + " 秒";
      return;
    }
    if (event?.event === "start") {
      task.stage = "正在处理第 " + (task.done + 1) + " 条 · " + (event.title || "收藏作品");
      log("[处理] 第 " + (task.done + 1) + " 条开始，等待下载、转录和提炼结果。\n");
    } else if (event?.event === "done") {
      task.done++;
      if (event.statuses?.includes("failed")) task.failed++;
      task.stage = "第 " + task.done + " 条已结束 · 等待后续结果";
      log("[处理] 第 " + task.done + " 条" + (event.statuses?.includes("failed") ? "失败" : "结束") +
        "，耗时 " + event.durationSec + " 秒。\n");
    } else if (/^\[(?:[123]\/3|阶段|collect|AI)\]/.test(text)) {
      task.stage = text.replace(/^\[阶段\] /, "");
      const limit = text.match(/最多\s*(\d+)\s*条|导入本轮\s*(\d+)\s*条/);
      if (limit) task.limit = Number(limit[1] || limit[2]);
    } else return;
    task.percent = null;
  }

  function receive(chunk) {
    if (!task || task.finished) return;
    task.last = Date.now();
    task.warnAt = 30;
    const lines = (task.partial + chunk).split(/\r?\n/);
    task.partial = lines.pop().slice(-8192);
    lines.forEach(line);
    render();
  }

  async function track(limit, run) {
    if (task && !task.finished) return { ok: false, error: "已有收藏任务正在运行" };
    task = { start: Date.now(), last: Date.now(), warnAt: 30, limit, done: 0, failed: 0,
      stage: "正在启动收藏任务", partial: "", percent: null };
    panel.hidden = false;
    panel.dataset.failed = "false";
    render();
    timer = setInterval(render, 1000);
    let result;
    try {
      result = await run();
      if (task.partial) line(task.partial);
      if (task.failed && result && !result.cancelled && !result.stopped && !result.error) {
        return { ...result, ok: false, error: "有 " + task.failed + " 条处理失败，请查看日志" };
      }
      return result;
    } finally {
      clearInterval(timer);
      task.finished = true;
      task.percent = null;
      const stopped = result?.cancelled || result?.stopped;
      const failed = !result || result.ok === false || result.error || task.failed;
      task.stage = stopped ? "任务已停止" : failed ? "处理失败，请查看下方日志" :
        result.message || (task.done ? "本轮处理完成" : "本轮没有处理作品");
      if (!failed && !stopped && task.done) task.limit = task.done;
      panel.dataset.failed = String(Boolean(failed && !stopped));
      render();
    }
  }
  return { track, receive };
}
