const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function createBridge() {
  const listeners = {};
  const elements = {};
  function element(id) {
    return elements[id] ||= {
      hidden: false, textContent: "", style: {}, attrs: {},
      addEventListener(type, fn) { this[type] = fn; },
      dispatchEvent(event) { this[event.type]?.(event); },
      setAttribute(key, value) { this.attrs[key] = value; },
      hasAttribute(key) { return Object.hasOwn(this.attrs, key); },
      contains() { return false; }
    };
  }
  const player = { name: "相手", shopname: "店舗", area: "13", starCnt: 6, pink: true, score: 2, point: "12345",
    updateDate: "2026/12/21 11:59:00" };
  const state = {
    generatedAt: "2026/12/21 12:00:00", all: [player], scoringConfig: { phase: {} }, pinkTargets: {},
    phaseAdjust: { yellow: 7, pink: -5 },
    recordCandidates: [], recordOverrideKeys: new Set(), filtered: [player], myRankKey: "R6", searchText: "",
    manualPhase: { yellow: { pending: 0, committed: 0 }, pink: { pending: 0, committed: 0 } },
    matchingScoredAll: [], matchingList: [], currentView: "matching", monitorTimer: 1,
    matchingContext: { mode: "preview", clickedAtMs: Date.now(), evaluationTimeMs: Date.now() }
  };
  let sent = null, sentContext = null, snapshot = null, tick, observe, reloadChanged, reloadState;
  let starts = 0, theme = null, waveAuto = null, waveLog = null, predictionLogic = null, now = Date.now(), logDay = "20261228";
  const mutations = [];
  const graph = {
    waveRevision: 0,
    getWaveSelectionMode: () => "byScore",
    setWaveVisible() {},
    setWaveTheme(value) { theme = value; },
    setWaveAutoUpdate(value) { waveAuto = value; },
    setWavePredictionLogic(value) { predictionLogic = value; },
    setWaveLogState(value) { waveLog = value; },
    setWaveReloadState(value) { reloadState = value; },
    acceptViewerSnapshot(value) { snapshot = value; return true; }
  };
  element("waveFrame").contentWindow = graph;
  element("waveFrame").contentDocument = { body: {} };
  const auto = element("autoUpdateCheckbox");
  const reloadClasses = new Set();
  element("reloadBtn").classList = { contains: value => reloadClasses.has(value) };
  element("reloadViewerTime").textContent = "12:00";
  element("reloadViewerTime").title = "Viewer読込済み更新時刻: 12:00";
  auto.checked = true;
  auto.dispatchEvent = event => auto[event.type]();
  const app = {
    State: state, STATE: { MATCHING: "matching" },
    isCopiedPlayer: p => p.pink, getAreaDisplayName: area => area === "13" ? "東京都" : area,
    recordPopulation: () => [...state.all, ...state.recordCandidates],
    buildDailyKey: () => logDay,
    parseDateJST: value => value ? new Date(value.replaceAll("/", "-") + "+09:00") : null,
    getCandidateTimingLog: () => ({ phaseAnchorAtMs: 1797818400000, cycleSec: 340, phaseAnchorType: "pink-last-match" }),
    calcYellowCycle: () => 352, calcPinkCycle: () => 340,
    getManualPhaseInfo: () => ({}),
    resetManualPhase(color) {
      state.manualPhase[color] = { committed: 0, pending: 0 };
      return state.manualPhase;
    },
    sendWaveCandidate(p, isSearch, logContext) { sent = p; sentContext = { isSearch, logContext }; return true; },
    evaluateWaveMatchingCandidates(now) {
      starts++;
      return { matchingScoredAll: [player], matchingList: [player],
        matchingContext: { mode: "preview", clickedAtMs: now, evaluationTimeMs: now } };
    }
  };
  const window = { ViewerApp: app, ViewerMatching: { getCandidateSelectionScore: p => p.score,
      getPredictionLogic: () => ({ name: "RAMP", version: "1.0" }) },
    ViewerUtils: { normalize: text => String(text).normalize("NFKC").trim().toLowerCase() },
    innerWidth: 375, addEventListener() {} };
  const document = {
    hidden: false, documentElement: { dataset: {} }, body: { classList: { toggle() {}, contains() { return false; } } },
    getElementById: element,
    addEventListener(type, fn) { listeners[type] = fn; }
  };
  const context = {
    window, document, console, Date: class extends Date { static now() { return now; } }, Map, Set,
    Event: class { constructor(type) { this.type = type; } },
    setInterval(fn) { tick = fn; },
    MutationObserver: class { constructor(fn) { mutations.push(fn); reloadChanged = fn; } observe() {} },
    IntersectionObserver: class { constructor(fn) { observe = fn; } observe() {} },
    ResizeObserver: class { observe() {} disconnect() {} }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "0900_matching_wave.js"), "utf8"), context);
  window.setMatchingWaveDisplay("wave");
  observe([{ isIntersecting: true }]);
  window.matchingWaveStart();
  return { state, player, app, window, listeners, element, tick, snapshot: () => snapshot, sent: () => sent,
    sentContext: () => sentContext,
    starts: () => starts, theme: () => theme, waveAuto: () => waveAuto, advance: ms => { now += ms; },
    reloadChanged: () => reloadChanged(), reloadState: () => reloadState, reloadClasses,
    logChanged: () => mutations[0](), waveLog: () => waveLog,
    predictionLogic: () => predictionLogic, setLogDay: value => { logDay = value; } };
}

test("MW status shows generation and displayed times with formatted counts", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "matching-wave.html"), "utf8");
  const start = html.indexOf("function showStatus() {");
  const end = html.indexOf("function setRunning(", start);
  assert.ok(start >= 0 && end > start);
  const status = { dataset: {}, classList: { add() {} }, replaceChildren(...children) { this.children = children; } };
  const document = { createElement: () => ({
    textContent: "", children: [], append(...children) { this.children.push(...children); }
  }) };
  const generated = Date.parse("2026-12-28T21:01:03+09:00") / 1000;
  const context = vm.createContext({
    state: { generated, records: Array(548), total: 3442 }, current: generated + 430,
    clockFormat: new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }),
    $, document
  });
  function $() { return status; }
  vm.runInContext(html.slice(start, end) + "\nshowStatus();", context);
  assert.deepEqual(status.children.map(child => child.textContent), [
    "対象＝", "21:01:03", "548件", "表示＝", "21:08:13", "経過＝ 7分"
  ]);
  assert.equal(status.dataset.ageState, "green");
  for (const [seconds, color] of [[-1, "unknown"], [0, "green"], [539, "green"],
    [540, "yellow"], [779, "yellow"], [780, "red"]]) {
    context.current = generated + seconds;
    context.showStatus();
    assert.equal(status.dataset.ageState, color);
  }
  context.current = generated + 24 * 3600;
  context.showStatus();
  assert.equal(status.children[4].textContent, "21:01:03");
  assert.equal(status.children.length, 6);
});

test("MW reload mirrors Viewer update time and alert state", () => {
  const bridge = createBridge();
  bridge.reloadChanged();
  assert.equal(bridge.reloadState().time, "12:00");
  assert.equal(bridge.reloadState().alert, false);
  assert.equal(bridge.reloadState().compact, false);
  bridge.element("reloadViewerTime").textContent = "12:15";
  bridge.reloadClasses.add("update-alert");
  bridge.reloadChanged();
  assert.equal(bridge.reloadState().time, "12:15");
  assert.equal(bridge.reloadState().alert, true);
  bridge.reloadClasses.delete("update-alert");
  bridge.window.innerWidth = 320;
  bridge.reloadChanged();
  assert.equal(bridge.reloadState().alert, false);
  assert.equal(bridge.reloadState().compact, true);
});

test("MW log export shares Viewer date and button state without storage usage", async () => {
  const bridge = createBridge();
  const date = bridge.element("logExportDate");
  const button = bridge.element("analysisLogBtn");
  const usage = bridge.element("copyStorageUsage");
  let savedDate = null;
  bridge.app.exportTodayViewerLogsAsJSON = async () => { savedDate = date.value; return true; };
  date.value = "2026-12-27";
  usage.textContent = "localStorage使用量：0.70 MiB";
  bridge.element("waveFrame").load();
  assert.equal(bridge.waveLog().date, "2026-12-27");
  assert.equal(bridge.waveLog().displayDate, "2026/12/27");
  assert.equal(bridge.element("logExportDateDisplay").textContent, "2026/12/27");
  assert.equal(Object.hasOwn(bridge.waveLog(), "usage"), false);

  bridge.window.matchingWaveSetLogDate("2026-12-28");
  assert.equal(date.value, "2026-12-28");
  assert.equal(bridge.waveLog().date, "2026-12-28");
  await bridge.window.matchingWaveExportLog("");
  assert.equal(savedDate, "");

  date.value = "2026-12-26";
  date.dispatchEvent({ type: "change" });
  assert.equal(bridge.waveLog().date, "2026-12-26");
  button.disabled = true;
  usage.textContent = "localStorage使用量：取得失敗";
  bridge.logChanged();
  assert.equal(bridge.waveLog().disabled, true);
  assert.equal(Object.hasOwn(bridge.waveLog(), "usage"), false);
  await assert.rejects(bridge.window.matchingWaveExportLog(""), /利用できません/);
  button.disabled = false;
  bridge.app.exportTodayViewerLogsAsJSON = async () => false;
  await assert.rejects(bridge.window.matchingWaveExportLog(""), /Viewerのログ/);
});

test("MW receives the active prediction logic and RP for candidate and search cards", () => {
  const bridge = createBridge();
  bridge.element("waveFrame").load();
  assert.deepEqual(bridge.predictionLogic(), { name: "RAMP", version: "1.0" });
  bridge.window.matchingWaveStart();
  assert.equal(bridge.snapshot().scores.predicted[0].point, "12345");
  assert.equal(bridge.snapshot().scores.byScore[0].point, "12345");
  bridge.state.searchText = "相手";
  bridge.tick();
  assert.equal(bridge.snapshot().scores.search[0].point, "12345");
  bridge.player.point = null;
  bridge.advance(10000);
  bridge.tick();
  assert.equal(bridge.snapshot().scores.predicted[0].point, null);
});

test("Viewer and MW display the effective default LOG day and follow the 4am boundary", () => {
  const persistence = require("../0300_persistence.js");
  assert.equal(persistence.buildDailyKey(new Date(2026, 11, 29, 3, 59)), "20261228");
  assert.equal(persistence.buildDailyKey(new Date(2026, 11, 29, 4, 0)), "20261229");
  const bridge = createBridge();
  const display = bridge.element("logExportDateDisplay");
  const clear = bridge.element("logExportClear");
  assert.equal(display.textContent, "2026/12/28");
  assert.equal(bridge.waveLog().displayDate, "2026/12/28");
  assert.equal(clear.hidden, true);
  bridge.setLogDay("20261229");
  bridge.tick();
  assert.equal(display.textContent, "2026/12/29");
  assert.equal(bridge.waveLog().displayDate, "2026/12/29");
  bridge.window.matchingWaveSetLogDate("2026-12-27");
  bridge.setLogDay("20261230");
  bridge.tick();
  assert.equal(display.textContent, "2026/12/27");
  assert.equal(clear.hidden, false);
  clear.click();
  assert.equal(display.textContent, "2026/12/30");
  assert.equal(bridge.waveLog().date, "");
  assert.equal(bridge.waveLog().displayDate, "2026/12/30");
});

test("MW shows the selected LOG date and can clear it without saving", async () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "matching-wave.html"), "utf8");
  const start = html.indexOf("  window.waveRevision=0;");
  const end = html.indexOf("  const reloadTime=", start);
  assert.ok(start >= 0 && end > start);
  const elements = {};
  function $(id) {
    return elements[id] ||= {
      value: "", hidden: false, textContent: "",
      addEventListener(type, fn) { this[type] = fn; },
      dispatchEvent(event) { this[event.type]?.({ target: this }); }
    };
  }
  const parent = {
    matchingWaveSetLogDate(date) {
      window.setWaveLogState({ date, displayDate: (date || "2026-12-28").replaceAll("-", "/"), disabled: false, usage: "usage" });
    },
    async matchingWaveExportLog(date) { this.savedDate = date; }
  };
  const window = { parent };
  const context = vm.createContext({
    window, $, viewerLinked: true,
    Event: class { constructor(type) { this.type = type; } }
  });
  vm.runInContext(html.slice(start, end), context);
  window.setWavePredictionLogic({ name: "RAMP", version: "1.0" });
  assert.equal($("prediction-logic").textContent, "RAMP v1.0");
  assert.equal($("prediction-logic").hidden, false);
  window.setWavePredictionLogic(null);
  assert.equal($("prediction-logic").textContent, "予測方式：取得失敗");
  assert.doesNotMatch(html, /wave-storage-usage/);
  window.setWaveLogState({ date: "2026-12-28", displayDate: "2026/12/28", disabled: false, usage: "usage" });
  assert.equal($("wave-selected-date-value").textContent, "2026/12/28");
  assert.equal($("wave-clear-date").hidden, false);
  $("wave-log-date").value = "2026-12-29";
  $("wave-log-date").dispatchEvent({ type: "input" });
  assert.equal($("wave-selected-date-value").textContent, "2026/12/29");
  await $("wave-log-save").click();
  assert.equal(parent.savedDate, "2026-12-29");
  $("wave-clear-date").click();
  assert.equal($("wave-log-date").value, "");
  assert.equal($("wave-selected-date-value").textContent, "2026/12/28");
  assert.equal($("wave-clear-date").hidden, true);
  await $("wave-log-save").click();
  assert.equal(parent.savedDate, "");
});

test("LOG日付の変更・保存はMWの評価を無効化しない", async () => {
  const bridge = createBridge();
  const date = bridge.element("logExportDate");
  const dispatch = date.dispatchEvent;
  date.dispatchEvent = function (event) {
    dispatch.call(this, event);
    if (event.type === "change") bridge.listeners.change({ target: this });
  };
  bridge.app.exportTodayViewerLogsAsJSON = async () => true;
  const starts = bridge.starts();
  assert.ok(bridge.window.getMatchingWaveLogContext());
  bridge.window.matchingWaveSetLogDate("2026-12-28");
  assert.ok(bridge.window.getMatchingWaveLogContext());
  await bridge.window.matchingWaveExportLog("2026-12-28");
  bridge.tick();
  assert.ok(bridge.window.getMatchingWaveLogContext());
  assert.equal(bridge.starts(), starts);
  bridge.listeners.change({ target: bridge.element("myRankSelect") });
  assert.equal(bridge.window.getMatchingWaveLogContext(), null);
});

test("MW scores carry their own phase even when the wave excludes old data", () => {
  const bridge = createBridge();
  bridge.player.updateDate = "2026/12/21 08:00:00";
  bridge.advance(10000);
  bridge.tick();
  const snapshot = bridge.snapshot();
  assert.equal(snapshot.dataset.records[0].wavePhase, undefined);
  assert.equal(snapshot.scores.predicted[0].wavePhase.anchorAtMs, 1797818400000);
  assert.equal(snapshot.scores.predicted[0].wavePhase.cycleSec, 340);
});

test("MW marker layout handles populations exceeding the argument limit", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "matching-wave.html"), "utf8");
  const start = html.indexOf("function phasePosition(");
  const end = html.indexOf("function choose(", start);
  assert.ok(start >= 0 && end > start);
  const context = vm.createContext({
    RANKS: [0], PLANE_WIDTH: 100,
    projection: (_lane, seconds) => ({ x: 0, y: seconds * 20, scale: 1 })
  });
  vm.runInContext(html.slice(start, end), context);
  const groups = Array.from({ length: 150000 }, (_, i) =>
    ({ rank: 0, time: i, events: [{ cycle: 1, record: { id: i } }] }));
  const markers = context.layoutMarkers(groups, [0, 1], 0);
  assert.equal(markers.length, groups.length);
  assert.equal(markers[0].event.record.id, 0);
  assert.equal(markers.at(-1).event.record.id, groups.length - 1);
});

test("Pink markers are larger when space permits and remain separated in crowded lanes", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "matching-wave.html"), "utf8");
  const source = html.slice(html.indexOf("function phasePosition("), html.indexOf("function choose("));
  const context = vm.createContext({
    RANKS: [0], PLANE_WIDTH: 100,
    projection: (lane, seconds) => ({ x: lane * 100, y: seconds * 100, scale: 1 })
  });
  vm.runInContext(source, context);
  const event = (id, pink) => ({ cycle: 1, record: { id, pink } });
  const group = events => ({ rank: 0, time: 0, events });
  const radius = item => Math.min(item.rx, item.ry);
  const normal = context.layoutMarkers([group([event(1, false)])], [0, 1], 0)[0];
  const pink = context.layoutMarkers([group([event(2, true)])], [0, 1], 0)[0];
  assert.equal(radius(pink), radius(normal) * 1.8);

  const crowded = context.layoutMarkers([group([event(1, false), event(2, true), event(3, false), event(4, true)])], [0, 1], 0);
  for (let i = 0; i < crowded.length; i++) {
    for (let j = i + 1; j < crowded.length; j++) {
      const a = crowded[i], b = crowded[j];
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= radius(a) + radius(b));
    }
  }
});

test("nearest predicted marker moves right and grows within 30 seconds of its phase", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "matching-wave.html"), "utf8");
  const source = html.slice(html.indexOf("function phasePosition("), html.indexOf("function choose("));
  const context = vm.createContext({
    RANKS: [0], PLANE_WIDTH: 100,
    projection: lane => ({ x: lane * 100, y: 100, scale: 1 })
  });
  vm.runInContext(source, context);
  const phase = { anchorAtMs: 100000, cycleSec: 100 };
  const marker = (now, cycle = 1, pink = false, playerPhase = phase) => {
    const event = { cycle, record: { id: 1, pink, phase: playerPhase } };
    const [item] = context.layoutMarkers([{ rank: 0, time: 200, events: [event] }], [0, 1], now);
    return item;
  };
  const radius = (...args) => { const item = marker(...args); return Math.min(item.rx, item.ry); };
  assert.equal(radius(169), 9);
  assert.equal(radius(170), 9);
  assert.equal(radius(185), 13.5);
  assert.equal(radius(200), 18);
  assert.equal(radius(215), 13.5);
  assert.equal(radius(230), 9);
  assert.equal(radius(200, 0), 9);
  assert.equal(radius(200, 2), 9);
  assert.ok(Math.abs(radius(200, 1, true) - 32.4) < 1e-10);
  assert.equal(radius(200, 1, false, null), 9);
  assert.equal(radius(99), 9);
  assert.equal(radius(200, 1, false, { anchorAtMs: 100000, cycleSec: 0 }), 9);
  assert.ok(marker(170).x < marker(185).x);
  assert.ok(marker(185).x < marker(200).x);
  assert.equal(marker(185).x, marker(215).x);
  assert.equal(marker(170).x, marker(230).x);
  assert.equal(marker(200, 0).x, marker(170).x);
  assert.equal(marker(200, 2).x, marker(170).x);
  assert.equal(marker(200, 1, false, null).x, marker(170).x);
  const mixed = context.layoutMarkers([{ rank: 0, time: 200, events: [
    { cycle: 1, record: { id: 1, phase } },
    { cycle: 1, record: { id: 2, phase: null } }
  ] }], [0, 1], 200);
  assert.ok(mixed[0].x > mixed[1].x);
  const events = Array.from({ length: 5 }, (_, id) => ({ cycle: 1, record: { id, phase, pink: id === 1 } }));
  const markers = context.layoutMarkers([{ rank: 0, time: 200, events }], [0, 1], 200);
  for (let i = 0; i < markers.length; i++) {
    for (let j = i + 1; j < markers.length; j++) {
      const a = markers[i], b = markers[j];
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= Math.min(a.rx, a.ry) + Math.min(b.rx, b.ry));
    }
  }
});

test("embedded MW leaves its canvas background transparent while standalone retains a background", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "matching-wave.html"), "utf8");
  const start = html.indexOf("function draw() {");
  const end = html.indexOf("  const visible=visibleEvents", start);
  assert.ok(start >= 0 && end > start);
  for (const viewerLinked of [true, false]) {
    const fills = [];
    const context = vm.createContext({
      document: { documentElement: { dataset: { theme: "dark" } } },
      ctx: { clearRect() {}, fillRect: (...args) => fills.push(args) },
      canvas: { width: 1440, height: 700 }, viewerLinked,
      $: () => ({}), clockFormat: { format: () => "" }, current: 0, running: false, state: null,
      text() {}
    });
    vm.runInContext(html.slice(start, end) + "}\ndraw();", context);
    assert.equal(fills.length, viewerLinked ? 0 : 1);
  }
});

test("MW phase buttons adjust whole seconds while preserving fractional learned values", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "matching-wave.html"), "utf8");
  const start = html.indexOf("  let phaseInfo=null;");
  const end = html.indexOf("  window.waveEvaluationFailed=", start);
  assert.ok(start >= 0 && end > start);
  const elements = {};
  const element = id => elements[id] ||= {
    textContent: "", disabled: false,
    addEventListener(type, handler) { this[type] = handler; }
  };
  const values = {
    yellow: { automatic: 345.37, committed: 2, learned: 347.37, pending: 0.03, applied: 347.40, maxShift: 45 },
    pink: { automatic: 340, committed: 0, learned: 340, pending: 0, applied: 340, maxShift: 45 }
  };
  const window = { parent: {
    matchingWaveChangePhase(color, value, commit) {
      if (commit) { values[color].committed = Number((values[color].committed + values[color].pending).toFixed(12)); values[color].pending = 0; }
      else values[color].pending = value;
      values[color].learned = values[color].automatic + values[color].committed;
      values[color].applied = values[color].learned + values[color].pending;
      return values;
    },
    matchingWaveResetPhase(color) {
      values[color].committed = 0;
      values[color].pending = 0;
      values[color].learned = values[color].automatic;
      values[color].applied = values[color].automatic;
      return values;
    },
    matchingWavePhaseInfo: () => values
  } };
  vm.runInNewContext(html.slice(start, end), { window, $: element });
  window.setWavePhaseInfo(values);
  assert.equal(element("phase-yellow-summary").textContent, "347秒");
  assert.equal(element("phase-pink-summary").textContent, "340秒");
  element("phase-yellow-up").click();
  assert.equal(values.yellow.pending, 1.03);
  assert.equal(element("phase-yellow").textContent, "348秒");
  assert.equal(element("phase-yellow-summary").textContent, "348秒");
  assert.match(element("phase-yellow-info").textContent, /自動学習 345秒 ／ 反映済 2秒 ／ 未反映 1秒/);
  element("phase-yellow-commit").click();
  assert.equal(values.yellow.pending, 0);
  assert.equal(values.yellow.committed, 3.03);
  assert.equal(values.pink.applied, 340);
  assert.equal(element("phase-yellow-reset").textContent, "学習値（345秒）に戻す");
  element("phase-yellow-up").click();
  element("phase-yellow-reset").click();
  assert.equal(values.yellow.committed, 0);
  assert.equal(values.yellow.pending, 0);
  assert.equal(values.yellow.applied, 345.37);
  assert.equal(element("phase-yellow-summary").textContent, "345秒");
  assert.equal(element("phase-yellow-reset").disabled, true);
  values.yellow.committed = 45;
  window.setWavePhaseInfo(values);
  assert.equal(element("phase-yellow-up").disabled, true);
  values.yellow.committed = 44.01;
  window.setWavePhaseInfo(values);
  assert.equal(element("phase-yellow-up").disabled, true);
  values.yellow.committed = 44;
  window.setWavePhaseInfo(values);
  assert.equal(element("phase-yellow-up").disabled, false);
  values.yellow.committed = -44.01;
  window.setWavePhaseInfo(values);
  assert.equal(element("phase-yellow-down").disabled, true);
  values.yellow.committed = -44;
  window.setWavePhaseInfo(values);
  assert.equal(element("phase-yellow-down").disabled, false);
  element("phase-pink-down").click();
  assert.equal(values.pink.pending, -1);
});

test("MW runs independently of Viewer navigation and STOP prevents further evaluation", () => {
  const bridge = createBridge();
  assert.equal(bridge.starts(), 1);
  assert.equal(bridge.snapshot().scores.byScore[0].name, "相手");
  bridge.window.setMatchingWaveDisplay("viewer");
  bridge.advance(9999);
  bridge.tick();
  assert.equal(bridge.starts(), 1);
  bridge.advance(1);
  bridge.tick();
  assert.equal(bridge.starts(), 2);
  bridge.window.setMatchingWaveDisplay("wave");
  assert.equal(bridge.snapshot().dataset.records[0].wavePhase.cycleSec, 340);
  bridge.window.matchingWaveStop();
  bridge.state.phaseAdjust.pink = 4;
  bridge.tick();
  assert.equal(bridge.starts(), 2);
  bridge.state.scoringConfig = null;
  assert.throws(() => bridge.window.matchingWaveStart(), /読み込みを待っています/);
});

test("MW theme follows the Recorder and rejects unsupported values", () => {
  const bridge = createBridge();
  bridge.window.setMatchingWaveTheme("dark");
  assert.equal(bridge.theme(), "dark");
  bridge.window.setMatchingWaveTheme("light");
  assert.equal(bridge.theme(), "light");
  assert.throws(() => bridge.window.setMatchingWaveTheme("other"), /テーマが不正/);
});

test("MW AUTO follows the Viewer checkbox and updates it in both directions", () => {
  const bridge = createBridge();
  const auto = bridge.element("autoUpdateCheckbox");
  auto.checked = false;
  bridge.element("waveFrame").load();
  assert.equal(bridge.waveAuto(), false);
  bridge.window.matchingWaveSetAutoUpdate(true);
  assert.equal(auto.checked, true);
  assert.equal(bridge.waveAuto(), true);
  auto.checked = false;
  auto.change();
  assert.equal(bridge.waveAuto(), false);
  assert.throws(() => bridge.window.matchingWaveSetAutoUpdate("false"), /不正/);
});

test("MW reloads through Viewer and refreshes running candidates without unpausing", async () => {
  const bridge = createBridge();
  let finish;
  bridge.app.reloadLatestDataPreferPrefetch = () => new Promise(resolve => { finish = resolve; });
  const old = bridge.snapshot().scores.predicted[0];
  const reload = bridge.window.matchingWaveReload();
  assert.throws(() => bridge.window.matchingWaveSelect(old.token), /更新された/);
  bridge.advance(10000);
  bridge.tick();
  assert.equal(bridge.starts(), 1);
  bridge.state.generatedAt = "2026/12/21 12:01:00";
  finish(true);
  assert.equal(await reload, true);
  assert.equal(bridge.starts(), 2);
  assert.equal(bridge.snapshot().dataset.generatedAt, "2026/12/21 12:01:00");

  bridge.window.matchingWaveStop();
  const failedReload = bridge.window.matchingWaveReload();
  assert.throws(() => bridge.window.matchingWaveStart(), /RELOAD中/);
  finish(false);
  assert.equal(await failedReload, false);
  bridge.tick();
  assert.equal(bridge.starts(), 2);
});

test("MWの評価エラーは停止して表示する", () => {
  const bridge = createBridge();
  const status = bridge.element("waveBridgeStatus");
  assert.equal(status.hidden, true);
  bridge.state.scoringConfig = null;
  bridge.tick();
  assert.equal(status.hidden, false);
  assert.match(status.textContent, /読み込みを待っています/);
});

test("WAVE候補は元のViewer候補を送信し、更新後の古い吹き出しは拒否する", () => {
  const bridge = createBridge();
  const score = bridge.snapshot().scores.byScore[0];
  assert.equal(score.area, "東京都");
  assert.equal(score.pink, true);
  assert.ok(bridge.snapshot().dataset);
  bridge.window.matchingWaveSelect(score.token, true);
  assert.equal(bridge.sent(), bridge.player);
  assert.equal(bridge.sentContext().isSearch, true);
  assert.equal(bridge.sentContext().logContext.displayMode, "byScore");
  bridge.state.phaseAdjust.pink++;
  assert.throws(() => bridge.window.matchingWaveSelect(score.token), /候補が更新された/);
});

test("学習済み周期やPinkの基点をViewerから読み取り、変更後は独立して再評価する", () => {
  const bridge = createBridge();
  bridge.state.phaseAdjust.pink = 3;
  bridge.tick();
  const updated = bridge.snapshot();
  assert.equal(updated.dataset.records[0].wavePhase.cycleSec, 340);
  assert.equal(updated.dataset.records[0].wavePhase.anchorType, "pink-last-match");
  assert.ok(updated.scores);
});

test("MWで手動補正を戻すと再評価して新しい周期を送る", () => {
  const bridge = createBridge();
  bridge.state.manualPhase.yellow = { committed: 3, pending: 1 };
  bridge.tick();
  const before = bridge.starts();
  bridge.window.matchingWaveResetPhase("yellow");
  assert.equal(bridge.state.manualPhase.yellow.committed, 0);
  assert.equal(bridge.state.manualPhase.yellow.pending, 0);
  assert.equal(bridge.starts(), before + 1);
  assert.ok(bridge.snapshot().dataset);
});

test("Pink対象が変わると波と評価を更新する", () => {
  const bridge = createBridge();
  assert.ok(bridge.snapshot().scores);
  bridge.state.pinkTargets.player = { lastMatch: 123 };
  bridge.tick();
  assert.ok(bridge.snapshot().dataset);
  assert.ok(bridge.snapshot().scores);
});

test("設定変更とMW停止後は古い候補を送信しない", () => {
  const bridge = createBridge();
  const score = bridge.snapshot().scores.predicted[0];
  bridge.listeners.change({ target: {} });
  assert.throws(() => bridge.window.matchingWaveSelect(score.token), /候補が更新された/);
  bridge.tick();
  const next = bridge.snapshot().scores.predicted[0];
  bridge.window.matchingWaveStop();
  assert.throws(() => bridge.window.matchingWaveSelect(next.token), /停止/);
  assert.equal(bridge.sent(), null);
});

test("MW logging only exposes the fresh evaluation actually applied to the frame", () => {
  const bridge = createBridge();
  const graph = bridge.element("waveFrame").contentWindow;
  assert.equal(bridge.window.getMatchingWaveLogContext().displayMode, "byScore");
  graph.getWaveSelectionMode = () => "predicted";
  assert.equal(bridge.window.getMatchingWaveLogContext().displayMode, "predicted");
  graph.acceptViewerSnapshot = () => false;
  bridge.advance(10000);
  bridge.tick();
  assert.equal(bridge.window.getMatchingWaveLogContext(), null);
  bridge.window.matchingWaveStop();
  assert.equal(bridge.window.getMatchingWaveLogContext(), null);
});

test("検索はViewerと検索語を共有し、候補外も波側で照合する", () => {
  const bridge = createBridge();
  const outside = { ...bridge.player, name: "候補外", shopname: "別店" };
  bridge.state.all = [bridge.player, outside];
  bridge.state.searchText = "候補外";
  bridge.tick();
  assert.equal(bridge.snapshot().scores.search[0].sourceIndex, 1);
  assert.equal(bridge.snapshot().scores.byScore.some(player => player.name === "候補外"), false);
  bridge.state.all = [bridge.player, outside, { ...outside }];
  bridge.tick();
  const duplicate = bridge.snapshot().scores.search[0];
  assert.equal(duplicate.unique, false);
  assert.throws(() => bridge.window.matchingWaveSelect(duplicate.token), /候補が更新された/);
  bridge.state.searchText = "一致しない";
  bridge.tick();
  assert.equal(bridge.snapshot().scores.search.length, 0);
});

test("検索語だけの変更では波データを再生成しない", () => {
  const bridge = createBridge();
  assert.ok(bridge.snapshot().dataset);
  bridge.state.searchText = "相手";
  bridge.tick();
  assert.equal(bridge.snapshot().dataset, null);
  assert.equal(bridge.snapshot().scores.search.length, 1);
  bridge.advance(10000);
  bridge.tick();
  assert.ok(bridge.snapshot().dataset);
});

test("波データと候補リストは同じ候補集団を使用する", () => {
  const bridge = createBridge();
  const population = bridge.app.recordPopulation;
  let calls = 0;
  bridge.app.recordPopulation = () => { calls++; return population(); };
  bridge.state.searchText = "相手";
  bridge.tick();
  assert.equal(calls, 1);
  assert.equal(bridge.snapshot().dataset, null);
  assert.equal(bridge.snapshot().scores.search[0].sourceIndex, 0);
  calls = 0;
  bridge.advance(10000);
  bridge.tick();
  assert.equal(calls, 1);
  assert.equal(bridge.snapshot().dataset.records[0].name, bridge.snapshot().scores.search[0].name);
});

test("検索結果に10人外を含む評価済みスコアを渡し、未評価や照合不能は不明にする", () => {
  const bridge = createBridge();
  const top = Array.from({ length: 10 }, (_, i) => ({ ...bridge.player, name: `候補${i}`, score: 20 - i }));
  const outside = { ...bridge.player, name: "検索対象", score: 0.123456 };
  const zero = { ...bridge.player, name: "検索ゼロ", score: 0 };
  const missing = { ...bridge.player, name: "検索未評価" };
  const ambiguous = { ...bridge.player, name: "検索重複" };
  const duplicateScore = { ...bridge.player, name: "検索評価重複", score: 4 };
  bridge.state.all = [...top, outside, zero, missing, ambiguous, { ...ambiguous }, duplicateScore];
  bridge.state.searchText = "検索";
  bridge.app.evaluateWaveMatchingCandidates = now => ({
    matchingScoredAll: [...top, { ...outside }, zero, ambiguous, duplicateScore, { ...duplicateScore }],
    matchingList: [], matchingContext: { clickedAtMs: now, evaluationTimeMs: now }
  });
  bridge.tick();
  const result = bridge.snapshot().scores;
  assert.equal(result.byScore.some(player => player.name === outside.name), false);
  const values = Array.from(result.search, player => [player.name, player.value]);
  assert.deepEqual(values, [
    ["検索対象", 0.123456], ["検索ゼロ", 0], ["検索未評価", null],
    ["検索重複", null], ["検索重複", null], ["検索評価重複", null]
  ]);
});

test("検索吹き出しは波の範囲内のみ表示し、複数周期を重複表示しない", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "matching-wave.html"), "utf8");
  const source = html.slice(html.indexOf("function showSearchResults("), html.indexOf("function showScoreboard("));
  const board = { hidden: true, clientWidth: 400, children: [], replaceChildren(...items) { this.children = items; } };
  let fits = 0;
  const context = {
    $: () => board, Date: { now: () => 100000 }, searchCardsSignature: "", searchShopWidth: -1,
    viewerScores: { generatedAt: "g", evaluatedAt: 100000,
      search: [{ token: "1", sourceIndex: 2 }, { token: "2", sourceIndex: 3 }] },
    state: { generatedText: "g" }, current: 100, running: true,
    createScoreCard: score => score, fitScoreNames() {}, fitScoreShops() { fits++; }
  };
  vm.runInNewContext(source, context);
  const marker = (sourceIndex, time = 100) => ({ group: { time }, event: { record: { sourceIndex } } });
  const nearest = marker(2, 101);
  const matches = context.showSearchResults([marker(2, 110), nearest, marker(4)], new Set());
  assert.deepEqual(board.children.map(item => item.token), ["1"]);
  assert.equal(board.hidden, false);
  assert.equal(matches[0].item, nearest);
  context.showSearchResults([marker(2)], new Set());
  assert.equal(fits, 1);
  board.clientWidth = 300;
  context.showSearchResults([marker(2)], new Set());
  assert.equal(fits, 2);
  context.viewerScores.evaluatedAt = 74999;
  context.showSearchResults([marker(2)], new Set());
  assert.equal(board.hidden, true);
});

test("検索候補が10人に含まれなくても対応する円へ線を表示し、範囲外なら消す", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "matching-wave.html"), "utf8");
  const source = html.slice(html.indexOf("function showScoreboard("), html.indexOf("function draw()"));
  const node = () => ({
    attrs: {}, children: [], setAttribute(key, value) { this.attrs[key] = value; },
    cloneNode() { const clone = node(); clone.attrs = { ...this.attrs }; return clone; },
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; }
  });
  const scoreboard = { ...node(), hidden: false };
  const search = { children: [{ querySelector: () => ({}), getBoundingClientRect: () => ({ left: 30, bottom: 60, width: 100 }) }] };
  const connectors = node(), overlay = node();
  const chart = { scrollLeft: 0, clientWidth: 500, getBoundingClientRect: () => ({ left: 10, top: 20 }) };
  const elements = { scoreboard, "search-results": search, "score-connectors": connectors,
    "score-connectors-overlay": overlay, "score-chart": chart };
  const context = {
    $: id => elements[id], viewerLinked: true, scoreCardsSignature: "", scoreShopWidth: -1,
    selectionMode: "byScore", state: null, current: 100, canvas: { width: 1000, height: 500,
      getBoundingClientRect: () => ({ left: 10, top: 100, width: 500, height: 250 }) },
    document: { createElementNS: () => node() }, fitScoreShops() {}, fitScoreHeadings() {}, animateCardChanges() {}, followCardAnimations() {},
    chooseConnectorAnchors: () => []
  };
  vm.runInNewContext(html.slice(html.indexOf("function phasePosition("), html.indexOf("function layoutMarkers(")), context);
  vm.runInNewContext(source, context);
  context.showScoreboard([], [{ score: { sourceIndex: 2 }, item: { x: 400, y: 200 } }], new Set());
  assert.equal(scoreboard.hidden, true);
  assert.equal(connectors.children.length, 2);
  assert.deepEqual(connectors.children[0].attrs,
    { x1: 70, y1: 40, x2: 200, y2: 180, stroke: "#fff", "stroke-width": "9" });
  assert.deepEqual(connectors.children[1].attrs,
    { x1: 70, y1: 40, x2: 200, y2: 180, stroke: "#d21f2b", "stroke-width": "5" });
  assert.equal(overlay.children[1].children[1].attrs["stroke-dasharray"], "4 5");
  context.showScoreboard([], [{ score: { sourceIndex: 2 }, item: { x: 400, y: 200, event: { record: { pink: true } } } }], new Set());
  assert.equal(connectors.children[0].attrs.stroke, "#fff");
  assert.equal(connectors.children[1].attrs.stroke, "#e83d87");
  assert.equal(connectors.children[1].attrs["stroke-width"], "5");
  assert.equal(overlay.children[1].children[1].attrs.stroke, "#e83d87");
  context.showScoreboard([], [], new Set());
  assert.equal(connectors.children.length, 0);
});

test("波の予測はYellowとPinkそれぞれの基点・学習周期を使い、Phase不明は予測しない", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "matching-wave.html"), "utf8");
  const source = html.slice(html.indexOf("function identity("), html.indexOf("function projection("));
  const ruby = "ruby";
  const context = {
    RUBY_ID: ruby, BANDS: [[1, 99]], MAX_AGE: 7200, viewerLinked: true,
    WINDOW: 30, HORIZON: 360, Date, Number, Math, Map, Array, String
  };
  vm.runInNewContext(source, context);
  const base = { updateDate: "2026/12/21 11:58:00", onlineBattleRankId: ruby, starCnt: 6, shopname: "店" };
  const millis = text => context.parseJst(text) * 1000;
  const data = context.prepare({ generatedAt: "2026/12/21 12:00:00", records: [
    { ...base, name: "Yellow", point: "2000", wavePhase: { anchorAtMs: millis("2026/12/21 11:58:00"),
      cycleSec: 360, anchorType: "last-update", pink: false } },
    { ...base, name: "Pink", wavePhase: { anchorAtMs: millis("2026/12/21 11:59:30"),
      cycleSec: 300, anchorType: "pink-last-match", pink: true } },
    { ...base, name: "不明", wavePhase: { anchorAtMs: null, cycleSec: 345 } },
    { ...base, name: "記録のみ", __recordOnly: true, updateDate: "2026/12/21 12:02:00",
      wavePhase: { anchorAtMs: millis("2026/12/21 12:02:00"), cycleSec: 300,
        anchorType: "pink-last-match", pink: true } },
    { ...base, name: "Yellow", updateDate: "2026/12/21 09:00:00" }
  ] });
  const events = context.visibleEvents(data, context.parseJst("2026/12/21 12:04:30"));
  const event = name => events.find(entry => entry.record.name === name);
  assert.equal(event("Yellow").time, context.parseJst("2026/12/21 12:04:00"));
  assert.equal(event("Pink").time, context.parseJst("2026/12/21 12:04:30"));
  assert.equal(event("Pink").cycle, 1);
  assert.equal(event("不明"), undefined);
  assert.equal(event("記録のみ").time, context.parseJst("2026/12/21 12:07:00"));
  assert.equal(event("記録のみ").cycle, 1);
  assert.equal(data.records.length, 4);
  assert.equal(data.records.find(record => record.name === "Yellow").point, 2000);
  assert.equal(data.records.find(record => record.name === "Pink").point, null);
  assert.equal(data.records.find(record => record.name === "不明").phase, null);
  assert.equal(data.identityCounts.get(JSON.stringify(["Yellow", "店"])), 2);
});

test("波の候補照合は最も近い円を選び、同距離・重複・期限切れを従来どおり扱う", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "matching-wave.html"), "utf8");
  const source = html.slice(html.indexOf("function getScoreMarkers("), html.indexOf("function fitScoreShops("));
  const scores = [
    { identity: "a", unique: true }, { identity: "a", unique: false },
    { identity: "b", unique: true }, { identity: "c", unique: true },
    { identity: null, unique: true }
  ];
  const item = (identity, time) => ({ event: { record: { identity } }, group: { time } });
  const markers = [item("a", 115), item("a", 95), item("a", 105), item("b", 100), item("x", 100)];
  const context = {
    Date: { now: () => 100000 }, current: 100, running: true, selectionMode: "byScore",
    viewerScores: { generatedAt: "generation", evaluatedAt: 100000, byScore: scores },
    state: { generatedText: "generation", identityCounts: new Map([["a", 1], ["b", 2], ["c", 1]]) }
  };
  vm.runInNewContext(source, context);
  const result = context.getScoreMarkers(markers);
  assert.equal(result[0].item, markers[1]);
  assert.deepEqual(Array.from(result.slice(1), entry => entry.item), [null, null, null, null]);
  context.viewerScores.evaluatedAt = 74999;
  assert.equal(context.getScoreMarkers(markers).length, 0);
  context.viewerScores.evaluatedAt = 100000;
  context.viewerScores.generatedAt = "older";
  assert.equal(context.getScoreMarkers(markers).length, 0);
});

test("名前と店舗の前後の空白や全半角を揃えて照合し、同一キーの重複は区別不能にする", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "matching-wave.html"), "utf8");
  const prepare = html.slice(html.indexOf("function identity("), html.indexOf("function projection("));
  const match = html.slice(html.indexOf("function getScoreMarkers("), html.indexOf("function fitScoreNames("));
  const context = {
    RUBY_ID: "ruby", BANDS: [[1, 99]], MAX_AGE: 7200, viewerLinked: true,
    WINDOW: 30, HORIZON: 360, Date: class extends Date { static now() { return 100000; } }, Number, Math, Map, Array, String,
    current: 100, running: true, selectionMode: "byScore"
  };
  vm.runInNewContext(prepare + match, context);
  const row = { name: "　相手０ ", shopname: " 店舗　", onlineBattleRankId: "ruby", starCnt: 6,
    updateDate: "2026/12/21 11:59:00" };
  const key = JSON.stringify(["相手0", "店舗"]);
  const score = { identity: key, unique: true };
  context.viewerScores = { generatedAt: "2026/12/21 12:00:00", evaluatedAt: 100000,
    byScore: [score], search: [score] };
  context.state = context.prepare({ generatedAt: context.viewerScores.generatedAt, records: [row] });
  const marker = { event: { record: context.state.records[0] }, group: { time: 100 } };
  assert.equal(marker.event.record.identity, key);
  assert.equal(context.getScoreMarkers([marker])[0].item, marker);
  assert.equal(context.getSearchHighlights([{ score, item: marker }]).has(key), true);
  context.state = context.prepare({ generatedAt: context.viewerScores.generatedAt,
    records: [row, { ...row, name: "相手0", shopname: "店舗", updateDate: "2026/12/21 09:00:00" }] });
  assert.equal(context.state.identityCounts.get(key), 2);
  assert.equal(context.getScoreMarkers([marker])[0].item, null);
  assert.equal(context.getSearchHighlights([{ score, item: marker }]).has(key), false);
  assert.equal(context.identity({ name: "　", shopname: "店舗" }), null);
});

test("検索対象が表示中の10人に入ると強調し、10人外に戻ると検索欄に戻す", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "matching-wave.html"), "utf8");
  const helper = html.slice(html.indexOf("function getSearchHighlights("), html.indexOf("function fitScoreNames("));
  const render = html.slice(html.indexOf("function showSearchResults("), html.indexOf("function showScoreboard("));
  const board = { clientWidth: 400, children: [], replaceChildren(...items) { this.children = items; } };
  const search = { token: "s", identity: "player", unique: true, sourceIndex: 0 };
  const score = { identity: "player", unique: true };
  const marker = { group: { time: 100 }, event: { record: { sourceIndex: 0 } } };
  const context = {
    $: () => board, Date: { now: () => 100000 }, searchCardsSignature: "", searchShopWidth: -1,
    viewerScores: { generatedAt: "g", evaluatedAt: 100000, search: [search] },
    state: { generatedText: "g", identityCounts: new Map([["player", 1]]) }, current: 100, running: true,
    createScoreCard: value => value, fitScoreNames() {}, fitScoreShops() {}
  };
  vm.runInNewContext(helper + render, context);
  let highlights = context.getSearchHighlights([]);
  assert.equal(context.showSearchResults([marker], highlights).length, 1);
  highlights = context.getSearchHighlights([{ score, item: null }]);
  assert.equal(highlights.has("player"), true);
  assert.equal(context.showSearchResults([marker], highlights).length, 0);
  assert.equal(board.hidden, true);
  highlights = context.getSearchHighlights([]);
  assert.equal(context.showSearchResults([marker], highlights).length, 1);
  context.state.identityCounts.set("player", 2);
  highlights = context.getSearchHighlights([{ score, item: marker }]);
  assert.equal(highlights.size, 0);
  assert.equal(context.showSearchResults([marker], highlights).length, 1);
});

test("店舗名は画面幅に合わせて中央を省略し、幅が戻れば全名を表示する", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "matching-wave.html"), "utf8");
  const source = html.slice(html.indexOf("function fitScoreShops("), html.indexOf("function connectorsIntersect("));
  const shops = [
    { title: "ラウンドワン梅田店", clientWidth: 5, textContent: "" },
    { title: "Shop😀West", clientWidth: 5, textContent: "" }
  ];
  const ctx = { save() {}, restore() {}, measureText: text => ({ width: Array.from(text).length }) };
  const context = { ctx, window: { getComputedStyle: () => ({ font: "12px sans-serif" }) } };
  vm.runInNewContext(source, context);
  const board = { querySelectorAll: () => shops };
  context.fitScoreShops(board);
  assert.equal(shops[0].textContent, "ラウ…田店");
  assert.equal(shops[1].textContent, "Sh…st");
  shops.forEach(shop => { shop.clientWidth = 100; });
  context.fitScoreShops(board);
  assert.deepEqual(shops.map(shop => shop.textContent), shops.map(shop => shop.title));
});

test("名前は表示幅に収まるよう縮小し、幅が戻れば元の大きさに戻す", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "matching-wave.html"), "utf8");
  const source = html.slice(html.indexOf("function fitScoreNames("), html.indexOf("function fitScoreShops("));
  const name = { textContent: "全角六文字名", clientWidth: 60, style: { fontSize: "" },
    getBoundingClientRect() { return { width: this.clientWidth }; } };
  const ctx = { save() {}, restore() {}, measureText: () => ({ width: 120 }) };
  const context = { ctx, window: { getComputedStyle: () => ({ font: "bold 20px sans-serif", fontSize: "20px" }) } };
  vm.runInNewContext(source, context);
  const board = { querySelectorAll: selector => selector === ".score-card-rp" ? [] : [name] };
  context.fitScoreNames(board);
  assert.equal(name.style.fontSize, "9.8px");
  name.scrollWidth = 65;
  context.window.getComputedStyle = () => ({
    font: "bold 20px sans-serif", fontSize: name.style.fontSize || "20px"
  });
  context.fitScoreNames(board);
  assert.ok(parseFloat(name.style.fontSize) < 9.8);
  name.scrollWidth = 0;
  name.clientWidth = 140;
  context.fitScoreNames(board);
  assert.equal(name.style.fontSize, "");
});

test("RP表示のフォント省略表記が空でも実際のフォントで幅を測る", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "matching-wave.html"), "utf8");
  const source = html.slice(html.indexOf("function fitScoreNames("), html.indexOf("function fitScoreShops("));
  const rp = { textContent: "RP：1,234,567", clientWidth: 150, scrollWidth: 100,
    style: { fontSize: "" }, getBoundingClientRect: () => ({ width: 150 }) };
  const ctx = { save() {}, restore() {}, measureText: () => ({ width: 100 }) };
  const context = { ctx, window: { getComputedStyle: () => ({ font: "", fontStyle: "normal",
    fontWeight: "700", fontSize: "16px", fontFamily: "sans-serif" }) } };
  vm.runInNewContext(source, context);
  context.fitScoreNames({ querySelectorAll: selector => selector === ".score-card-rp" ? [rp] : [] });
  assert.equal(ctx.font, "normal 700 16px sans-serif");
  assert.equal(rp.style.fontSize, "");
});

test("固定幅の見出しでPRIDEは幅変更時のみ再計測し、Phaseを残り幅に収める", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "matching-wave.html"), "utf8");
  const source = html.slice(html.indexOf("const headingFits="), html.indexOf("function connectorsIntersect("));
  let prideReads = 0, textReads = 0;
  const pride = { style: {}, getBoundingClientRect: () => { prideReads++; return { width: 80 }; } };
  const rank = { querySelector: () => pride, getBoundingClientRect: () => ({ width: 40 }) };
  const phase = { style: {}, clientWidth: 50, textContent: "Ph：1 ＋60秒" };
  const heading = {
    clientWidth: 200,
    querySelector: selector => selector === ".score-card-rank-value" ? rank : phase
  };
  const context = {
    window: { innerWidth: 390 },
    ctx: { save() {}, restore() {}, measureText: text => { textReads++; return { width: text.length * 10 }; } },
    getComputedStyle: element => ({ font: "bold 18px sans-serif", fontSize: element === pride ? "20px" : "18px" })
  };
  vm.runInNewContext(source, context);
  const board = { querySelectorAll: () => [heading] };
  context.fitScoreHeadings(board);
  assert.ok(Math.abs(parseFloat(pride.style.fontSize) - 9.9) < 1e-10);
  assert.ok(parseFloat(phase.style.fontSize) < 18);
  context.fitScoreHeadings(board);
  assert.equal(prideReads, 1);
  assert.equal(textReads, 1);
  phase.textContent = "Ph：1 ＋61秒";
  context.fitScoreHeadings(board);
  assert.equal(prideReads, 1);
  assert.equal(textReads, 2);
  heading.clientWidth = 300;
  phase.clientWidth = 200;
  context.fitScoreHeadings(board);
  assert.equal(prideReads, 2);
  assert.equal(phase.style.fontSize, "");
  phase.textContent = "Ph：12345678901234567890 ＋123456789秒";
  context.fitScoreHeadings(board);
  assert.ok(parseFloat(phase.style.fontSize) < 18);
  phase.textContent = "Ph：不明";
  context.fitScoreHeadings(board);
  assert.equal(phase.style.fontSize, "");
  context.window.innerWidth = 601;
  context.fitScoreHeadings(board);
  assert.equal(prideReads, 3);
  heading.clientWidth = 0;
  context.fitScoreHeadings(board);
  assert.equal(prideReads, 3);
});

test("1～4周期は個別の色、5周期以降は共通の色にする", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "matching-wave.html"), "utf8");
  const source = html.slice(html.indexOf("const COLORS="), html.indexOf("const $="));
  const context = {};
  vm.runInNewContext(`${source}\nglobalThis.color = cycleColor;`, context);
  const colors = [0, 1, 2, 3, 4, 5].map(context.color);
  assert.equal(new Set(colors).size, 6);
  assert.equal(context.color(6), colors[5]);
  assert.equal(context.color(9), colors[5]);
});

test("Pink対象はLastUpdate・各周期の色で星形に塗り、通常対象は円のまま表示する", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "matching-wave.html"), "utf8");
  const constants = html.slice(html.indexOf("const COLORS="), html.indexOf("const $="));
  const source = html.slice(html.indexOf("function marker("), html.indexOf("function layoutMarkers("));
  const operations = [];
  const ctx = {
    beginPath() { operations.push("begin"); }, moveTo() { operations.push("move"); },
    lineTo() { operations.push("line"); }, closePath() { operations.push("close"); },
    arc() { operations.push("arc"); }, fill() { operations.push(["fill", this.fillStyle]); },
    stroke() { operations.push(["stroke", this.strokeStyle]); }
  };
  const context = { ctx };
  vm.runInNewContext(`${constants}\n${source}\nglobalThis.color = cycleColor;`, context);
  for (const cycle of [0, 1, 2, 3, 4, 5]) {
    operations.length = 0;
    const color = context.color(cycle);
    context.marker(10, 10, 3, color, false, true);
    assert.equal(operations.filter(op => op === "line").length, 9);
    assert.ok(operations.includes("close"));
    assert.equal(operations.includes("arc"), false);
    assert.deepEqual(operations.find(Array.isArray), ["fill", color]);
  }
  operations.length = 0;
  context.marker(10, 10, 3, context.color(2), false, false);
  assert.ok(operations.includes("arc"));
  assert.equal(operations.includes("line"), false);
});

test("RPの相対色と柱の高さは不明・同値・上限を区別する", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "matching-wave.html"), "utf8");
  const source = html.slice(html.indexOf("function parseRp("), html.indexOf("function prepare("));
  const context = {};
  vm.runInNewContext(source, context);
  for (const value of [null, undefined, "", " ", -1, "invalid", Infinity, true]) {
    assert.equal(context.parseRp(value), null);
    assert.equal(context.rpBackground(context.parseRp(value), 0, 100), "#fff");
    assert.equal(context.rpColumnHeight(context.parseRp(value)), 0);
  }
  for (const [value, color] of [[0, "rgb(255, 240, 168)"], [1, "rgb(188, 234, 194)"],
    [2, "rgb(183, 218, 250)"], [3, "rgb(204, 184, 237)"]]) {
    assert.equal(context.rpBackground(context.parseRp(String(value)), 0, 3), color);
  }
  assert.equal(context.rpBackground(100, 100, 100), "rgb(186, 226, 222)");
  assert.notEqual(context.rpBackground(1.25, 0, 3), context.rpBackground(1.5, 0, 3));
  for (const [value, height] of [[0, 0], [100, 9.5], [200, 19], [2000, 45], [20000, 80], [178200, 80]]) {
    assert.equal(context.rpColumnHeight(value), height);
  }
});

test("表示中の10枠と検索結果を一緒に相対着色し、表示変更で範囲を更新する", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "matching-wave.html"), "utf8");
  const colors = html.slice(html.indexOf("function parseRp("), html.indexOf("function prepare("));
  const source = html.slice(html.indexOf("function updateRpColors("), html.indexOf("function showScoreboard("));
  const card = () => ({ style: {} });
  const elements = {
    scoreboard: { hidden: false, children: [card(), card(), card()] },
    "search-results": { hidden: false, children: [card()] },
    "rp-range": { textContent: "" }
  };
  const context = { $: id => elements[id] };
  vm.runInNewContext(colors + source, context);
  const scores = [{ score: { point: 0 } }, { score: { point: 500 } }, { score: { point: null } }];
  const search = [{ score: { point: 1000 } }];
  context.updateRpColors(scores, search);
  assert.equal(elements["rp-range"].textContent, "RP：0 → 1,000");
  assert.equal(elements.scoreboard.children[0].style.backgroundColor, "rgb(255, 240, 168)");
  assert.equal(elements.scoreboard.children[1].style.backgroundColor, "rgb(186, 226, 222)");
  assert.equal(elements.scoreboard.children[2].style.backgroundColor, "#fff");
  assert.equal(elements["search-results"].children[0].style.backgroundColor, "rgb(204, 184, 237)");
  elements["search-results"].hidden = true;
  context.updateRpColors(scores, search);
  assert.equal(elements["rp-range"].textContent, "RP：0 → 500");
  assert.equal(elements.scoreboard.children[1].style.backgroundColor, "rgb(204, 184, 237)");
  scores[1].score.point = 0;
  context.updateRpColors(scores, search);
  assert.equal(elements["rp-range"].textContent, "RP：0（同値）");
  assert.equal(elements.scoreboard.children[0].style.backgroundColor, elements.scoreboard.children[1].style.backgroundColor);
  scores[0].score.point = null;
  scores[1].score.point = null;
  context.updateRpColors(scores, search);
  assert.equal(elements["rp-range"].textContent, "RP：—");
  assert.equal(elements.scoreboard.children[0].style.backgroundColor, "#fff");
});

test("Pink星柱の半透明面は外側5点だけに側面線を描き、RPなしは描かない", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "matching-wave.html"), "utf8");
  const source = html.slice(html.indexOf("function setColumnStroke("), html.indexOf("function columnBase("));
  const operations = [];
  const ctx = {
    save() {}, restore() {}, beginPath() {}, closePath() {},
    moveTo(...p) { operations.push(["move", ...p]); }, lineTo(...p) { operations.push(["line", ...p]); },
    bezierCurveTo() {}, fill() { operations.push(["fill", this.fillStyle, this.globalAlpha]); },
    stroke() { operations.push(["stroke", this.strokeStyle, this.globalAlpha]); }
  };
  const context = { ctx };
  vm.runInNewContext(source, context);
  context.columnBody(10, 100, 8, 45, "#abcdef", true);
  assert.deepEqual(operations.filter(op => op[0] === "fill"), [["fill", "#e74e90", .37]]);
  assert.equal(operations.filter(op => op[0] === "stroke").length, 5);
  assert.ok(operations.filter(op => op[0] === "stroke").every(op => op[1] === "#ba286b" && op[2] === .3));
  operations.length = 0;
  context.columnBody(10, 100, 8, 0, "#abcdef", true);
  assert.equal(operations.length, 0);
  context.columnBody(10, 100, 8, 45, "#abcdef", false);
  assert.deepEqual(operations.find(op => op[0] === "fill"), ["fill", "#abcdef", .37]);
});

test("柱の根元は床と平行な側面線と同じ輪郭、柱なしでは従来のドットを描く", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "matching-wave.html"), "utf8");
  const source = html.slice(html.indexOf("function setColumnStroke("), html.indexOf("function columnTop("));
  const operations = [];
  const ctx = {
    save() {}, restore() {}, beginPath() {}, closePath() {},
    ellipse(...args) { operations.push(["ellipse", ...args]); },
    moveTo(...args) { operations.push(["move", ...args]); },
    lineTo(...args) { operations.push(["line", ...args]); },
    stroke() { operations.push(["stroke", this.strokeStyle, this.globalAlpha, this.lineWidth]); }
  };
  const context = { ctx, marker(...args) { operations.push(["marker", ...args]); } };
  vm.runInNewContext(source, context);
  context.columnBase(50, 100, 10, 45, "#abcdef", false, false);
  assert.deepEqual(operations[0].slice(0, 5), ["ellipse", 50, 100, 10, 4.8]);
  assert.deepEqual(operations[1], ["stroke", "#355c73", .55, 1]);
  operations.length = 0;
  context.columnBase(50, 100, 10, 45, "#abcdef", false, true);
  assert.deepEqual(operations[0], ["move", 50, 95.2]);
  assert.equal(operations.filter(op => op[0] === "line").length, 9);
  assert.deepEqual(operations.at(-1), ["stroke", "#ba286b", .3, 1]);
  operations.length = 0;
  context.columnBase(50, 100, 10, 0, "#abcdef", true, true);
  assert.deepEqual(operations, [["marker", 50, 100, 10, "#abcdef", true, true]]);
});

test("波の現在軸を広げても直近30秒の端の円を描画範囲に収める", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "matching-wave.html"), "utf8");
  const source = html.slice(html.indexOf("function projection("), html.indexOf("function line("));
  const constants = html.slice(html.indexOf("const CYCLE="), html.indexOf("const COLORS="));
  const context = {};
  vm.runInNewContext(constants + source, context);
  const left = context.projection(0, 0), right = context.projection(1, 0);
  assert.ok(right.x - left.x > 1305);
  const past = context.projection(0, -30);
  assert.ok(past.x >= 9 * past.scale);
  assert.ok(context.projection(1, -30).x + 9 * past.scale <= 1440);
});

test("波の時間軸は直近ほど1分の間隔が広く、レーン境界は直線上にある", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "matching-wave.html"), "utf8");
  const source = html.slice(html.indexOf("function projection("), html.indexOf("function line("));
  const context = { HORIZON: 360, WINDOW: 30, PLANE_WIDTH: 1350 };
  vm.runInNewContext(source, context);
  const near = context.projection(0, 0), far = context.projection(0, 360);
  assert.equal(near.y, 595);
  assert.equal(far.y, 115);
  assert.ok(near.y - context.projection(0, 60).y > 165);
  assert.ok(context.projection(0, 300).y - far.y < 40);
  let previousGap = Infinity;
  for (let seconds = 60; seconds <= 360; seconds += 60) {
    const point = context.projection(0, seconds);
    const gap = context.projection(0, seconds - 60).y - point.y;
    assert.ok(gap > 0 && gap < previousGap);
    assert.ok(Math.abs((point.x - near.x) / (far.x - near.x) - (point.y - near.y) / (far.y - near.y)) < 1e-12);
    previousGap = gap;
  }
});

test("波の空白クリックは停止・再開し、円の選択や底面外のクリックは切り替えない", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "matching-wave.html"), "utf8");
  const projection = html.slice(html.indexOf("function projection("), html.indexOf("function line("));
  const handler = html.slice(html.indexOf("function wavePlaneContains("), html.indexOf('window.addEventListener("resize"'));
  let click, toggles = 0, selected = null;
  const canvas = { width: 1440, height: 700, getBoundingClientRect: () => ({ left: 0, top: 0, width: 720, height: 350 }),
    addEventListener(_type, listener) { click = listener; } };
  const context = { canvas, HORIZON: 360, WINDOW: 30, PLANE_WIDTH: 1350, state: {},
    hitboxes: [{ x: 720, y: 355, radius: 10, group: "group", event: "event" }],
    $: () => ({ click: () => { toggles++; } }), choose: (group, event) => { selected = [group, event]; } };
  vm.runInNewContext(projection + handler, context);
  click({ clientX: 360, clientY: 177.5 });
  assert.deepEqual(selected, ["group", "event"]);
  assert.equal(toggles, 0);
  context.hitboxes[0].topY = 275;
  selected = null;
  click({ clientX: 360, clientY: 137.5 });
  assert.deepEqual(selected, ["group", "event"]);
  selected = null;
  click({ clientX: 360, clientY: 157.5 });
  assert.deepEqual(selected, ["group", "event"]);
  assert.equal(toggles, 0);
  click({ clientX: 250, clientY: 177.5 });
  click({ clientX: 250, clientY: 177.5 });
  assert.equal(toggles, 2);
  click({ clientX: 1, clientY: 1 });
  assert.equal(toggles, 2);
  for (const seconds of [60, 180, 300]) {
    for (const lane of [0, 1]) {
      const edge = context.projection(lane, seconds);
      const inward = lane === 0 ? 1 : -1;
      click({ clientX: (edge.x + inward) / 2, clientY: edge.y / 2 });
      assert.equal(toggles, 3);
      toggles = 2;
      click({ clientX: (edge.x - inward) / 2, clientY: edge.y / 2 });
      assert.equal(toggles, 2);
    }
  }
  context.state = null;
  click({ clientX: 250, clientY: 177.5 });
  assert.equal(toggles, 2);
});

test("一時停止中は時間経過後の再描画でも停止時の候補を維持する", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "matching-wave.html"), "utf8");
  const source = html.slice(html.indexOf("function getScoreMarkers("), html.indexOf("function getSearchHighlights("));
  const context = { Date: { now: () => 200000 }, running: false, current: 100, selectionMode: "byScore",
    viewerScores: { generatedAt: "g", evaluatedAt: 100000, byScore: [{ identity: "a", unique: true }] },
    state: { generatedText: "g", identityCounts: new Map([["a", 1]]) } };
  vm.runInNewContext(source, context);
  assert.equal(context.getScoreMarkers([]).length, 1);
  context.running = true;
  assert.equal(context.getScoreMarkers([]).length, 0);
});

test("引き出し線は交差がなければ位置を維持し、交差がある場合は調整する", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "matching-wave.html"), "utf8");
  const source = html.slice(html.indexOf("function connectorsIntersect("), html.indexOf("function createScoreCard("));
  const context = { connectorAnchors: new Map() };
  vm.runInNewContext(source, context);
  const clear = [
    { key: "a", rank: 1, left: 0, width: 240, bottom: 0, end: { x: 50, y: 300 } },
    { key: "b", rank: 2, left: 300, width: 240, bottom: 0, end: { x: 450, y: 300 } }
  ];
  const positions = lines => Array.from(context.chooseConnectorAnchors(lines), point => [point.x, point.y]);
  assert.deepEqual(positions(clear), [[40, 0], [380, 0]]);
  assert.deepEqual(positions(clear), [[40, 0], [380, 0]]);
  context.connectorAnchors = new Map();
  const crossing = [
    { key: "a", rank: 1, left: 0, width: 240, bottom: 0, end: { x: 140, y: 300 } },
    { key: "b", rank: 2, left: 100, width: 240, bottom: 100, end: { x: 40, y: 400 } }
  ];
  assert.deepEqual(positions(crossing), [[220, 0], [180, 100]]);
  assert.deepEqual(positions(crossing), [[220, 0], [180, 100]]);
});

test("候補の移動・追加・消滅をアニメーションし、消滅中の候補は操作できない", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "matching-wave.html"), "utf8");
  const source = html.slice(html.indexOf("function cancelCardAnimations("), html.indexOf("function createScoreCard("));
  const animations = [], ghosts = [];
  function card(identity, rect) {
    return {
      waveIdentity: identity, style: {}, rect, classList: { add() {} },
      getBoundingClientRect() { return this.rect; },
      setAttribute(key, value) { this[key] = value; },
      cloneNode() { return card(this.waveIdentity, this.rect); },
      remove() { this.removed = true; },
      animate(frames, options) {
        const animation = { card: this, frames, options, cancel() { this.oncancel(); } };
        animations.push(animation);
        return animation;
      }
    };
  }
  const rect = top => ({ left: 10, top, bottom: top + 50, width: 100, height: 50 });
  const oldA = card("a", rect(0)), oldB = card("b", rect(60));
  const newA = card("a", rect(60)), newC = card("c", rect(0));
  const board = { children: [newA, newC] }, search = { children: [] };
  const chart = { scrollLeft: 0, getBoundingClientRect: () => ({ left: 0, top: 0 }), append: ghost => ghosts.push(ghost) };
  const elements = { scoreboard: board, "search-results": search, "score-chart": chart };
  const context = { $: id => elements[id], cardAnimations: new Set(), connectorFrame: null, cancelAnimationFrame() {} };
  vm.runInNewContext(source, context);
  const before = [
    { card: oldA, rect: oldA.rect, key: JSON.stringify(["scoreboard", "a"]), left: 10, top: 0 },
    { card: oldB, rect: oldB.rect, key: JSON.stringify(["scoreboard", "b"]), left: 10, top: 60 }
  ];
  context.animateCardChanges(before);
  assert.equal(animations.length, 3);
  assert.equal(animations[0].frames[0].transform, "translate(0px,-60px)");
  assert.equal(animations[0].options.duration, 320);
  assert.equal(animations[1].frames[0].opacity, 0);
  assert.equal(animations[2].frames[1].opacity, 0);
  assert.equal(ghosts[0].disabled, true);
  assert.equal(ghosts[0].tabIndex, -1);
  assert.equal(ghosts[0]["aria-hidden"], "true");
  context.cancelCardAnimations();
  assert.equal(context.cardAnimations.size, 0);
  assert.equal(ghosts[0].removed, true);
  const updatedA = card("a", rect(60)), updatedC = card("c", rect(0));
  board.children = [updatedA, updatedC];
  animations.length = 0;
  context.animateCardChanges([
    { card: newA, rect: newA.rect, key: JSON.stringify(["scoreboard", "a"]), left: 10, top: 60 },
    { card: newC, rect: newC.rect, key: JSON.stringify(["scoreboard", "c"]), left: 10, top: 0 }
  ]);
  assert.equal(animations.length, 0);
});

test("吹き出しは再描画後も選択でき、引き出し線を維持する", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "matching-wave.html"), "utf8");
  const source = html.slice(html.indexOf("function createScoreCard("), html.indexOf("function draw()"));
  function node() {
    return {
      style: {}, children: [], attrs: {}, hidden: false,
      append(...items) { this.children.push(...items); },
      replaceChildren(...items) { this.children = items; },
      querySelector(selector) {
        const name = selector.slice(1);
        for (const child of this.children) {
          if (child.className === name) return child;
          const found = child.querySelector?.(selector);
          if (found) return found;
        }
        return null;
      },
      setAttribute(key, value) { this.attrs[key] = value; },
      cloneNode() { const clone = node(); clone.attrs = { ...this.attrs }; return clone; },
      addEventListener(type, fn) { this[type] = fn; },
      getBoundingClientRect() { return { left: 0, top: 0, bottom: 60, width: 400, height: 700 }; }
    };
  }
  const board = node(), svg = node(), overlay = node(), chart = node(), canvas = node();
  chart.clientWidth = 850; chart.scrollWidth = 850; chart.scrollLeft = 0; canvas.width = 1440; canvas.height = 700;
  const elements = { scoreboard: board, "search-results": node(), "score-connectors": svg,
    "score-connectors-overlay": overlay, "score-chart": chart, "viewer-status": node() };
  let selected = null, follow = null;
  const context = {
    $: id => elements[id], document: { createElement: node, createElementNS: node },
    window: { parent: { matchingWaveSelect: token => { selected = token; } } },
    viewerLinked: true, selectionMode: "byScore", scoreCardsSignature: "", scoreShopWidth: -1, running: true, active: true,
    state: null, current: 120,
    canvas, rankIndex: score => score.testRank ?? 0,
    RANKS: ["R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8", "P-A", "P-B", "P-C", "P-D", "P-E", "P-F", "P-G"],
    ViewerDomain: require("../0200_domain.js"), shortenShop: value => value,
    chooseConnectorAnchors: lines => lines.map(line => ({ x: line.left + 10, y: line.bottom })),
    fitScoreNames() {}, fitScoreShops() {}, fitScoreHeadings() {}, animateCardChanges() {}, followCardAnimations(fn) { follow = fn; }
  };
  vm.runInNewContext(html.slice(html.indexOf("function phasePosition("), html.indexOf("function layoutMarkers(")), context);
  vm.runInNewContext(html.slice(html.indexOf("function parseRp("), html.indexOf("function prepare(")), context);
  vm.runInNewContext(source, context);
  const markers = [{ score: { token: "1", identity: "player", rank: 1, name: "相手", shop: "店舗", value: 1, unique: true },
    item: { x: 100, y: 200, event: { record: { phase: { anchorAtMs: 100000, cycleSec: 30 } } } } }];
  context.showScoreboard(markers, [], new Set());
  const card = board.children[0];
  const info = card.children[0], heading = info.children[0];
  assert.equal(heading.className, "score-card-heading");
  assert.deepEqual(heading.children.map(child => child.className),
    ["score-card-number", "score-card-rank", "score-card-phase"]);
  assert.equal(heading.children[0].textContent, "1位");
  assert.equal(info.children.length, 4);
  assert.equal(card.querySelector(".score-card-rp").textContent, "RP：—");
  const pointCard = context.createScoreCard({ ...markers[0].score, point: "1234567" }, null);
  assert.equal(pointCard.querySelector(".score-card-rp").textContent, "RP：1,234,567");
  const zeroCard = context.createScoreCard({ ...markers[0].score, point: 0 }, null, true);
  assert.equal(zeroCard.querySelector(".score-card-rp").textContent, "RP：0");
  const invalidCard = context.createScoreCard({ ...markers[0].score, point: " " }, null);
  assert.equal(invalidCard.querySelector(".score-card-rp").textContent, "RP：—");
  assert.equal(invalidCard.style.backgroundColor, "#fff");
  context.showScoreboard(markers, [], new Set());
  assert.equal(board.children[0], card);
  assert.equal(svg.children.length, 2);
  const originalRect = card.getBoundingClientRect;
  const badgeX = Number(svg.children[1].children[0].attrs.cx);
  card.getBoundingClientRect = () => ({ left: 35, top: 20, bottom: 80, width: 400, height: 700 });
  follow();
  assert.equal(svg.children[0].attrs.x1, 45);
  assert.equal(svg.children[0].attrs.y1, 80);
  assert.equal(overlay.children[0].children[0].children[0].attrs.x, 35);
  assert.ok(Number(svg.children[1].children[0].attrs.cx) > badgeX);
  card.getBoundingClientRect = originalRect;
  assert.equal(card.querySelector(".score-card-phase").textContent, "Ph：1 －10秒");
  context.current = 135;
  context.showScoreboard(markers, [], new Set());
  assert.equal(card.querySelector(".score-card-phase").textContent, "Ph：1 ＋5秒");
  context.current = 165;
  context.showScoreboard(markers, [], new Set());
  assert.equal(card.querySelector(".score-card-phase").textContent, "Ph：2 ＋5秒");
  context.current = 135;
  card.click();
  assert.equal(selected, "1");
  context.showScoreboard(markers, [], new Set(["player"]));
  assert.match(board.children[0].className, /search-match/);
  assert.equal(svg.children.length, 3);
  board.children[0].click();
  assert.equal(selected, "1");
  context.showScoreboard(markers, [], new Set());
  assert.doesNotMatch(board.children[0].className, /search-match/);
  assert.equal(svg.children[0].attrs.stroke, "#2e7cff");
  assert.equal(svg.children[0].attrs["stroke-width"], "2.5");
  const second = { score: { ...markers[0].score, token: "2", identity: "other", rank: 2 },
    item: { x: 200, y: 300 } };
  context.showScoreboard([...markers, second], [], new Set(["player"]));
  assert.equal(svg.children[0].attrs.stroke, "#2e7cff");
  assert.equal(svg.children[1].attrs.stroke, "#fff");
  assert.equal(svg.children[1].attrs["stroke-width"], "9");
  assert.equal(svg.children[2].attrs.stroke, "#d21f2b");
  assert.equal(svg.children[2].attrs["stroke-width"], "5");
  assert.equal(board.children[1].querySelector(".score-card-phase").textContent, "Ph：不明");
  markers[0].score.pink = true;
  markers[0].item.event.record.pink = true;
  context.showScoreboard(markers, [], new Set());
  assert.equal(board.children[0].querySelector(".score-card-pink-tag").textContent, "★ Pink");
  assert.equal(svg.children[0].attrs.stroke, "#e83d87");
  assert.equal(svg.children[0].attrs["stroke-width"], "2.5");
  assert.equal(overlay.children[1].children[0].attrs.stroke, "#e83d87");
  context.showScoreboard(markers, [], new Set(["player"]));
  assert.equal(svg.children[0].attrs.stroke, "#fff");
  assert.equal(svg.children[1].attrs.stroke, "#e83d87");
  assert.equal(svg.children[1].attrs["stroke-width"], "5");
  context.state = { identityRecords: new Map([["player", markers[0].item.event.record]]) };
  context.showScoreboard([{ score: markers[0].score, item: null }], [], new Set());
  assert.equal(board.children[0].querySelector(".score-card-phase").textContent, "Ph：1 ＋5秒");
  context.showScoreboard([{ score: { ...markers[0].score, unique: false }, item: null }], [], new Set());
  assert.equal(board.children[0].querySelector(".score-card-phase").textContent, "Ph：不明");
  const outsideWave = { ...markers[0].score, wavePhase: { anchorAtMs: 100000, cycleSec: 30, anchorType: "last-update" } };
  context.state = { identityRecords: new Map() };
  context.showScoreboard([{ score: outsideWave, item: null }], [], new Set());
  assert.equal(board.children[0].querySelector(".score-card-phase").textContent, "Ph：1 ＋5秒");
  outsideWave.wavePhase = { anchorAtMs: null, cycleSec: 30, anchorType: "unavailable" };
  context.showScoreboard([{ score: outsideWave, item: null }], [], new Set());
  assert.equal(board.children[0].querySelector(".score-card-phase").textContent, "Ph：不明");
  outsideWave.wavePhase = { anchorAtMs: 200000, cycleSec: 30, anchorType: "last-update" };
  context.showScoreboard([{ score: outsideWave, item: null }], [], new Set());
  assert.equal(board.children[0].querySelector(".score-card-phase").textContent, "Ph：不明");
  for (const [rank, rows] of [[3, ["★★★★"]], [4, ["★★★★", "★"]], [5, ["★★★★", "★★"]], [7, ["★★★★", "★★★★"]]]) {
    const ruby = context.createScoreCard({ ...markers[0].score, testRank: rank }, markers[0].item, true);
    const rubyRank = ruby.querySelector(".score-card-rank");
    assert.equal(rubyRank.children[0].src, context.ViewerDomain.RANKS[rank].icon);
    assert.deepEqual(rubyRank.children[1].children.map(child => child.textContent), rows);
  }
  const pride = context.createScoreCard({ ...markers[0].score, testRank: 14, pridePoint: 150000 }, markers[0].item, true);
  const prideRank = pride.querySelector(".score-card-rank");
  assert.equal(prideRank.children[0].src, context.ViewerDomain.RANKS[14].icon);
  assert.equal(prideRank.children[1].children[0].textContent, "150,000");
  assert.match(prideRank.children[1].className, /score-card-pride/);
  assert.equal(pride.children.length, 1);
  const updatedScore = { ...markers[0].score, pink: false, point: 499 };
  context.showScoreboard([{ score: updatedScore, item: null }], [], new Set());
  assert.equal(board.children[0].querySelector(".score-card-rp").textContent, "RP：499");
  updatedScore.point = 500;
  context.showScoreboard([{ score: updatedScore, item: null }], [], new Set());
  assert.equal(board.children[0].querySelector(".score-card-rp").textContent, "RP：500");
});
