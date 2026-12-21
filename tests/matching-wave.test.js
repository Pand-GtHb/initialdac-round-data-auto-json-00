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
      setAttribute(key, value) { this.attrs[key] = value; },
      hasAttribute(key) { return Object.hasOwn(this.attrs, key); },
      contains() { return false; }
    };
  }
  const player = { name: "相手", shopname: "店舗", area: "13", starCnt: 6, pink: true, score: 2,
    updateDate: "2026/12/21 11:59:00" };
  const state = {
    generatedAt: "2026/12/21 12:00:00", all: [player], scoringConfig: { phase: {} }, pinkTargets: {},
    phaseAdjust: { yellow: 7, pink: -5 },
    recordCandidates: [], recordOverrideKeys: new Set(),
    matchingScoredAll: [], matchingList: [], currentView: "matching", monitorTimer: 1,
    matchingContext: { mode: "preview", clickedAtMs: Date.now(), evaluationTimeMs: Date.now() }
  };
  let sent = null, snapshot = null, tick, observe, starts = 0, theme = null;
  const graph = {
    waveRevision: 0,
    setWaveVisible() {},
    setWaveTheme(value) { theme = value; },
    acceptViewerSnapshot(value) { snapshot = value; return true; }
  };
  element("waveFrame").contentWindow = graph;
  const app = {
    State: state, STATE: { MATCHING: "matching" },
    isCopiedPlayer: p => p.pink, getAreaDisplayName: area => area === "13" ? "東京都" : area,
    recordPopulation: () => [...state.all, ...state.recordCandidates],
    parseDateJST: value => value ? new Date(value.replaceAll("/", "-") + "+09:00") : null,
    getCandidateTimingLog: () => ({ phaseAnchorAtMs: 1797818400000, cycleSec: 340, phaseAnchorType: "pink-last-match" }),
    calcYellowCycle: () => 352, calcPinkCycle: () => 340,
    sendWaveCandidate(p) { sent = p; return true; },
    showMatchingCandidates() {
      starts++;
      state.monitorTimer = 1;
      state.matchingScoredAll = [player];
      state.matchingList = [player];
      state.matchingContext = { mode: "preview", clickedAtMs: Date.now(), evaluationTimeMs: Date.now() };
    }
  };
  const window = { ViewerApp: app, ViewerMatching: { getCandidateSelectionScore: p => p.score } };
  const document = {
    hidden: false, documentElement: { dataset: {} }, body: { classList: { toggle() {} } },
    getElementById: element,
    addEventListener(type, fn) { listeners[type] = fn; }
  };
  const context = {
    window, document, console, Date, Map, Set,
    setInterval(fn) { tick = fn; },
    IntersectionObserver: class { constructor(fn) { observe = fn; } observe() {} },
    ResizeObserver: class { observe() {} disconnect() {} }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "0900_matching_wave.js"), "utf8"), context);
  window.setMatchingWaveDisplay("wave");
  observe([{ isIntersecting: true }]);
  state.matchingScoredAll = [player];
  state.matchingList = [player];
  state.matchingContext = { mode: "preview", clickedAtMs: Date.now(), evaluationTimeMs: Date.now() };
  tick();
  return { state, player, window, listeners, element, tick, snapshot: () => snapshot, sent: () => sent,
    starts: () => starts, theme: () => theme };
}

test("WAVING starts a stopped MONITOR, reuses an active one and rejects unavailable data", () => {
  const bridge = createBridge();
  bridge.state.monitorTimer = null;
  bridge.window.matchingWaveStart();
  assert.equal(bridge.starts(), 1);
  assert.equal(bridge.snapshot().scores.byScore[0].name, "相手");
  bridge.window.matchingWaveStart();
  assert.equal(bridge.starts(), 1);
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

test("MWの連携成功表示は隠し、停止や読み込み待ちは表示する", () => {
  const bridge = createBridge();
  const status = bridge.element("waveBridgeStatus");
  assert.equal(status.hidden, true);
  bridge.state.monitorTimer = null;
  bridge.tick();
  assert.equal(status.hidden, false);
  assert.match(status.textContent, /MONITORが停止中/);
  bridge.state.scoringConfig = null;
  bridge.tick();
  assert.equal(status.hidden, false);
  assert.match(status.textContent, /読み込みを待っています/);
  bridge.state.scoringConfig = { phase: {} };
  bridge.state.generatedAt = "invalid";
  bridge.tick();
  assert.equal(status.hidden, false);
  assert.match(status.textContent, /連携エラー/);
});

test("WAVE候補は元のViewer候補を送信し、更新後の古い吹き出しは拒否する", () => {
  const bridge = createBridge();
  const score = bridge.snapshot().scores.byScore[0];
  assert.equal(score.area, "東京都");
  assert.equal(score.pink, true);
  assert.equal(bridge.snapshot().dataset, null);
  bridge.window.matchingWaveSelect(score.token);
  assert.equal(bridge.sent(), bridge.player);
  bridge.state.matchingContext = { ...bridge.state.matchingContext };
  assert.throws(() => bridge.window.matchingWaveSelect(score.token), /候補が更新された/);
});

test("学習済み周期やPinkの基点をViewerから読み取り、変更後は再評価を待つ", () => {
  const bridge = createBridge();
  bridge.state.phaseAdjust.pink = 3;
  bridge.tick();
  const updated = bridge.snapshot();
  assert.equal(updated.dataset.records[0].wavePhase.cycleSec, 340);
  assert.equal(updated.dataset.records[0].wavePhase.anchorType, "pink-last-match");
  assert.equal(updated.scores, null);
});

test("Pink対象が変わると同じ評価中でも波を更新して次の評価を待つ", () => {
  const bridge = createBridge();
  assert.ok(bridge.snapshot().scores);
  bridge.state.pinkTargets.player = { lastMatch: 123 };
  bridge.tick();
  assert.ok(bridge.snapshot().dataset);
  assert.equal(bridge.snapshot().scores, null);
});

test("設定変更とMONITOR停止後は候補を送信しない", () => {
  const bridge = createBridge();
  const score = bridge.snapshot().scores.predicted[0];
  bridge.listeners.change({ target: {} });
  assert.throws(() => bridge.window.matchingWaveSelect(score.token), /候補が更新された/);
  bridge.state.matchingScoredAll = [bridge.player];
  bridge.state.matchingContext = { ...bridge.state.matchingContext };
  bridge.tick();
  const next = bridge.snapshot().scores.predicted[0];
  bridge.state.monitorTimer = null;
  assert.throws(() => bridge.window.matchingWaveSelect(next.token), /MONITORが停止/);
  assert.equal(bridge.sent(), null);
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
    { ...base, name: "Yellow", wavePhase: { anchorAtMs: millis("2026/12/21 11:58:00"),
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
  assert.equal(data.excluded.phase, 1);
  assert.equal(data.excluded.old, 1);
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
    Date: { now: () => 100000 }, current: 100, selectionMode: "byScore",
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

test("吹き出しは再描画後も選択でき、引き出し線を維持する", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "matching-wave.html"), "utf8");
  const source = html.slice(html.indexOf("function showScoreboard("), html.indexOf("function draw()"));
  function node() {
    return {
      style: {}, children: [], attrs: {}, hidden: false,
      append(...items) { this.children.push(...items); },
      replaceChildren(...items) { this.children = items; },
      setAttribute(key, value) { this.attrs[key] = value; },
      addEventListener(type, fn) { this[type] = fn; },
      getBoundingClientRect() { return { left: 0, top: 0, bottom: 60, width: 400, height: 700 }; }
    };
  }
  const board = node(), svg = node(), chart = node(), canvas = node();
  chart.clientWidth = 850; chart.scrollWidth = 850; chart.scrollLeft = 0; canvas.width = 1440; canvas.height = 700;
  const elements = { scoreboard: board, "score-connectors": svg, "score-chart": chart, "viewer-status": node() };
  let selected = null;
  const context = {
    $: id => elements[id], document: { createElement: node, createElementNS: node },
    window: { parent: { matchingWaveSelect: token => { selected = token; } } },
    viewerLinked: true, selectionMode: "byScore", scoreCardsSignature: "", scoreShopWidth: -1, running: true, active: true,
    canvas, rankIndex: () => 0, RANKS: ["R1"], shortenShop: value => value,
    chooseConnectorAnchors: lines => lines.map(line => ({ x: line.left + 10, y: line.bottom })),
    fitScoreShops() {}
  };
  vm.runInNewContext(source, context);
  const markers = [{ score: { token: "1", rank: 1, name: "相手", shop: "店舗", value: 1 },
    item: { x: 100, y: 200 } }];
  context.showScoreboard(markers);
  const card = board.children[0];
  context.showScoreboard(markers);
  assert.equal(board.children[0], card);
  assert.equal(svg.children.length, 2);
  card.click();
  assert.equal(selected, "1");
});
