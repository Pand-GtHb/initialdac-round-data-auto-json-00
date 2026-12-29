const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const M = require("../record-poc/model.js");
const C = require("../record-poc/catalog.js");

test("RecorderのCLEARは検索文字を消し、Viewerへ空文字を同期する", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "record-poc", "app.js"), "utf8");
  const start = source.indexOf('  $("viewerSearch").addEventListener("input"');
  const end = source.indexOf('  $("viewerRank").addEventListener("change"', start);
  assert.ok(start >= 0 && end > start);
  const messages = [];
  let clear, focused = false;
  const input = {
    value: "桜吹雪夜空夢",
    addEventListener(_type, handler) { this.oninput = handler; },
    dispatchEvent() { this.oninput({ target: this }); },
    focus() { focused = true; }
  };
  const context = vm.createContext({
    Event: class { constructor(type) { this.type = type; } },
    $: id => id === "viewerSearch" ? input : { addEventListener: (_type, handler) => { clear = handler; } },
    updateViewerToolbar: (field, value) => messages.push({ field, value })
  });
  vm.runInContext(source.slice(start, end), context);
  clear();
  assert.equal(input.value, "");
  assert.deepEqual(messages, [{ field: "search", value: "" }]);
  assert.equal(focused, true);
});

test("round course names link to official pages only when a link is present", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "record-poc", "app.js"), "utf8");
  const start = source.indexOf("  function renderRoundCourses() {");
  const end = source.indexOf("  function renderOpponentTeams()", start);
  assert.ok(start >= 0 && end > start);
  function node(tag) {
    return {
      tag, children: [], attributes: {}, textContent: "",
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      setAttribute(key, value) { this.attributes[key] = value; },
      createTBody() { const body = node("tbody"); this.append(body); return body; },
      insertRow() { const row = node("tr"); this.append(row); return row; },
      insertCell() { const cell = node("td"); this.append(cell); return cell; }
    };
  }
  const target = node("div"), selector = { value: "round" };
  const courses = [
    { id: "a", label: "秋名：下り", officialUrl: "https://initiald.sega.jp/inidac/course/#/12" },
    { id: "b", label: "秋名：上り" }
  ];
  const context = vm.createContext({
    C,
    state: { settings: { catalog: { common: { courses, rounds: [{
      id: "round", startDate: "2026-01-01", endDate: "2026-01-31", courseIds: ["a", "b"]
    }] } } } },
    $: id => id === "roundSelector" ? selector : target,
    document: { createElement: node, createTextNode: text => ({ text }) }
  });
  vm.runInContext(source.slice(start, end), context);
  context.renderRoundCourses();
  const cells = target.children[1].children[0].children[0].children;
  const link = cells[0].children[0];
  assert.equal(link.tag, "a");
  assert.equal(link.textContent, "秋名：下");
  assert.equal(link.href, courses[0].officialUrl);
  assert.equal(link.target, "_blank");
  assert.equal(link.rel, "noopener noreferrer");
  assert.equal(cells[1].textContent, "秋名：上");
  assert.deepEqual(cells[1].children, []);
});

test("Viewer snapshots signal card switches without sending card names", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "record-poc", "app.js"), "utf8");
  const start = source.indexOf("  function sendViewerSnapshot(snapshot,");
  const end = source.indexOf("  function loadViewer()", start);
  assert.ok(start >= 0 && end > start);
  const messages = [];
  const context = vm.createContext({
    viewerReady: true, viewerCard: null, viewerSyncId: 0, viewerSyncTimer: null, resetComplete: false,
    viewerSnapshotCache: null, maintenance: { version: "013-b" },
    M: { viewerSnapshotDetails: () => ({ payload: { myRankKey: "R6", matches: [] } }) },
    postViewer: message => messages.push(message),
    clearTimeout() {}, setTimeout: () => 1, scheduleViewerDay() {}
  });
  vm.runInContext(source.slice(start, end), context);
  const snapshot = card => ({ records: [], draft: { values: { card } }, settings: { shopAliases: {} } });
  context.sendViewerSnapshot(snapshot("架空カードA"));
  context.sendViewerSnapshot(snapshot("架空カードA"));
  context.sendViewerSnapshot(snapshot("架空カードB"));
  assert.deepEqual(messages.map(message => message.cardChanged), [false, false, true]);
  assert.ok(messages.every(message => message.recorderVersion === "V013-b"));
  assert.ok(messages.every(message => !JSON.stringify(message).includes("架空カード")));
});

test("draft-only Viewer sync reuses history until a time boundary or another write", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "record-poc", "app.js"), "utf8");
  const start = source.indexOf("  function sendViewerSnapshot(snapshot,");
  const end = source.indexOf("  function loadViewer()", start);
  assert.ok(start >= 0 && end > start);
  let now = Date.parse("2026-12-07T02:00:00+09:00"), builds = 0;
  const future = { ...record({ opponent: "", homeShop: "", battleArea: "東京都", date: "2026-12-07" }),
    opponentConfirmedAt: "2026-12-07T03:00:00+09:00" };
  // A named record is needed for an exact, confirmed time.
  future.values.opponent = "相手";
  future.values.homeShop = "旧店";
  const state = { records: [future], draft: { values: { myRank: "ルビー", myStars: "★★★★", card: "A" } },
    settings: { shopAliases: { "旧店": "新店" } } };
  const messages = [];
  const context = vm.createContext({
    viewerReady: true, viewerCard: null, viewerSyncId: 0, viewerSyncTimer: null, resetComplete: false,
    viewerSnapshotCache: null, maintenance: { version: "013-b" }, Date: { now: () => now },
    M: { ...M, viewerSnapshotDetails(...args) { builds++; return M.viewerSnapshotDetails(...args); } },
    postViewer: message => messages.push(message),
    clearTimeout() {}, setTimeout: () => 1, scheduleViewerDay() {}
  });
  vm.runInContext(source.slice(start, end), context);
  const send = (snapshot, token) => {
    context.sendViewerSnapshot(structuredClone(snapshot), token);
    assert.deepEqual(JSON.parse(JSON.stringify(messages.at(-1).payload)),
      M.viewerSnapshot(snapshot.records, snapshot.draft.values, snapshot.settings.shopAliases, now));
  };
  send(state, state);
  state.draft.values.myStars = "★★★★★";
  send(state, state);
  assert.equal(builds, 1);
  assert.equal(messages.at(-1).payload.myRankKey, "R5");
  now = Date.parse("2026-12-07T03:00:00+09:00");
  send(state, state);
  assert.equal(builds, 2);
  assert.equal(messages.at(-1).payload.areaMatches.length, 1);
  now = Date.parse("2026-12-07T02:30:00+09:00");
  send(state, state);
  assert.equal(builds, 3);
  assert.equal(messages.at(-1).payload.areaMatches.length, 0);
  const changed = structuredClone(state);
  changed.settings.shopAliases["旧店"] = "別店";
  send(changed, null);
  send(state, state);
  assert.equal(builds, 5);
  now = Date.parse("2026-12-07T04:00:00+09:00");
  send(state, state);
  assert.equal(builds, 6);
  assert.equal(messages.at(-1).payload.day, "2026-12-07");
});

test("queued writes never reuse a snapshot from a different saved state", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "record-poc", "app.js"), "utf8");
  const persist = source.slice(source.indexOf("  function persist("), source.indexOf("  function autosave()"));
  const send = source.slice(source.indexOf("  function sendViewerSnapshot(snapshot,"),
    source.indexOf("  function loadViewer()"));
  let state = { records: [record({ opponent: "旧", battleArea: "東京都", date: "2026-12-07" })],
    draft: { values: { myRank: "ルビー", myStars: "★★★★", card: "A" } }, settings: { shopAliases: {} } };
  const next = structuredClone(state);
  next.records[0].values.opponent = "新";
  const messages = [];
  const context = vm.createContext({
    state, structuredClone, Promise, db: {}, revision: 0, pending: 0, failure: null,
    queue: Promise.resolve(), resetComplete: false, viewerReady: true, viewerCard: null,
    viewerSyncId: 0, viewerSyncTimer: null, viewerSnapshotCache: null,
    Date: { now: () => Date.parse("2026-12-07T02:00:00+09:00") },
    M, S: { write: async (_db, _snapshot, revision) => revision + 1 },
    maintenance: { version: "013-b" }, persistenceStatus() {}, reportPersistenceFailure(error) { throw error; },
    postViewer: message => messages.push(message), clearTimeout() {}, setTimeout: () => 1, scheduleViewerDay() {}
  });
  vm.runInContext(persist + send, context);
  const writes = [
    context.persist(undefined, true),
    context.persist(next),
    context.persist(undefined, true)
  ];
  context.state = next;
  writes.push(context.persist(undefined, true));
  await Promise.all(writes);
  assert.deepEqual(messages.map(message => message.payload.matches[0].name), ["旧", "新", "旧", "新"]);
});

function viewerPasteFixture(values, confirmation) {
  const source = fs.readFileSync(path.join(__dirname, "..", "record-poc", "app.js"), "utf8");
  const start = source.indexOf("  async function applyPastedText(");
  const end = source.indexOf('  $("entryForm").onsubmit', start);
  assert.ok(start >= 0 && end > start);
  const elements = new Map();
  const writes = [];
  let confirmations = 0;
  const state = {
    draft: M.newDraft(), paste: "", playerSearch: "", records: [],
    settings: { shopAliases: {} }
  };
  Object.assign(state.draft.values, values);
  const context = vm.createContext({
    M, state, structuredClone, Date,
    $: id => {
      if (!elements.has(id)) elements.set(id, { textContent: "" });
      return elements.get(id);
    },
    persist: async next => { writes.push(structuredClone(next || context.state)); },
    confirmViewerDraft: async () => { confirmations++; return confirmation; },
    confirmDraftReplacement: () => true,
    updateSaveWarning() {}, rememberDraftApplication() {}, renderDraft() {}, renderSuggestions() {}
  });
  vm.runInContext(source.slice(start, end), context);
  return { context, writes, confirmations: () => confirmations };
}

test("Viewer replacement cancellation preserves unsaved draft and pending text", async () => {
  for (const text of ["新しい相手", "★★★★\t新しい相手\t東京都\t新しい店"]) {
    const f = viewerPasteFixture({ opponent: "前の相手" }, false);
    const before = structuredClone(f.context.state);
    assert.equal(await f.context.applyPastedText(text, new Date(), "request"), false);
    assert.equal(f.confirmations(), 1);
    assert.deepEqual(f.context.state, before);
    assert.equal(f.writes.length, 0);
  }
  const pending = viewerPasteFixture({}, false);
  pending.context.state.paste = "未処理の貼付";
  pending.context.state.playerSearch = "検索途中";
  const before = structuredClone(pending.context.state);
  assert.equal(await pending.context.applyPastedText("新しい相手", new Date(), "request"), false);
  assert.deepEqual(pending.context.state, before);
  assert.equal(pending.writes.length, 0);
});

test("Viewer confirmation requires a compatible acknowledgement before showing the prompt", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "record-poc", "app.js"), "utf8");
  const start = source.indexOf("  async function confirmViewerDraft(");
  const end = source.indexOf("  function scheduleViewerDay(", start);
  assert.ok(start >= 0 && end > start);
  const messages = [];
  let timeout, prompts = 0;
  const context = vm.createContext({
    viewerConfirmation: null,
    setTimeout: callback => { timeout = callback; return 1; },
    clearTimeout() {},
    postViewer: message => messages.push(message),
    confirm: () => { prompts++; return false; }
  });
  vm.runInContext(source.slice(start, end), context);
  const declined = context.confirmViewerDraft("supported");
  assert.equal(messages[0].type, "confirm-wait");
  assert.equal(prompts, 0);
  context.viewerConfirmation.resolve(true);
  assert.equal(await declined, false);
  assert.equal(prompts, 1);
  assert.equal(messages[1].type, "confirm-done");
  assert.equal(context.viewerConfirmation, null);
  const incompatible = context.confirmViewerDraft("old-viewer");
  timeout();
  await assert.rejects(incompatible, /Viewerを最新版に更新/);
  assert.equal(prompts, 1);
  assert.equal(context.viewerConfirmation, null);
});

test("Viewer replacement prompt follows navigation to the battle entry section", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "record-poc", "app.js"), "utf8");
  const start = source.indexOf('  window.addEventListener("message", event => {');
  const end = source.indexOf('  document.addEventListener("visibilitychange"', start);
  assert.ok(start >= 0 && end > start);
  const actions = [];
  const frameWindow = {};
  let onMessage, operation;
  const context = vm.createContext({
    viewerOrigin: "https://viewer.example",
    viewerChannel: "viewer-channel",
    busy: false,
    resetComplete: false,
    state: {},
    window: {
      addEventListener: (type, callback) => { if (type === "message") onMessage = callback; },
      scrollTo: () => actions.push("scroll")
    },
    document: { addEventListener() {} },
    $: id => id === "viewerFrame" ? { contentWindow: frameWindow } : { textContent: "" },
    run: callback => { operation = callback(); return operation; },
    showTab: tab => actions.push(`tab:${tab}`),
    showSection: (tab, section) => actions.push(`section:${tab}:${section}`),
    applyPastedText: async () => { actions.push("prompt"); return false; },
    postViewer: message => actions.push(message.type)
  });
  vm.runInContext(source.slice(start, end), context);
  onMessage({
    origin: "https://viewer.example",
    source: frameWindow,
    data: { channel: "viewer-channel", type: "apply", id: "request", text: "新しい相手" }
  });
  await operation;
  assert.deepEqual(actions.slice(0, 4), [
    "tab:entry", "section:entry:battle", "scroll", "prompt"
  ]);
});

test("Viewer and MW subtabs share the Viewer frame and restore the selected mode", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "record-poc", "app.js"), "utf8");
  const start = source.indexOf("  function showTab(id) {");
  const end = source.indexOf("  function displayStars(", start);
  const messages = [];
  const navigation = { dataset: {}, children: [], replaceChildren(...buttons) { this.children = buttons; } };
  const elements = {
    viewer: { hidden: true },
    viewerToolbar: { hidden: true },
    entry: { hidden: false, querySelectorAll: () => [] },
    subtabs: navigation,
    viewerFrame: { hasAttribute: () => true }
  };
  const context = vm.createContext({
    sectionTabs: { viewer: [["viewer", "１．Viewer"], ["wave", "２．MATCHING WAVE"]],
      entry: [["round", "１．ラウンド情報"]] },
    selectedSections: { viewer: "viewer", entry: "round" },
    activeTab: "entry", viewerReady: true, state: null,
    $: id => elements[id],
    postViewer: message => messages.push(message.mode),
    document: {
      querySelectorAll: () => [],
      createElement: () => ({ dataset: {}, setAttribute(key, value) { this[key] = value; } })
    }
  });
  vm.runInContext(source.slice(start, end), context);
  context.showTab("viewer");
  assert.equal(elements.viewerToolbar.hidden, false);
  assert.equal(navigation.children[0]["aria-pressed"], "true");
  navigation.children[1].onclick();
  assert.equal(navigation.children[1]["aria-pressed"], "true");
  context.showTab("entry");
  assert.equal(elements.viewerToolbar.hidden, true);
  context.showTab("viewer");
  assert.equal(navigation.children[1]["aria-pressed"], "true");
  assert.equal(elements.viewer.hidden, false);
  assert.deepEqual(messages, ["viewer", "wave", "wave"]);
});

test("Viewer replacement applies only after confirmation and skips confirmation for an empty draft", async () => {
  const text = "★★★★\t新しい相手\t東京都\t新しい店";
  const active = viewerPasteFixture({ opponent: "前の相手", note: "未保存のメモ" }, true);
  assert.equal(await active.context.applyPastedText(text, new Date(), "request"), true);
  assert.equal(active.confirmations(), 1);
  assert.equal(active.context.state.draft.values.opponent, "新しい相手");
  assert.equal(active.context.state.draft.values.note, "");
  const empty = viewerPasteFixture({ card: "A", myRank: "ルビー", opponentRank: "ルビー" }, false);
  assert.equal(await empty.context.applyPastedText(text, new Date(), "request"), true);
  assert.equal(empty.confirmations(), 0);
  assert.equal(empty.context.state.draft.values.opponent, "新しい相手");
});

test("Viewer phase evidence is attached to the draft only after accepted application and is undoable", async () => {
  const startedAt = new Date("2026-12-07T12:00:00+09:00");
  const evidence = { requestId: "request", name: "相手", shop: "所属店",
    evaluatedAt: startedAt.getTime() - 1000, lastUpdateAt: startedAt.getTime() - 690000 };
  const fixture = viewerPasteFixture({}, true);
  const before = structuredClone(fixture.context.state.draft);
  const applied = await fixture.context.applyPastedText("★★★★\t相手\t東京都\t所属店", startedAt, "request", evidence);
  assert.equal(applied, true);
  const after = fixture.context.state.draft;
  assert.deepEqual(after.phaseEvidence, evidence);
  assert.equal(M.undoDraftApplication(after, before, after).draft.phaseEvidence, undefined);
  await fixture.context.applyPastedText("★★★★\t相手\t東京都\t所属店", startedAt, null);
  assert.equal(fixture.context.state.draft.phaseEvidence, undefined);
});

test("Viewer snapshot includes only identifiable saved matches in the current JST game day", () => {
  const saved = (name, date, time, card, extra = {}) => ({
    ...record({ opponent: name, homeShop: "旧店", battleArea: "東京都", date, card,
      opponentRank: "PRIDE", opponentStars: "500", note: "not sent", ...extra }),
    ...(time ? { opponentConfirmedAt: time } : {})
  });
  const records = [
    saved("前日", "2026-12-06", "2026-12-06T03:59:59+09:00", "A"),
    saved("開始", "2026-12-06", "2026-12-06T04:00:00+09:00", "A"),
    saved("別カード", "2026-12-07", "2026-12-07T01:00:00+09:00", "B"),
    saved("時刻なし", "2026-12-07", null, "B"),
    saved("未来", "2026-12-07", "2026-12-07T03:00:00+09:00", "A"),
    saved("不明", "2026-12-07", null, "A", { homeShop: "" })
  ];
  const snapshot = M.viewerSnapshot(records, { card: "非公開カード名", myRank: "ルビー", myStars: "★★★★" },
    { "旧店": "新店" }, Date.parse("2026-12-07T02:00:00+09:00"));
  assert.equal(snapshot.day, "2026-12-06");
  assert.equal(snapshot.myRankKey, "R4");
  assert.deepEqual(Object.keys(snapshot), ["day", "myRankKey", "matches", "areaMatches", "phaseLearning"]);
  assert.deepEqual(snapshot.matches.map(item => item.name), ["開始", "別カード", "時刻なし", "不明"]);
  assert.deepEqual(snapshot.matches[0], {
    name: "開始", shop: "新店", rank: "PRIDE", rankKey: "P_C", pridePoint: "500", area: "東京都",
    at: Date.parse("2026-12-06T04:00:00+09:00")
  });
  assert.equal(snapshot.matches[2].at, Date.parse("2026-12-07T00:00:00+09:00"));
  assert.deepEqual(M.viewerSnapshot(records, { myRank: "", myStars: "" }, {},
    Date.parse("2026-12-07T04:00:00+09:00")).matches, []);
  assert.equal(M.viewerSnapshot([], { myRank: "PRIDE", myStars: "500" }, {},
    Date.parse("2026-12-07T02:00:00+09:00")).myRankKey, null);
});

test("Viewer snapshot sends unidentified matches only as area samples on the current game day", () => {
  const saved = (name, area, date, time, id) => ({
    ...record({ opponent: name, homeShop: "所属店", battleArea: area, date }),
    ...(time ? { opponentConfirmedAt: time } : {}), ...(id ? { id } : {})
  });
  const records = [
    saved("", "東京都", "2026-12-06", "2026-12-06T03:59:59+09:00"),
    saved("", "東京都", "2026-12-06", "2026-12-06T04:00:00+09:00"),
    saved("相手不明 (Data_No. 818)", "東京都", "2026-12-07", null, "excel-datano:818"),
    saved("相手", "大阪府", "2026-12-07", "2026-12-07T01:00:00+09:00"),
    saved("相手", "大阪府", "2026-12-07", "2026-12-07T01:01:00+09:00"),
    saved("", "東京都", "2026-12-07", "2026-12-07T03:00:00+09:00"),
    saved("", "", "2026-12-07", null),
    saved("", "東京都", "", null)
  ];
  const snapshot = M.viewerSnapshot(records, { myRank: "", myStars: "" }, {},
    Date.parse("2026-12-07T02:00:00+09:00"));
  assert.deepEqual(snapshot.areaMatches, [
    { area: "東京都", at: Date.parse("2026-12-06T04:00:00+09:00") },
    { area: "東京都", at: Date.parse("2026-12-07T00:00:00+09:00") },
    { area: "大阪府", at: Date.parse("2026-12-07T01:00:00+09:00") },
    { area: "大阪府", at: Date.parse("2026-12-07T01:01:00+09:00") }
  ]);
  assert.deepEqual(snapshot.matches.map(item => item.name), ["相手", "相手"]);
  assert.deepEqual(snapshot.phaseLearning, { yellow: [], pink: [] });
  const nextDay = M.viewerSnapshot(records, { myRank: "", myStars: "" }, {},
    Date.parse("2026-12-07T04:00:00+09:00"));
  assert.deepEqual(nextDay.areaMatches, []);
});

test("Viewer ranks follow the existing PRIDE bands", () => {
  assert.equal(M.viewerRankKey("PRIDE", "99"), "P_A");
  assert.equal(M.viewerRankKey("PRIDE", "100"), "P_B");
  assert.equal(M.viewerRankKey("PRIDE", "50000"), "P_G");
  assert.equal(M.viewerRankKey("PRIDE", "99.5"), null);
  assert.equal(M.viewerRankKey("PRIDE", "1e3"), null);
  assert.equal(M.viewerRankKey("ルビー", "★★★★ ★★★★"), "R8");
  assert.equal(M.viewerRankKey("ルビー", ""), null);
});

test("Viewer snapshot identifies saved players by name and home shop together", () => {
  const saved = (name, shop, id, status) => ({
    ...record({ opponent: name, homeShop: shop, date: "2026-12-07" }),
    id, status, opponentConfirmedAt: "2026-12-07T12:00:00+09:00"
  });
  const records = [
    saved("同名", "店舗Ａ", "excel-datano:1", "confirmed"),
    saved("同名", "店舗Ｂ", "app-record", "pending"),
    saved("名前のみ", "  ", "app-no-shop", "pending"),
    saved("  ", "店舗Ｃ", "app-no-name", "pending")
  ];
  const snapshot = M.viewerSnapshot(records, { myRank: "", myStars: "" }, {},
    Date.parse("2026-12-07T13:00:00+09:00"));
  assert.deepEqual(snapshot.matches.map(({ name, shop }) => [name, shop]),
    [["同名", "店舗Ａ"], ["同名", "店舗Ｂ"], ["名前のみ", ""]]);
});

test("Viewer snapshot excludes Excel-generated unknown-player placeholders", () => {
  const placeholder = {
    ...record({ opponent: "相手不明 (Data_No. 818)", homeShop: "所属店", battleArea: "東京都", date: "2026-12-07" }),
    id: "excel-datano:818"
  };
  const named = { ...placeholder, id: "excel-datano:819" };
  const appRecord = { ...placeholder, id: "app-record" };
  const records = [placeholder, named, appRecord];
  const before = structuredClone(records);
  const snapshot = M.viewerSnapshot(records, { myRank: "", myStars: "" }, {},
    Date.parse("2026-12-07T02:00:00+09:00"));
  assert.deepEqual(snapshot.matches.map(item => item.name),
    ["相手不明 (Data_No. 818)", "相手不明 (Data_No. 818)"]);
  assert.deepEqual(records, before);
});

test("undoing an applied player restores untouched fields while preserving later edits", () => {
  const before = { ...record({ opponent: "前の相手", homeShop: "前の店", note: "前のメモ" }),
    opponentConfirmedAt: "2026-12-07T10:00:00+09:00" };
  const after = structuredClone(before);
  Object.assign(after.values, { opponent: "新しい相手", homeShop: "新しい店", note: "" });
  after.opponentConfirmedAt = "2026-12-07T11:00:00+09:00";
  after.opponentTimeMode = "input";
  const current = structuredClone(after);
  current.values.note = "反映後のメモ";
  const result = M.undoDraftApplication(current, before, after);
  assert.equal(result.draft.values.opponent, "前の相手");
  assert.equal(result.draft.values.homeShop, "前の店");
  assert.equal(result.draft.values.note, "反映後のメモ");
  assert.equal(result.draft.opponentConfirmedAt, before.opponentConfirmedAt);
  assert.equal(result.draft.opponentTimeMode, undefined);
  assert.equal(current.values.opponent, "新しい相手");
  const editedAndReverted = M.undoDraftApplication(after, before, after, ["note"]);
  assert.equal(editedAndReverted.draft.values.note, "");
});

test("undo preserves a subsequently edited identity and its time metadata", () => {
  const before = record({ opponent: "前の相手", homeShop: "前の店", normalizedName: "前" });
  const after = structuredClone(before);
  Object.assign(after.values, { opponent: "新しい相手", homeShop: "新しい店", normalizedName: "新" });
  after.opponentConfirmedAt = "2026-12-07T11:00:00+09:00";
  const current = structuredClone(after);
  Object.assign(current.values, { opponent: "手入力", normalizedName: "手入力" });
  const result = M.undoDraftApplication(current, before, after);
  assert.equal(result.draft.values.opponent, "手入力");
  assert.equal(result.draft.values.normalizedName, "手入力");
  assert.equal(result.draft.opponentConfirmedAt, after.opponentConfirmedAt);
  assert.throws(() => M.undoDraftApplication({ ...current, id: "another" }, before, after), /下書き/);
});

test("Viewer snapshot does not substitute edit times for missing or mismatched match times", () => {
  const original = {
    ...record({ opponent: "相手", homeShop: "所属店", date: "2026-12-07", battleArea: "大阪府" }),
    opponentConfirmedAt: "2026-12-06T23:59:00+09:00",
    updatedAt: "2026-12-07T02:30:00+09:00"
  };
  const snapshot = M.viewerSnapshot([original], { myRank: "ルビー", myStars: "★" }, {},
    Date.parse("2026-12-07T03:00:00+09:00"));
  assert.equal(snapshot.matches.length, 1);
  assert.equal(snapshot.matches[0].at, Date.parse("2026-12-07T00:00:00+09:00"));
  assert.equal(snapshot.matches[0].area, "大阪府");
  assert.deepEqual(Object.keys(snapshot.matches[0]),
    ["name", "shop", "rank", "rankKey", "pridePoint", "area", "at"]);
});

test("saved phase evidence follows exact identity, time, aliases and master finalization", () => {
  const date = "2026-12-07";
  const at = Date.parse(`${date}T12:00:00+09:00`);
  const evidence = { requestId: "request-1", name: "相手", shop: "旧店",
    evaluatedAt: at - 1000, lastUpdateAt: at - 680000 };
  const draft = record({ opponent: "相手", homeShop: "新店", date });
  draft.opponentConfirmedAt = `${date}T12:00:00+09:00`;
  const saved = M.attachPhaseEvidence(draft, evidence, { "旧店": "新店" });
  const prior = { ...record({ opponent: "相手", homeShop: "新店", date }),
    opponentConfirmedAt: `${date}T11:48:00+09:00` };
  const unknownTime = record({ opponent: "相手", homeShop: "新店", date });
  const options = { myRank: "ルビー", myStars: "★★★★★★★" };
  const snapshot = records => M.viewerSnapshot(records, options, { "旧店": "新店" }, at + 1000);
  const backup = { schema: 1, records: [saved], draft: M.newDraft(), settings: structuredClone(M.defaultSettings) };
  const restored = M.validateBackup(JSON.parse(JSON.stringify(backup)));
  assert.deepEqual(restored.records[0].phaseEvidence, evidence);
  assert.equal(M.mergeImportCsv([], M.toImportCsv([saved])).records[0].phaseEvidence, undefined);
  assert.deepEqual(snapshot([prior, saved, unknownTime]).phaseLearning, {
    yellow: [{ at, anchor: evidence.lastUpdateAt }],
    pink: [{ at, anchor: at - 720000 }]
  });
  const duplicate = { ...structuredClone(saved), id: "another-record" };
  assert.deepEqual(snapshot([saved, duplicate]).phaseLearning, { yellow: [], pink: [] });
  assert.deepEqual(snapshot([{ ...saved, phaseEvidence: { ...evidence, evaluatedAt: at + 1000 } }])
    .phaseLearning.yellow, []);
  assert.deepEqual(snapshot([{ ...saved, opponentConfirmedAt: undefined }]).phaseLearning.yellow, []);
  const changed = M.editAppRecord([saved], saved.id, { homeShop: "別店" }, new Date(at).toISOString());
  assert.deepEqual(snapshot(changed).phaseLearning.yellow, []);
  assert.throws(() => M.attachPhaseEvidence(draft, { ...evidence, shop: "別店" }, {}), /一致/);
  assert.throws(() => M.attachPhaseEvidence(draft, { ...evidence, extra: "invalid" }, {}), /不正/);
  assert.equal(M.attachPhaseEvidence(saved, null).phaseEvidence, undefined);

  saved.temporaryNo = "20261207-A-001";
  const official = { ...record({ opponent: "相手", homeShop: "新店", date }),
    id: "excel-datano:1", temporaryNo: saved.temporaryNo,
    opponentConfirmedAt: saved.opponentConfirmedAt };
  const data = records => ({ schema: 1, masterType: "OPPONENT_Master", records });
  const finalized = M.replaceHistory([saved], data([official])).records;
  assert.deepEqual(finalized[0].phaseEvidence, evidence);
  assert.deepEqual(snapshot(finalized).phaseLearning.yellow, [{ at, anchor: evidence.lastUpdateAt }]);
  const previousOfficial = { ...official };
  delete previousOfficial.temporaryNo;
  assert.deepEqual(M.replaceHistory([previousOfficial, saved], data([official])).records[0].phaseEvidence, evidence);
  const corrected = { ...official, values: { ...official.values, homeShop: "別店" } };
  assert.equal(M.replaceHistory(finalized, data([corrected])).records[0].phaseEvidence, undefined);
  assert.equal(M.replaceHistory(finalized, data([])).records.length, 0);
});

test("win rates round to integers and count all historical matches without mutating records", () => {
  const records = [record({ win: "1" }), record({ win: "1" }), record({ win: "" })];
  const original = structuredClone(records);
  assert.equal(M.formatWinRate(records), "67%（2/3）");
  assert.equal(M.formatWinRate([record({ win: "0" }), record({ win: "" })]), "0%（0/2）");
  assert.equal(M.formatWinRate([record({ win: "1" })]), "100%（1/1）");
  assert.equal(M.formatWinRate([]), "");
  assert.deepEqual(records, original);
});

test("opponent win rates use all matching records and verified shop aliases", () => {
  const won = record({ opponent: "ＡＢＣ", homeShop: "旧店", win: "1" });
  const lost = record({ opponent: "ABC", homeShop: "新店", win: "" });
  const other = record({ opponent: "ABC", homeShop: "別店", win: "1" });
  const incomplete = record({ opponent: "ABC", homeShop: "", win: "1" });
  const records = [won, lost, other, incomplete];
  const rates = M.opponentWinRates(records, { "旧店": "新店" });
  assert.equal(rates.get(won), "50%（1/2）");
  assert.equal(rates.get(lost), M.formatWinRate(M.findHistory(records, lost.values, { "旧店": "新店" })));
  assert.equal(rates.get(other), "100%（1/1）");
  assert.equal(rates.has(incomplete), false);
  const visibleRates = M.opponentWinRates(records, { "旧店": "新店" }, [won, incomplete]);
  assert.deepEqual([...visibleRates], [[won, rates.get(won)]]);
});

test("saved opponent stats include all official and app records, separate courses and keep verified shop aliases", () => {
  const first = { ...record({ opponent: "ＡＢＣ", homeShop: "旧店", course: "A", win: "1", date: "2025-12-01" }), id: "excel-datano:1" };
  const last = record({ opponent: "ABC", homeShop: "新店", course: "A", win: "0" });
  const unknown = record({ opponent: "ABC", homeShop: "新店", course: "B", win: "" });
  const extra = { ...record({ opponent: "ABC", homeShop: "新店", course: "B", win: "1" }), id: "excel-datano:2" };
  const rows = [first, last, unknown, extra,
    record({ opponent: "OTHER", homeShop: "新店", course: "A", win: "1" }),
    record({ opponent: "ABC", homeShop: "別店", course: "A", win: "1" })];
  const before = structuredClone(rows);
  const stats = M.savedOpponentStats(rows, last.values, { "旧店": "新店" });
  assert.deepEqual(stats.total, { wins: 2, matches: 4, unknown: 1 });
  assert.deepEqual(stats.courses.get("A"), { wins: 1, matches: 2, unknown: 0 });
  assert.deepEqual(stats.courses.get("B"), { wins: 1, matches: 2, unknown: 1 });
  assert.deepEqual(rows, before);
  const empty = M.savedOpponentStats(rows, { ...last.values, homeShop: "" }, {});
  assert.deepEqual(empty.total, { wins: 0, matches: 0, unknown: 0 });
  assert.equal(empty.courses.size, 0);
});

test("precomputed history is reused for saved stats while course highlighting excludes the edited draft", () => {
  const edited = { ...record({ course: "Ａ", win: "1" }), id: "editing" };
  const previous = { ...record({ course: "A", win: "0" }), id: "previous" };
  const rows = [previous, edited];
  const history = M.findHistory(rows, edited.values, {});
  const displayed = history.filter(row => row.id !== edited.id);
  const stats = M.savedOpponentStats([], edited.values, {}, history);
  assert.deepEqual(stats.total, { wins: 1, matches: 2, unknown: 0 });
  assert.deepEqual([...stats.courses.keys()], ["Ａ", "A"]);
  assert.equal(stats.courseLastWins.get("Ａ"), edited);
  assert.equal(M.previousCourseMatch([], edited.values, {}, edited.id, displayed), previous);
  assert.equal(M.previousCourseMatch([], { ...edited.values, course: "" }, {}, edited.id, displayed), undefined);
});

test("saved opponent stats count records beyond the ten-row history display limit", () => {
  const rows = Array.from({ length: 12 }, (_, index) => ({
    ...record({ course: index === 11 ? "B" : "A", win: index === 10 ? "1" : "0" }),
    id: index < 6 ? `excel-datano:${index}` : `app:${index}`
  }));
  const stats = M.savedOpponentStats(rows, rows[0].values, {});
  assert.equal(stats.total.matches, 12);
  assert.equal(stats.total.wins, 1);
  assert.deepEqual(stats.courses.get("A"), { wins: 1, matches: 11, unknown: 0 });
  assert.deepEqual(stats.courses.get("B"), { wins: 0, matches: 1, unknown: 0 });
});

test("saved opponent stats use battle timestamps for the latest match and last win on each course", () => {
  const at = (time, win, course = "A", date = "2026-12-06") => ({
    ...record({ date, course, win }), opponentConfirmedAt: `${date}T${time}+09:00`
  });
  const olderWin = { ...at("23:00:00", "1", "A", "2026-12-05"), updatedAt: "2027-01-01T00:00:00Z" };
  const rows = [at("13:00:00", "0"), olderWin, at("11:00:00", "1"),
    at("14:00:00", ""), at("09:00:00", "1"), at("15:00:00", "1", "B")];
  const before = structuredClone(rows);
  const stats = M.savedOpponentStats(rows, rows[0].values, {});
  assert.equal(M.matchDateTime(stats.latestMatch), "2026-12-06 15:00:00");
  assert.equal(M.matchDateTime(stats.courseLastWins.get("A")), "2026-12-06 11:00:00");
  assert.equal(M.matchDateTime(stats.courseLastWins.get("B")), "2026-12-06 15:00:00");
  assert.deepEqual(rows, before);
});

test("saved opponent stats keep date-only history and never treat unknown outcomes as wins", () => {
  const won = record({ date: "2026-12-05", course: "A", win: "1" });
  const unknown = record({ date: "2026-12-06", course: "B", win: "" });
  const backdated = { ...record({ date: "2026-12-07", course: "A", win: "1" }),
    opponentConfirmedAt: "2026-12-08T12:30:00+09:00" };
  const stats = M.savedOpponentStats([won, unknown, backdated], won.values, {});
  assert.equal(M.matchDateTime(stats.latestMatch), "2026-12-07");
  assert.equal(M.matchDateTime(stats.courseLastWins.get("A")), "2026-12-07");
  assert.equal(stats.courseLastWins.has("B"), false);
  const empty = M.savedOpponentStats([], won.values, {});
  assert.equal(empty.latestMatch, null);
  assert.equal(empty.courseLastWins.size, 0);
});

test("saved opponent context follows the actual latest records and choice counts span all courses", () => {
  const latest = { ...record({ date: "2026-12-06", course: "B", season: "S-new", round: "2nd", win: "0", choice: "0" }),
    opponentConfirmedAt: "2026-12-06T14:00:00+09:00" };
  const courseWin = { ...record({ date: "2026-12-06", course: "A", season: "S-course", round: "1st", win: "1", choice: "1" }),
    opponentConfirmedAt: "2026-12-06T08:00:00+09:00" };
  const older = record({ date: "2026-12-05", course: "A", season: "S-old", round: "1st", win: "1", choice: "1" });
  const rows = [latest, courseWin, older, record({ opponent: "OTHER", choice: "1" }),
    record({ homeShop: "OTHER", choice: "1" })];
  const before = structuredClone(rows);
  const stats = M.savedOpponentStats(rows, { ...latest.values, course: "A", season: "DRAFT", round: "draft" }, {});
  assert.equal(stats.latestMatch, latest);
  assert.equal(stats.courseLastWins.get("A"), courseWin);
  assert.deepEqual(stats.choice, { choices: 2, matches: 3 });
  assert.deepEqual(stats.courses.get("A"), { wins: 2, matches: 2, unknown: 0 });
  assert.deepEqual(rows, before);
});

test("Excel opponent snapshots add the baseline row once and keep app records separate", () => {
  const first = { ...record({ date: "2026-11-18", course: "A", win: "1" }), id: "excel-datano:1",
    excelHistory: { sourceRow: 10, matches: 4, wins: 3, courseMatches: 1, courseWins: 1, snapshotId: "snapshot" } };
  const last = { ...record({ date: "2026-11-17", course: "B", win: "0" }), id: "excel-datano:2",
    excelHistory: { sourceRow: 11, matches: 5, wins: 4, courseMatches: 0, courseWins: 0, snapshotId: "snapshot" } };
  const local = record({ course: "A", win: "1" });
  const result = M.excelHistoryStats([first, last, local], first.values, {});
  assert.deepEqual(result.total, { matches: 6, wins: 4, id: last.id });
  assert.deepEqual(result.course, { matches: 2, wins: 2, id: first.id });
  assert.deepEqual(result.local, { matches: 1, wins: 1, unknown: 0 });
  assert.equal(M.excelHistoryStats([first, { ...last, excelHistory: undefined }], first.values, {}).total, undefined);
  assert.match(M.excelHistoryStats([first, { ...last, excelHistory: { ...last.excelHistory, snapshotId: "other" } }], first.values, {}).reason, /混在/);
  assert.match(M.excelHistoryStats([first], { ...first.values, homeShop: "改名店" }, { "セガ○○": "改名店" }).reason, /店舗別名/);
  assert.equal(M.excelHistoryStats([first], { ...first.values, course: "unknown" }, {}).course, null);
});

test("Excel history snapshots reject malformed counts and duplicated source rows", () => {
  const formal = { ...record(), id: "excel-datano:1",
    excelHistory: { sourceRow: 10, matches: 2, wins: 1, courseMatches: 1, courseWins: 1 } };
  const master = records => ({ schema: 1, masterType: "OPPONENT_Master", records });
  const imported = M.replaceHistory([], master([formal]));
  assert.ok(imported.records[0].excelHistory.snapshotId);
  assert.equal(M.excelHistoryStats(imported.records, formal.values, {}).total.matches, 3);
  assert.equal(M.replaceHistory(imported.records, master([formal])).updated, 0);
  assert.throws(() => M.replaceHistory([], master([{ ...formal,
    excelHistory: { ...formal.excelHistory, wins: 3 } }])), /勝数・戦数/);
  assert.throws(() => M.replaceHistory([], master([{ ...formal,
    excelHistory: { ...formal.excelHistory, courseWins: null } }])), /勝数・戦数/);
  assert.throws(() => M.replaceHistory([], master([formal, { ...formal, id: "excel-datano:2" }])), /基準行.*重複/);
});

test("master preview detects records missing Excel opponent baselines", () => {
  const base = record();
  assert.equal(M.missingExcelBaselines([
    base,
    { ...base, excelHistory: { matches: null } },
    { ...base, excelHistory: { matches: 0 } }
  ]), 2);
  assert.equal(M.missingExcelBaselines([]), 0);
});

test("win-rate color uses specified gradient thresholds and is absent for missing history", () => {
  assert.deepEqual(M.winRateColor(0, 0), null);
  assert.deepEqual(M.winRateColor(4, 10), { background: "rgb(255, 255, 0)", foreground: "#000000" });
  assert.equal(M.winRateColor(0, 10).background, "rgb(255, 255, 0)");
  assert.equal(M.winRateColor(5, 10).background, "rgb(153, 204, 128)");
  assert.equal(M.winRateColor(6, 10).background, "rgb(51, 153, 255)");
  assert.equal(M.winRateColor(15, 20).background, "rgb(134, 142, 255)");
  assert.equal(M.winRateColor(9, 10).background, "rgb(216, 131, 255)");
  assert.equal(M.winRateColor(10, 10).background, "rgb(216, 131, 255)");
  assert.equal(M.winRateColor(11, 10), null);
  for (let wins = 0; wins <= 100; wins++) {
    const color = M.winRateColor(wins, 100);
    const components = color.background.match(/\d+/g).map(value => {
      const channel = Number(value) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    const luminance = 0.2126 * components[0] + 0.7152 * components[1] + 0.0722 * components[2];
    const contrast = color.foreground === "#000000" ? (luminance + 0.05) / 0.05 : 1.05 / (luminance + 0.05);
    assert.ok(contrast >= 4.5, `${wins}%: ${contrast}`);
  }
});

function record(values = {}) {
  const draft = M.newDraft();
  Object.assign(draft.values, { opponent: "ABC", homeShop: "セガ○○", win: "1" }, values);
  return draft;
}

test("editing an app record preserves identity, ordering, timestamp and CSV output", () => {
  const first = { ...record({ date: "2026-11-19", opponent: "Old" }),
    temporaryNo: "20261119-A-001", createdAt: "original", updatedAt: "original",
    opponentConfirmedAt: "2026-11-19T13:14:15+09:00" };
  const other = record({ opponent: "Other" });
  const original = structuredClone([first, other]);
  const edited = M.editAppRecord([first, other], first.id,
    { opponent: "New", win: "0", date: "2026-11-20" }, "updated");
  assert.deepEqual([first, other], original);
  assert.equal(edited[0].id, first.id);
  assert.equal(edited[0].temporaryNo, first.temporaryNo);
  assert.equal(edited[0].createdAt, "original");
  assert.equal(edited[0].updatedAt, "updated");
  assert.equal(edited[0].opponentConfirmedAt, first.opponentConfirmedAt);
  assert.equal(edited[0].values.normalizedName, "Ｎｅｗ");
  assert.equal(edited[1], other);
  assert.equal(M.matchDateTime(edited[0]), "2026-11-20");
  const csv = M.toExcelCsv(edited);
  assert.match(csv, /New/);
  assert.match(csv, /20261119-A-001/);
  assert.doesNotMatch(csv, /13:14:15/);
});

test("editing rejects formal, missing or invalid records without altering existing data", () => {
  const local = record();
  const official = { ...record(), id: "excel-datano:1" };
  const records = [local, official];
  const original = structuredClone(records);
  assert.throws(() => M.editAppRecord(records, official.id, { win: "0" }, "now"), /正式記録/);
  assert.throws(() => M.editAppRecord(records, "missing", {}, "now"), /見つかりません/);
  assert.equal(M.editAppRecord(records, local.id, { opponent: " " }, "now")[0].values.opponent, " ");
  assert.throws(() => M.editAppRecord(records, local.id, { date: "2026-02-30" }, "now"), /日付/);
  assert.deepEqual(records, original);
});

test("editing a date-only record does not invent a time or change untouched fields", () => {
  const original = record({ date: "2026-11-19", opponent: "ABC", normalizedName: "旧表記", copiedRate: "57%" });
  const edited = M.editAppRecord([original], original.id, { note: "訂正" }, "now")[0];
  assert.equal(edited.opponentConfirmedAt, undefined);
  assert.equal(edited.values.normalizedName, "旧表記");
  assert.equal(edited.values.copiedRate, "57%");
  assert.equal(M.matchDateTime(edited), "2026-11-19");
});

test("changing course resets course conditions but selecting the same course preserves them", () => {
  const values = { course: "A", choice: "1", night: "1", random: "1", note: "keep" };
  assert.equal(M.withCourse(values, "A"), values);
  assert.deepEqual(M.withCourse(values, "B"), { course: "B", choice: "", night: "", random: "", note: "keep" });
  assert.deepEqual(M.withCourse({ ...values, course: "" }, "A"),
    { course: "A", choice: "", night: "", random: "", note: "keep" });
  assert.equal(values.choice, "1");
});

test("record search includes both notes and preserves matches across fields", () => {
  const r = record({ opponent: "ＡＢＣ", homeShop: "Shop", team: "TEAM", nameNote: "ｶﾞｷﾞ", note: "Memo MEMO" });
  assert.deepEqual(M.recordSearchMatches(r, "abc shop"), { opponent: [[0, 3]], homeShop: [[0, 4]] });
  assert.deepEqual(M.recordSearchMatches(r, "ガ"), { nameNote: [[0, 1]] });
  assert.deepEqual(M.recordSearchMatches(r, "が"), { nameNote: [[0, 1]] });
  assert.deepEqual(M.recordSearchMatches(r, "が ぎ"), { nameNote: [[0, 2]] });
  assert.deepEqual(M.recordSearchMatches(r, "memo"), { note: [[0, 4], [4, 8]] });
  assert.equal(M.recordSearchMatches(r, "missing"), null);
  assert.deepEqual(M.recordSearchMatches(r, ""), {});
});

test("record search distinguishes the opponent's home area from the battle area", () => {
  const r = record({ homeArea: "東京都", homeShop: "東京店", battleArea: "大阪府" });
  assert.deepEqual(M.recordSearchMatches(r, "東京"), { homeShop: [[0, 2]], homeArea: [[0, 2]] });
  assert.deepEqual(M.recordSearchMatches(r, "都"), { homeArea: [[2, 3]] });
  assert.deepEqual(M.recordSearchMatches(r, "大阪"), { battleArea: [[0, 2]] });
});

test("history date filter includes formal and provisional matches before pagination", () => {
  const date = "2026-11-19";
  const values = { date, opponent: "ABC", card: "A" };
  const official = { ...record(values), id: "excel-datano:1" };
  const provisional = record(values);
  const others = Array.from({ length: 60 }, () => record({ ...values, date: "2026-11-20" }));
  const records = [official, provisional, ...others];
  const result = M.recordHistoryPage(records, "ABC", 1, "ABC", "A", date);
  assert.deepEqual(result.rows, [provisional, official]);
  assert.equal(result.total, 2);
  assert.equal(result.page, 0);
  assert.equal(M.recordHistoryPage(records, "missing", 0, "", "", date).total, 0);
});

test("saved history renders one search and recalculates when invalid filters are cleared", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "record-poc", "app.js"), "utf8");
  const start = source.indexOf("  function renderSavedRecords() {");
  const end = source.indexOf("  function changeHistoryPage(", start);
  assert.ok(start >= 0 && end > start);
  const alice = record({ opponent: "Alice", card: "A", date: "2026-12-27", note: "needle" });
  const bob = record({ opponent: "Bob", card: "B", date: "2026-12-27", note: "needle" });
  const elements = new Map([
    ["savedRecords", { open: true }],
    ["search", { value: "needle" }],
    ["recordList", { firstElementChild: null, replaceChildren(wrapper) { this.wrapper = wrapper; } }]
  ]);
  const element = id => {
    if (!elements.has(id)) elements.set(id, { hidden: false, textContent: "", disabled: false });
    return elements.get(id);
  };
  const historyDateFilter = { value: "2026-12-27" };
  const historyOpponentFilter = { value: "Alice" };
  const historyCardFilter = { value: "A" };
  const historyOpponentSearch = { value: "" };
  let calls = 0, rendered;
  const context = vm.createContext({
    state: { records: [alice, bob] }, resetComplete: false, historyPage: 0,
    historyDateFilter, historyOpponentFilter, historyCardFilter, historyOpponentSearch,
    historyOpponentOptions: { hidden: true }, historyOpponentControls: {}, historyOpponentToggle: {},
    M: { ...M, recordHistoryPage(...args) { calls++; return M.recordHistoryPage(...args); } },
    $: element, document: { activeElement: null },
    updateColumnFilter(select, rows, key) {
      if (select.value && !rows.some(row => row.values[key] === select.value)) select.value = "";
    },
    recordsTable(rows) { rendered = rows; return { scrollLeft: 0 }; }
  });
  vm.runInContext(source.slice(start, end), context);
  context.renderSavedRecords();
  assert.equal(calls, 1);
  assert.deepEqual(Array.from(rendered), [alice]);
  element("search").value = "Bob";
  calls = 0;
  context.renderSavedRecords();
  assert.equal(calls, 2);
  assert.equal(historyOpponentFilter.value, "");
  assert.equal(historyCardFilter.value, "");
  assert.deepEqual(Array.from(rendered), [bob]);
  element("savedRecords").open = false;
  calls = 0;
  context.renderSavedRecords();
  assert.equal(calls, 0);
});

test("history pagination preserves newest-first order and clamps the last page", () => {
  const records = Array.from({ length: 103 }, (_, index) => record({ opponent: `Match ${index}` }));
  const first = M.recordHistoryPage(records, "", 0);
  const last = M.recordHistoryPage(records, "", 12);
  assert.deepEqual(first.rows, records.slice(53).reverse());
  assert.deepEqual([first.total, first.firstShown, first.lastShown], [103, 1, 50]);
  assert.deepEqual(last.rows, records.slice(0, 3).reverse());
  assert.deepEqual([last.page, last.firstShown, last.lastShown], [2, 101, 103]);
  assert.equal(records[0].values.opponent, "Match 0");
});

test("history search uses all pages but highlights only visible matches", () => {
  const older = record({ opponent: "ＡＢＣ", homeShop: "Shop" });
  const records = [older, ...Array.from({ length: 101 }, () => record({ opponent: "Other" }))];
  const found = M.recordHistoryPage(records, "abc shop", 0);
  assert.deepEqual(found.rows, [older]);
  assert.deepEqual(found.matches.get(older), { opponent: [[0, 3]], homeShop: [[0, 4]] });
  const broad = M.recordHistoryPage(records, "other", 1);
  assert.equal(broad.total, 101);
  assert.equal(broad.matches.size, 50);
  const empty = M.recordHistoryPage(records, "missing", 3);
  assert.deepEqual([empty.total, empty.page, empty.rows.length, empty.firstShown, empty.lastShown], [0, 0, 0, 0, 0]);
});

test("opponent column filtering ignores other columns and combines with history search before paging", () => {
  const wanted = record({ opponent: "ＡＢＣ選手", homeShop: "東京" });
  const wrongName = record({ opponent: "別の相手", nameNote: "ABC", homeShop: "東京" });
  const wrongShop = record({ opponent: "ABC選手", homeShop: "大阪" });
  const records = [wanted, ...Array(51).fill(wrongName), wrongShop];
  assert.deepEqual(records.filter(M.opponentNameFilter("ＡＢＣ選手")), [wanted]);
  assert.deepEqual(records.filter(M.opponentNameFilter("")), records);
  const result = M.recordHistoryPage(records, "東京", 2, "ＡＢＣ選手");
  assert.deepEqual(result.rows, [wanted]);
  assert.equal(result.total, 1);
  assert.equal(result.page, 0);
});

test("opponent name text search combines with existing filters and pagination", () => {
  const wanted = record({ opponent: "ＡＢＣ選手", homeShop: "東京", date: "2026-11-19", card: "A" });
  const wrongName = record({ opponent: "別の相手", nameNote: "ABC", opponentRank: "ABC", homeShop: "東京", date: "2026-11-19", card: "A" });
  const wrongDate = record({ opponent: "abc選手", homeShop: "東京", date: "2026-11-20", card: "A" });
  const wrongCard = record({ opponent: "abc選手", homeShop: "東京", date: "2026-11-19", card: "B" });
  const records = [wanted, ...Array(51).fill(wrongName), wrongDate, wrongCard];
  const found = M.recordHistoryPage(records, "東京", 2, "", "A", "2026-11-19", "  abc  ");
  assert.deepEqual(found.rows, [wanted]);
  assert.equal(found.total, 1);
  assert.equal(found.page, 0);
  assert.equal(M.recordHistoryPage(records, "", 0, "ＡＢＣ選手", "", "", "別").total, 0);
  assert.deepEqual(M.recordHistoryPage(records, "", 0, "ＡＢＣ選手", "", "", "ABC").rows, [wanted]);
});

test("opponent dropdown uses all search results and releases a stale selection", () => {
  const oldest = record({ opponent: "Older", note: "shared" });
  const recent = record({ opponent: "Recent", note: "shared" });
  const excluded = record({ opponent: "Excluded", note: "different" });
  const result = M.recordHistoryPage([oldest, ...Array(51).fill(recent), excluded], "shared", 1, "Excluded");
  assert.equal(result.page, 0);
  assert.equal(result.total, 52);
  assert.deepEqual([...new Set(result.searchRows.map(r => r.values.opponent))], ["Older", "Recent"]);
  assert.ok(!result.rows.includes(oldest));
});

test("card slot CSV contains only three vehicle cells in slot order", () => {
  const csv = M.toCardSlotsCsv({ label: "Not exported", id: "Not exported",
    activeSlots: [{ slot: 2, label: '車種,"限定"' }, { slot: 1, label: "通常車種" }] });
  assert.equal(csv, '\ufeff"通常車種"\r\n"車種,""限定"""\r\n"未登録"\r\n');
  assert.equal(M.toCardSlotsCsv({ activeSlots: [] }), '\ufeff"未登録"\r\n"未登録"\r\n"未登録"\r\n');
});

test("search highlighting maps normalized matches back to original characters", () => {
  assert.deepEqual(M.searchHighlightParts("前ｶﾞｷﾞ後", [[1, 3]]), [
    { text: "前", matched: false }, { text: "ｶﾞｷﾞ", matched: true }, { text: "後", matched: false }
  ]);
  assert.deepEqual(M.searchHighlightParts("ＡBC memo", [[0, 3], [3, 7]]), [
    { text: "ＡBC", matched: true }, { text: " ", matched: false }, { text: "memo", matched: true }
  ]);
  assert.deepEqual(M.searchHighlightParts("ﬁ", [[1, 2]]), [{ text: "ﬁ", matched: true }]);
});

test("course choice rate counts own selection rights across all courses for the same opponent", () => {
  const selected = record({ choice: "1", course: "A" });
  const otherCourse = record({ choice: "1", course: "B" });
  const notSelected = record({ choice: "0", course: "A" });
  const unknown = record({ choice: "", course: "A" });
  const otherShop = record({ choice: "1", homeShop: "別の店" });
  const otherPlayer = record({ choice: "1", opponent: "別の相手" });
  const current = record({ choice: "1" });
  const records = [selected, otherCourse, notSelected, unknown, otherShop, otherPlayer, current];
  const original = structuredClone(records);
  const history = M.findHistory(records, { opponent: "ＡＢＣ", homeShop: "GiGO○○" },
    { "セガ○○": "GiGO○○" }, current.id);
  assert.deepEqual(M.courseChoiceStats(history), { choices: 2, matches: 4 });
  assert.deepEqual(M.courseChoiceStats([]), { choices: 0, matches: 0 });
  assert.equal(M.formatCourseChoiceRate(history), "2 / 4（50%）");
  assert.equal(M.formatCourseChoiceRate([selected, otherCourse, notSelected]), "2 / 3（67%）");
  assert.equal(M.formatCourseChoiceRate([notSelected, unknown]), "0 / 2（0%）");
  assert.equal(M.formatCourseChoiceRate([selected]), "1 / 1（100%）");
  assert.equal(M.formatCourseChoiceRate([]), "");
  assert.deepEqual(records, original);
});

test("course result shows selection rate first and keeps missing-history and loss behavior", () => {
  const won = record({ date: "2026-11-15", choice: "0", win: "1" });
  const lost = record({ date: "2026-11-14", choice: "1", win: "" });
  assert.equal(M.formatCourseResult([won], won), "コース選択率 0 / 1（0%）　前回勝 2026-11-15");
  assert.equal(M.formatCourseResult([won, lost], lost), "コース選択率 1 / 2（50%）　前回負 2026-11-14");
  assert.equal(M.formatCourseResult([won], undefined), "コース選択率 0 / 1（0%）　過去記録なし");
  assert.equal(M.formatCourseResult([], undefined), "過去記録なし");
});

test("Viewer paste maps precisely to E-H and rejects multiple players", () => {
  assert.deepEqual(M.parsePaste("★★\tABC\t東京都\tGiGO○○\r\n"), {
    opponentStars: "★★", opponent: "ABC", homeArea: "東京都", homeShop: "GiGO○○"
  });

  test("Viewer four-column data keeps a store outside the Recorder master with or without history", () => {
    const values = M.newDraft().values;
    const text = "★★\t相手\t東京都\tマスター外の店舗";
    for (const records of [[], [record({ opponent: "相手", homeShop: "マスター外の店舗" })]]) {
      const result = M.applyPasteWithHistory(values, text, records, {});
      assert.equal(result.values.homeArea, "東京都");
      assert.equal(result.values.homeShop, "マスター外の店舗");
    }
  });

  assert.throws(() => M.parsePaste("a\tb\tc\td\na\tb\tc\td"));
  assert.throws(() => M.parsePaste("a\tb\tc"));
  assert.equal(M.parsePaste("1\tABC\t\t").homeShop, "");
  for (const text of ["★★\tABC\t東京都\tGiGO○○\n\n",
    "\r\n \r\n★★\tABC\t東京都\tGiGO○○\r\n\r\n \r\n"]) {
    assert.deepEqual(M.parsePaste(text), M.parsePaste("★★\tABC\t東京都\tGiGO○○"));
  }
  assert.equal(M.parsePaste("\n1\tABC\t\t\n\n").homeShop, "");
  assert.throws(() => M.parsePaste("\n\n"));
  assert.throws(() => M.parsePaste("\na\tb\tc\td\n\na\tb\tc\td\n\n"));
});

test("paste defaults battle prefecture without overwriting battle shop or selected prefecture", () => {
    const values = M.newDraft().values;
    const text = "★★\tABC\t福井県\t所属店A";
    const applied = M.applyPaste(values, text);
    assert.equal(applied.battleArea, "福井県");
    assert.equal(applied.homeArea, "福井県");
    assert.equal(applied.homeShop, "所属店A");
    assert.equal(applied.battleShop, "");
    assert.equal(applied.normalizedName, "ＡＢＣ");
    assert.equal(values.battleArea, "");
    const selected = M.applyPaste({ ...values, battleArea: "東京都", battleShop: "対戦店B" }, text);
    assert.equal(selected.battleArea, "東京都");
    assert.equal(selected.battleShop, "対戦店B");
    assert.equal(M.applyPaste(values, "1\tABC\t\t").battleArea, "");
    assert.throws(() => M.applyPaste(values, "不正"));
});

test("history requires name and home shop, resolves aliases without mutating history", () => {
  const old = record({ team: "当時のチーム" });
  const other = record({ homeShop: "別の店" });
  const aliases = { "セガ○○": "GiGO○○" };
  const values = { opponent: "ＡＢＣ", homeShop: "GiGO○○" };
  assert.deepEqual(M.findHistory([old, other], values, aliases), [old]);
  assert.deepEqual(M.findHistory([old], { ...values, homeShop: "" }, aliases), []);
  assert.deepEqual(M.findHistory([old], values, aliases, old.id), []);
  assert.equal(old.values.homeShop, "セガ○○");
  assert.equal(old.values.team, "当時のチーム");
});

test("settings reject malformed lists and cyclic shop aliases", () => {
  assert.throws(() => M.validateSettings({ ...M.defaultSettings, cars: "invalid" }));
  assert.throws(() => M.validateSettings({ ...M.defaultSettings, shopAliases: { a: "b", b: "a" } }));
  M.validateSettings({ ...M.defaultSettings, shopAliases: { a: "b", b: "c" } });
});

test("same ID updates rather than appends, while formal records require name and date", () => {
  const r = record();
  const updated = structuredClone(r);
  updated.values.team = "今回の修正";
  assert.deepEqual(M.upsert([r], updated), [updated]);
  assert.equal(r.values.team, "");
  const pending = record({ homeShop: "", win: "" });
  M.validateRecord(pending);
  pending.status = "confirmed";
  M.validateRecord(pending);
  M.validateRecord({ ...pending, values: { ...pending.values, opponent: "", date: "" } });
  assert.throws(() => M.validateRecord({ ...pending, id: "excel-datano:1", values: { ...pending.values, opponent: "" } }));
});

test("backup preserves all fields and rejects duplicate IDs and invalid schema", () => {
  const r = record();
  const backup = { schema: 1, records: [r], draft: M.newDraft(), settings: structuredClone(M.defaultSettings) };
  assert.equal(M.validateBackup(JSON.parse(JSON.stringify(backup))).records.length, 1);
  assert.throws(() => M.validateBackup({ ...backup, records: [r, r] }));
  assert.throws(() => M.validateBackup({ ...backup, schema: 2 }));
  assert.throws(() => M.validateBackup({ ...backup, draft: {} }));
  M.validateBackup({ ...backup, settingsDraft: { aliases: "{入力途中" } });
  assert.throws(() => M.validateBackup({ ...backup, settingsDraft: { cars: [] } }));
});

test("CSV has BOM, CRLF, escaped cells, all A-AA fields, and formula protection", () => {
  const r = record({ opponent: '=HYPERLINK("x")', note: 'a,"b"\nc' });
  const csv = M.toCsv([r]);
  assert.ok(csv.startsWith("\ufeff"));
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`));
  assert.ok(csv.includes('"a,""b""\nc"'));
  assert.equal(M.fields.length, 27);
  assert.ok(csv.endsWith("\r\n"));
});

test("Excel CSV matches the revised 25 columns including provisional number without changing records", () => {
  const r = record({
    card: "CARD", myRank: "R1", myStars: "STAR1", opponentRank: "R2", opponentStars: "STAR2",
    opponent: "ABC", homeArea: "HOME_AREA", homeShop: "HOME_SHOP", behavior: "BEHAVIOR",
    copiedRate: "MUST_NOT_EXPORT_RATE", nameNote: "CN_NOTE", note: "NOTE", team: "TEAM",
    teamShop: "TEAM_SHOP", choice: "1", random: "1", course: "COURSE", night: "1", win: "1",
    car: "CAR", opponentCar: "OPPONENT_CAR", battleArea: "BATTLE_AREA", battleShop: "BATTLE_SHOP",
    normalizedName: "STALE_NAME", date: "2026-11-17", season: "MUST_NOT_EXPORT_SEASON", round: "MUST_NOT_EXPORT_ROUND"
  });
  r.temporaryNo = "20261117-CARD-001";
  const original = structuredClone(r);
  const csv = M.toExcelCsv([r]);
  const expectedHeader = [
    "カード：入力", "ランク-自分：入力", "星-自分：入力", "ランク：相手", "星：相手",
    "対戦相手", "都道府県：所属店舗", "所属店", "ブレフラ・譲り", "CN追加メモ",
    "追加メモ", "チーム", "チーム所属", "選択権あり=1", "ランダム", "コース", "夜",
    "勝=1", "車種", "車種：相手", "都道府県：対戦店舗", "対戦店舗", "対戦相手：全角化", "仮No.", "日付：入力"
  ];
  const expectedRow = [
    "CARD", "R1", "STAR1", "R2", "STAR2", "ABC", "HOME_AREA", "HOME_SHOP", "BEHAVIOR",
    "CN_NOTE", "NOTE", "TEAM", "TEAM_SHOP", "1", "R", "COURSE", "夜", "1", "CAR",
    "OPPONENT_CAR", "BATTLE_AREA", "BATTLE_SHOP", "ＡＢＣ", "20261117-CARD-001", "2026/11/17"
  ];
  assert.equal(csv, "\ufeff" + [expectedHeader, expectedRow].map(row => row.map(value => `"${value}"`).join(",")).join("\r\n") + "\r\n");
  assert.equal(expectedRow.length, 25);
  assert.deepEqual(r, original);
});

test("Excel CSV preserves legacy flags, escapes spreadsheet formulas and rejects invalid output", () => {
  const r = record({ opponent: '=NAME("x")', nameNote: 'a,"b"\nc', date: "2026/11/17",
    choice: "0", random: "R", night: "夜", win: "0" });
  const csv = M.toExcelCsv([r]);
  assert.ok(csv.includes(`"'=NAME(""x"")"`));
  assert.ok(csv.includes('"a,""b""\nc"'));
  assert.ok(csv.includes(',"","","","R","","夜","","'));
  assert.ok(csv.endsWith(',"","2026/11/17"\r\n'));
  const numericCode = M.toExcelCsv([record({ behavior: "-77", note: "-77" })]);
  assert.ok(numericCode.includes(',"-77","","\'-77",'));
  assert.ok(M.toExcelCsv([record({ behavior: "-1+2" })]).includes(`"'-1+2"`));
  for (const [key, value] of [["random", "invalid"], ["date", "2026-02-30"]]) {
    assert.throws(() => M.toExcelCsv([record({ [key]: value })]), /不正|実在/);
  }
  const numbered = { ...record(), temporaryNo: "20261117-CARD-001" };
  assert.throws(() => M.toExcelCsv([numbered, structuredClone(numbered)]), /重複/);
});

test("opponent confirmation freezes time for the same identity and refreshes it for a different opponent", () => {
  const original = record({ date: "2026-11-17", homeShop: "旧店" });
  const aliases = { "旧店": "新店" };
  const first = M.captureOpponentTime(original, original.values, aliases, new Date(2026, 10, 17, 21, 32, 6));
  assert.match(first.opponentConfirmedAt, /^2026-11-17T21:32:06[+-]\d{2}:\d{2}$/);
  assert.equal(original.opponentConfirmedAt, undefined);
  const same = M.captureOpponentTime(first, { ...first.values, opponent: "ＡＢＣ", homeShop: "新店", note: "今回" },
    aliases, new Date(2026, 10, 17, 21, 40));
  assert.equal(same.opponentConfirmedAt, first.opponentConfirmedAt);
  assert.equal(M.hasCurrentOpponentTime({ ...same, values: { ...same.values, opponent: "OTHER" } }, aliases), false);
  const different = M.captureOpponentTime(same, { ...same.values, opponent: "OTHER" },
    aliases, new Date(2026, 10, 17, 21, 45, 10));
  assert.match(different.opponentConfirmedAt, /T21:45:10/);
  assert.equal(M.hasCurrentOpponentTime(different, aliases), true);
});

test("opponent input start survives edits and backup without changing legacy timestamp behavior", () => {
  const original = M.newDraft();
  const first = M.startOpponentTime(original, { ...original.values, opponent: "A" }, {}, new Date(2026, 10, 17, 21, 32, 6));
  const edited = M.startOpponentTime(first, { ...first.values, opponent: "ABC", homeShop: "店" }, {},
    new Date(2026, 10, 17, 21, 45, 10));
  assert.equal(edited.opponentConfirmedAt, first.opponentConfirmedAt);
  assert.equal(M.hasCurrentOpponentTime(edited), true);
  assert.equal(M.matchDateTime({ ...edited, values: { ...edited.values, date: "2026-11-17" } }), "2026-11-17 21:32:06");
  assert.equal(M.startOpponentTime(original, original.values, {}).opponentConfirmedAt, undefined);
  const backup = { schema: 1, records: [], draft: edited, settings: M.defaultSettings };
  assert.deepEqual(M.validateBackup(JSON.parse(JSON.stringify(backup))), backup);
});

test("draft warning ignores continuing context but includes an entered loss and pasted text", () => {
  const draft = M.newDraft();
  Object.assign(draft.values, { card: "A", myRank: "PRIDE", opponentRank: "PRIDE" });
  assert.equal(M.hasMatchDraft(draft), false);
  assert.equal(M.hasMatchDraft(draft, "paste"), true);
  draft.values.win = "0";
  assert.equal(M.hasMatchDraft(draft), true);
});

test("card filtering is applied before history pagination and combines with opponent and search", () => {
  const wanted = record({ opponent: "ABC", homeShop: "東京", card: "A" });
  const others = Array.from({ length: 60 }, () => record({ opponent: "ABC", homeShop: "東京", card: "B" }));
  const result = M.recordHistoryPage([wanted, ...others], "東京", 0, "ABC", "A");
  assert.deepEqual(result.rows, [wanted]);
  assert.equal(result.total, 1);
});

test("round summaries combine saved official and app records by card and date and expose unknown outcomes", () => {
  const make = values => record({ season: "S", round: "R", card: "A", date: "2026-11-17", ...values });
  const rows = [make({ win: "1" }), { ...make({ win: "0" }), id: "excel-datano:1" },
    make({ win: "" }), make({ card: "B", date: "2026-11-18" }), make({ round: "other" })];
  assert.deepEqual(M.summarizeMatches(rows, "S", "R"), [
    { card: "A", date: "2026-11-17", wins: 1, total: 3, unknown: 1 },
    { card: "B", date: "2026-11-18", wins: 1, total: 1, unknown: 0 }
  ]);
});

test("pivot summaries group seasons, rounds and dates and follow master card order", () => {
  const make = values => record({ season: "S", round: "R", card: "B", date: "2026-11-17", ...values });
  const rows = [make({ win: "1" }), make({ card: "A", win: "0" }),
    make({ card: "外", date: "2026-11-18", win: "" }), make({ round: "R2", win: "1" }),
    make({ season: "S2", win: "1" })];
  const seasons = M.summarizePivot(rows, ["B", "A"]);
  assert.deepEqual(seasons.map(s => [s.name, s.wins, s.total, s.unknown]), [["S", 2, 4, 1], ["S2", 1, 1, 0]]);
  const round = seasons[0].rounds[0];
  assert.deepEqual(round.cards.map(c => [c.name, c.wins, c.total, c.unknown]),
    [["B", 1, 1, 0], ["A", 0, 1, 0], ["外", 0, 1, 1]]);
  assert.deepEqual(round.days.map(d => [d.name, d.total, d.cards.map(c => c.name)]),
    [["2026-11-17", 2, ["B", "A"]], ["2026-11-18", 1, ["外"]]]);
});

test("card filter candidates follow master order with unregistered names last", () => {
  const names = ["外10", "A", "B", "外2"];
  assert.deepEqual(M.sortCardNames(names, ["B", "A", "未使用"]), ["B", "A", "外2", "外10"]);
  assert.deepEqual(names, ["外10", "A", "B", "外2"]);
  assert.deepEqual(M.sortCardNames(["B", "A"], []), ["A", "B"]);
});

test("pivot summaries order the open round between first and second", () => {
  const rows = ["12th", "2nd", "オープン", "1st", "3rd"].map(round =>
    record({ season: "S", round }));
  assert.deepEqual(M.summarizePivot(rows, [])[0].rounds.map(round => round.name),
    ["1st", "オープン", "2nd", "3rd", "12th"]);
});

test("settings accept a saved theme and reject invalid theme values", () => {
  const settings = { ...structuredClone(M.defaultSettings), theme: "dark" };
  assert.doesNotThrow(() => M.validateSettings(settings));
  assert.throws(() => M.validateSettings({ ...settings, theme: "invalid" }), /画面配色/);
  assert.doesNotThrow(() => M.validateSettings(structuredClone(M.defaultSettings)));
});

test("Excel datetime preserves local seconds and midnight without inventing historical or backdated times", () => {
  const current = { ...record({ date: "2026-11-17" }), opponentConfirmedAt: "2026-11-17T21:32:06+09:00" };
  assert.equal(M.matchDateTime(current), "2026-11-17 21:32:06");
  assert.ok(M.toExcelCsv([current]).endsWith('"2026/11/17 21:32:06"\r\n'));
  const midnight = { ...current, opponentConfirmedAt: "2026-11-17T00:00:00+09:00" };
  assert.ok(M.toExcelCsv([midnight]).endsWith('"2026/11/17 00:00:00"\r\n'));
  const historical = record({ date: "2026-11-16" });
  assert.equal(M.matchDateTime(historical), "2026-11-16");
  assert.equal(M.matchDateTime({ ...historical, opponentConfirmedAt: current.opponentConfirmedAt }), "2026-11-16");
  assert.equal(M.matchDateTime({ ...current, values: { ...current.values, date: "2026-11-18" } }), "2026-11-18");
});

test("backups and import CSV preserve confirmation time while accepting older date-only CSV", () => {
  const current = { ...record({ date: "2026-11-17" }), opponentConfirmedAt: "2026-11-17T21:32:06+09:00" };
  const draft = M.captureOpponentTime(M.newDraft(), current.values, {}, new Date(2026, 10, 17, 21, 32, 6));
  const backup = { schema: 1, records: [current], draft, settings: structuredClone(M.defaultSettings) };
  assert.deepEqual(M.validateBackup(JSON.parse(JSON.stringify(backup))), backup);
  const csv = M.toImportCsv([current]);
  assert.equal(M.mergeImportCsv([], csv).records[0].opponentConfirmedAt, current.opponentConfirmedAt);
  const legacy = csv.split("\r\n").filter(Boolean).map(row => row.split(",").slice(0, -2).join(",")).join("\r\n");
  assert.equal(M.mergeImportCsv([], legacy).records[0].opponentConfirmedAt, undefined);
  assert.equal(M.mergeImportCsv(M.mergeImportCsv([], csv).records, csv).skipped, 1);
});

test("malformed confirmation timestamps reject backups and CSV atomically", () => {
  const current = record({ date: "2026-11-17" });
  for (const at of ["2026-02-30T12:00:00+09:00", "2026-11-17T24:00:00+09:00",
    "2026-11-17T12:60:00+09:00", "2026-11-17T12:00:00+14:30", "not-a-date", 123]) {
    assert.throws(() => M.validateRecord({ ...current, opponentConfirmedAt: at }), /時刻|日付/);
  }
  assert.throws(() => M.validateRecord({ ...current, opponentConfirmedIdentity: ["ABC", "SHOP"] }), /相手情報/);
  const valid = M.toImportCsv([{ ...current, opponentConfirmedAt: "2026-11-17T21:32:06+09:00" }]);
  assert.throws(() => M.mergeImportCsv([], valid.replace("T21:32:06", "T25:32:06")), /時刻/);
});

test("master replacement adopts corrected times and distinct known times do not legacy-merge", () => {
  const first = { ...record({ date: "2026-11-17" }), id: "excel-datano:1",
    opponentConfirmedAt: "2026-11-17T21:32:06+09:00" };
  const corrected = { ...first, opponentConfirmedAt: "2026-11-17T21:40:00+09:00" };
  const replaced = M.replaceHistory([first], { schema: 1, masterType: "OPPONENT_Master", records: [corrected] });
  assert.equal(replaced.updated, 1);
  assert.equal(replaced.records[0].opponentConfirmedAt, corrected.opponentConfirmedAt);
  const imported = M.mergeImportCsv([first], M.toImportCsv([{ ...corrected, id: "legacy-other" }]));
  assert.equal(imported.added, 1);
  assert.equal(imported.records.length, 2);
});

test("import-format CSV round-trips, normalizes dates, preserves multiline cells, and skips repeated IDs", () => {
  const first = { ...record({ date: "2026-11-01", opponent: "相手,甲", note: 'メモ "A"\n2行目', nameNote: "=formula", team: "'=literal" }),
    id: "excel:37158", status: "confirmed" };
  const second = { ...record({ date: "2026-11-02", win: "", homeShop: "所属店B", random: "R", night: "夜" }),
    id: "excel:37159", status: "pending" };
  const csv = M.toImportCsv([first, second]);
  assert.ok(csv.startsWith('\ufeff"format_version","record_id","status",'));
  const imported = M.mergeImportCsv([], csv);
  assert.equal(imported.added, 2);
  assert.equal(imported.records[0].id, first.id);
  assert.equal(imported.records[0].values.opponent, "相手,甲");
  assert.equal(imported.records[0].values.note, 'メモ "A"\n2行目');
  assert.equal(imported.records[0].values.nameNote, "=formula");
  assert.equal(imported.records[0].values.team, "'=literal");
  assert.equal(imported.records[0].values.normalizedName, M.normalizeName("相手,甲"));
  assert.equal(imported.records[1].values.date, "2026-11-02");
  assert.equal(imported.records[1].values.random, "1");
  assert.equal(imported.records[1].values.night, "1");
  assert.equal(M.mergeImportCsv(imported.records, csv).added, 0);
  assert.equal(M.mergeImportCsv(imported.records, csv).skipped, 2);
  const formulaId = { ...record({ date: "2026-11-03" }), id: "=source", status: "pending" };
  assert.equal(M.mergeImportCsv([], M.toImportCsv([formulaId])).records[0].id, "=source");
  const slashDate = csv.replace("2026-11-01", "2026/11/1");
  assert.equal(M.mergeImportCsv([], slashDate).records[0].values.date, "2026-11-01");
});

test("import-format CSV rejects malformed headers, versions, dates and row widths without partial imports", () => {
  const valid = M.toImportCsv([{ ...record({ date: "2026-11-01" }), id: "excel:1", status: "pending" }]);
  assert.throws(() => M.mergeImportCsv([], ""), /ヘッダー/);
  assert.throws(() => M.mergeImportCsv([], valid.replace("format_version", "unknown")), /ヘッダー/);
  assert.throws(() => M.mergeImportCsv([], valid.replace('"1","excel:1"', '"2","excel:1"')), /バージョン/);
  assert.throws(() => M.mergeImportCsv([], valid.replace("2026-11-01", "2026-02-30")), /実在する日付/);
  assert.throws(() => M.mergeImportCsv([], valid + '"1","excel:2"\r\n'), /列数/);
  assert.throws(() => M.mergeImportCsv([], valid.replace('"1","excel:1"', '"1","excel:1"junk')), /閉じ引用符/);
  const invalidFlags = M.toImportCsv([{ ...record({ date: "2026-11-01", choice: "2" }), id: "excel:flag", status: "pending" }]);
  assert.throws(() => M.mergeImportCsv([], invalidFlags), /choiceは1、0/);
  const two = M.toImportCsv([
    { ...record({ date: "2026-11-01" }), id: "excel:1", status: "pending" },
    { ...record({ date: "2026-11-02" }), id: "excel:2", status: "pending" }
  ]).replace("excel:2", "excel:1");
  assert.throws(() => M.mergeImportCsv([], two), /CSV内で重複/);
});

test("import-format CSV supplements one legacy match without duplicating or overwriting existing values", () => {
  const old = { ...record({ date: "2026-11-01", opponent: "ＡＢＣ", homeShop: "", course: "秋名(雨)：上",
    car: "自車", opponentCar: "相手車", team: "", win: "" }), id: "legacy-row", status: "pending" };
  const incoming = { ...record({ date: "2026-11-01", opponent: "ABC", homeShop: "所属店",
    course: "秋名(雨)：上", car: "自車", opponentCar: "相手車", team: "新チーム", win: "1" }),
  id: "excel-datano:7", status: "confirmed" };
  const csv = M.toImportCsv([incoming]);
  const original = structuredClone(old);
  const merged = M.mergeImportCsv([old], csv);
  assert.equal(merged.added, 0);
  assert.equal(merged.updated, 1);
  assert.equal(merged.records[0].id, old.id);
  assert.equal(merged.records[0].values.homeShop, "所属店");
  assert.equal(merged.records[0].values.team, "新チーム");
  assert.equal(merged.records[0].status, "confirmed");
  assert.equal(old.values.homeShop, original.values.homeShop);
  assert.equal(M.mergeImportCsv(merged.records, csv).skipped, 1);
});

test("CSV legacy matching includes new rows and uses the latest merged values", () => {
  const first = { ...record({ date: "2026-11-01", opponent: "ABC", homeShop: "" }), id: "first" };
  const fill = { ...first, id: "second", values: { ...first.values, homeShop: "店A" } };
  const incompatible = { ...first, id: "third", values: { ...first.values, homeShop: "店B" } };
  const merged = M.mergeImportCsv([], M.toImportCsv([first, fill, incompatible]));
  assert.equal(merged.added, 2);
  assert.equal(merged.updated, 1);
  assert.deepEqual(merged.records.map(item => item.values.homeShop), ["店A", "店B"]);
  const ambiguous = { ...first, id: "fourth" };
  assert.throws(() => M.mergeImportCsv(merged.records, M.toImportCsv([ambiguous])), /自動照合できません/);
});

test("temporary numbers increment per match date and card and survive restored counters", () => {
  const values = { ...M.newDraft().values, date: "2026-11-16", card: "SHA" };
  const first = M.nextTemporaryNo([], undefined, values);
  assert.equal(first.temporaryNo, "20261116-SHA-001");
  assert.equal(M.nextTemporaryNo([], first.counters, values).temporaryNo, "20261116-SHA-002");
  assert.equal(M.nextTemporaryNo([], first.counters, { ...values, card: "MTJ" }).temporaryNo, "20261116-MTJ-001");
  assert.equal(M.nextTemporaryNo([], first.counters, { ...values, date: "2026-11-17" }).temporaryNo, "20261117-SHA-001");
  const saved = { ...record(), temporaryNo: "20261116-SHA-005" };
  const counters = M.mergeTemporaryCounters([saved], first.counters, { "20261116-SHA-": 7 });
  assert.equal(M.nextTemporaryNo([], counters, values).temporaryNo, "20261116-SHA-008");
  assert.equal(M.nextTemporaryNo([], {}, { ...values, card: "TEAM-CARD" }).temporaryNo, "20261116-TEAM-CARD-001");
  const unknown = M.nextTemporaryNo([], {}, { ...values, card: "" });
  assert.equal(unknown.temporaryNo, "20261116-不明-001");
  assert.equal(M.nextTemporaryNo([], unknown.counters, { ...values, card: "  " }).temporaryNo, "20261116-不明-002");
  assert.equal(M.nextTemporaryNo([], unknown.counters, { ...values, card: "不明" }).temporaryNo, "20261116-不明-002");
  assert.equal(M.nextTemporaryNo([], unknown.counters, { ...values, date: "2026-11-17", card: "" }).temporaryNo, "20261117-不明-001");
  assert.throws(() => M.nextTemporaryNo([], {}, { ...values, card: null }), /カード/);
  assert.throws(() => M.nextTemporaryNo([], {}, { ...values, date: "2026-02-30" }), /日付/);
  assert.throws(() => M.nextTemporaryNo([], { "20261116-SHA-": 999 }, values), /999/);
});

test("CSV preserves temporary numbers, accepts old headers and rejects conflicting identifiers", () => {
  const old = { ...record({ date: "2026-11-16", opponent: "ABC", normalizedName: M.normalizeName("ABC") }), id: "legacy-uuid",
    temporaryNo: "20261116-SHA-001" };
  const csv = M.toImportCsv([old]);
  assert.match(csv, /"temporary_no"/);
  assert.match(csv, /"20261116-SHA-001"/);
  assert.equal(M.mergeImportCsv([], csv).records[0].temporaryNo, old.temporaryNo);
  assert.equal(M.mergeImportCsv([old], csv).skipped, 1);
  const oldHeader = csv.replace(',"temporary_no"', "").replace(',"20261116-SHA-001"', "");
  assert.equal(M.mergeImportCsv([], oldHeader).records[0].temporaryNo, undefined);
  const collision = { ...old, id: "different-id" };
  assert.throws(() => M.mergeImportCsv([old], M.toImportCsv([collision])), /別のrecord_id/);
  assert.throws(() => M.mergeImportCsv([old], M.toImportCsv([{ ...old, temporaryNo: "20261116-SHA-002" }])), /一致しません/);
  assert.throws(() => M.upsert([old], { ...collision }), /仮No.*重複/);
});

test("official Excel IDs remain distinct and provisional-to-official ambiguity is rejected", () => {
  const values = { date: "2026-11-16", opponent: "ABC" };
  const first = { ...record(values), id: "excel-datano:77" };
  const second = { ...record(values), id: "excel-datano:78" };
  assert.equal(M.mergeImportCsv([first], M.toImportCsv([second])).added, 1);
  const provisional = { ...record(values), id: "app-id", temporaryNo: "20261116-SHA-001" };
  assert.throws(() => M.mergeImportCsv([provisional], M.toImportCsv([first])), /照合方法は未確定/);
});

test("backups and JSON history reject duplicate or malformed provisional numbers", () => {
  const first = { ...record(), id: "first", temporaryNo: "20261116-SHA-001" };
  const second = { ...record(), id: "second", temporaryNo: "20261116-SHA-001" };
  const backup = { schema: 1, records: [first], draft: M.newDraft(), settings: M.defaultSettings };
  M.validateBackup(backup);
  M.validateBackup({ ...backup, temporaryNoCounters: { "20261116-SHA-": 2 } });
  assert.throws(() => M.validateBackup({ ...backup, temporaryNoCounters: { "20261116-SHA-": 1000 } }), /採番情報/);
  assert.throws(() => M.validateBackup({ ...backup, records: [first, second] }), /重複/);
  assert.throws(() => M.mergeHistory([first], { schema: 1, records: [second] }), /重複/);
  assert.throws(() => M.upsert([], { ...first, temporaryNo: "20261116-SHA-000" }), /形式/);
});

test("import-format CSV rejects ambiguous legacy matches atomically", () => {
  const base = { ...record({ date: "2026-11-01", opponent: "ABC", homeShop: "", course: "秋名",
    car: "自車", opponentCar: "相手車" }), status: "pending" };
  const first = { ...base, id: "legacy-1" };
  const second = { ...base, id: "legacy-2" };
  const incoming = { ...record({ date: "2026-11-01", opponent: "ABC", homeShop: "所属店", course: "秋名",
    car: "自車", opponentCar: "相手車" }), id: "excel-datano:7", status: "pending" };
  const before = structuredClone([first, second]);
  assert.throws(() => M.mergeImportCsv([first, second], M.toImportCsv([incoming])), /自動照合できません/);
  assert.deepEqual([first, second], before);
});

test("one-character player search distinguishes shops, resolves aliases, and uses latest identity", () => {
  const old = record({ opponent: "ABC", homeArea: "東京都", team: "旧チーム", date: "2026-01-01" });
  const latest = record({ opponent: "ＡＢＣ", homeShop: "GiGO○○", team: "新チーム", date: "2026-02-01" });
  const other = record({ homeShop: "別の店" });
  const records = [old, latest, other];
  const aliases = { "セガ○○": "GiGO○○" };
  assert.equal(M.playerSuggestions(records, "", aliases).length, 0);
  const results = M.playerSuggestions(records, "a", aliases);
  assert.equal(results.length, 2);
  assert.ok(results.includes(latest.values));
  assert.ok(results.includes(other.values));
  const kana = record({ opponent: "ガレージ" });
  assert.equal(M.playerSuggestions([kana], "が れーじ", {})[0], kana.values);
  assert.equal(M.playerSuggestions([kana], "ｶﾞﾚｰｼﾞ", {})[0], kana.values);
  assert.equal(M.playerSuggestions([old], "A", aliases, old.id).length, 0);
  assert.equal(old.values.team, "旧チーム");
});

test("player suggestions use the latest battle time rather than the last edit time", () => {
  const earlier = { ...record({ date: "2026-12-10", team: "旧チーム" }),
    opponentConfirmedAt: "2026-12-10T10:00:00+09:00", updatedAt: "2026-12-12T00:00:00Z" };
  const later = { ...record({ date: "2026-12-10", team: "新チーム" }),
    opponentConfirmedAt: "2026-12-10T12:00:00+09:00", updatedAt: "2026-12-10T00:00:00Z" };
  assert.equal(M.playerSuggestions([earlier, later], "ABC", {})[0].team, "新チーム");
  assert.equal(M.playerSuggestions([earlier, later], "ABC", {}, later.id)[0].team, "旧チーム");
});

test("player suggestions retain edit-time tie breaks, shop aliases and timestamp validation", () => {
  const first = { ...record({ date: "2026-12-10", team: "旧", homeShop: "旧店" }),
    opponentConfirmedAt: "2026-12-10T10:00:00+09:00", updatedAt: "2026-12-10T11:00:00Z" };
  const second = { ...record({ date: "2026-12-10", team: "新", homeShop: "新店" }),
    opponentConfirmedAt: "2026-12-10T10:00:00+09:00", updatedAt: "2026-12-10T12:00:00Z" };
  const aliases = { 旧店: "新店" };
  const suggestions = M.playerSuggestions([first, second], "ABC", aliases);
  assert.equal(suggestions.length, 1);
  assert.equal(suggestions[0], second.values);
  assert.throws(() => M.playerSuggestions([first, { ...second, opponentConfirmedAt: "invalid" }], "ABC", aliases),
    /対戦時刻の形式が不正/);
});

test("history and suggestions preserve newest input order for equal timestamps", () => {
  const first = { ...record({ date: "2026-12-10", team: "旧" }), updatedAt: "2026-12-10T12:00:00Z" };
  const second = { ...record({ date: "2026-12-10", team: "新" }), updatedAt: first.updatedAt };
  const rows = [first, record({ opponent: "別人" }), second];
  const original = rows.slice();
  assert.deepEqual(M.findHistory(rows, first.values, {}).map(item => item.id), [second.id, first.id]);
  assert.equal(M.playerSuggestions(rows, "ABC", {})[0].team, "新");
  assert.deepEqual(rows, original);
});

test("card slot picker selects garage and manufacturer-grouped vehicles by ID", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "record-poc", "app.js"), "utf8");
  const start = source.indexOf("  function openCardVehiclePicker(");
  const end = source.indexOf("  function settingsTable(", start);
  assert.ok(start >= 0 && end > start);
  const vehicles = [
    { id: "garage", label: "登録車" }, { id: "toyota", label: "トヨタ車" },
    { id: "initiald", label: "頭文字車" }, { id: "unknown", label: "未分類車" }
  ];
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      value: "", children: [], hidden: false, disabled: false, textContent: "",
      get childElementCount() { return this.children.length; },
      replaceChildren(...children) { this.children = children; },
      showModal() { this.open = true; }, close() { this.open = false; }
    });
    return elements.get(id);
  };
  let selected;
  const context = vm.createContext({
    slotCard: { garage: [{ vehicleId: "garage" }] },
    slotCatalog: { common: { vehicles } },
    slotVehicleIds: ["garage", "", ""],
    state: { settings: {} },
    C: { vehicleGroups: () => [
      { manufacturer: "TOYOTA", values: ["トヨタ車"] },
      { manufacturer: "頭文字D", values: ["頭文字車"] }
    ] },
    document: {
      createElement: tag => ({
        tagName: tag, textContent: "", children: [], attributes: {},
        classList: { toggle() {} },
        setAttribute(name, value) { this.attributes[name] = value; },
        append(...children) { this.children.push(...children); }
      })
    },
    $: element,
    renderCardSlotValues: value => { selected = Array.from(value); }
  });
  vm.runInContext(source.slice(start, end), context);
  context.openCardVehiclePicker(0);
  const garage = element("garageSlotVehicles").children;
  assert.deepEqual(garage.map(button => button.textContent), ["未登録", "登録車"]);
  assert.equal(garage[1].attributes["aria-current"], "true");
  assert.equal(element("allSlotVehicles").children.length, 0);
  element("otherSlotVehicles").open = true;
  element("otherSlotVehicles").ontoggle();
  const manufacturers = element("allSlotVehicles").children;
  assert.deepEqual(manufacturers.map(group => group.children[0].textContent),
    ["TOYOTA", "頭文字D", "メーカー未分類"]);
  assert.equal(manufacturers[1].tagName, "details");
  assert.equal(manufacturers[1].children[1].textContent, "頭文字車");
  manufacturers[1].children[1].onclick();
  assert.deepEqual(selected, ["initiald", "", ""]);
  context.openCardVehiclePicker(0);
  assert.equal(element("allSlotVehicles").children.length, 3);
  element("garageSlotVehicles").children[0].onclick();
  assert.deepEqual(selected, ["", "", ""]);
});

test("battle entry shows latest saved notes as placeholders and highlights empty requested fields", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "record-poc", "app.js"), "utf8");
  const start = source.indexOf("  function renderHistory() {");
  const end = source.indexOf("    const at = M.hasCurrentOpponentTime", start);
  const highlighted = source.match(/  const highlightedFields = \[[\s\S]*?\];/);
  assert.ok(start >= 0 && end > start && highlighted);
  const older = { ...record({ date: "2026-12-10", nameNote: "古いCN", note: "古いメモ" }),
    opponentConfirmedAt: "2026-12-10T10:00:00+09:00" };
  const middle = { ...record({ date: "2026-12-10", nameNote: "マスターのCN", note: "" }),
    id: "excel-datano:1", opponentConfirmedAt: "2026-12-10T11:00:00+09:00" };
  const latest = { ...record({ date: "2026-12-10", nameNote: "前回CN", note: "前回のメモ" }),
    opponentConfirmedAt: "2026-12-10T12:00:00+09:00" };
  const draft = record({ date: "2026-12-11", nameNote: "今回入力", note: "編集中のメモ", team: "現在のチーム" });
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      value: id === "field-nameNote" ? "今回入力" : "",
      placeholder: "",
      getAttribute() { return "false"; },
      classList: { toggle(name, enabled) { this[name] = enabled; } }
    });
    return elements.get(id);
  };
  const context = vm.createContext({
    M,
    state: { records: [middle, older, latest, draft], draft, settings: { shopAliases: {} } },
    $: element,
    renderCatalogWarnings() {}
  });
  vm.runInContext(highlighted[0] + "\n" + source.slice(start, end) + "\n  }", context);
  context.renderHistory();
  assert.equal(element("field-nameNote").placeholder, "過去：前回CN");
  assert.equal(element("field-note").placeholder, "前回：前回のメモ");
  assert.equal(element("field-nameNote").value, "今回入力");
  assert.equal(context.state.draft.values.note, "編集中のメモ");
  context.state.records = [middle, older, latest];
  context.renderHistory();
  assert.equal(element("field-nameNote").placeholder, "過去：前回CN");
  assert.equal(element("field-note").placeholder, "前回：前回のメモ");
  context.state.records.push(draft);
  latest.values.nameNote = "";
  context.renderHistory();
  assert.equal(element("field-nameNote").placeholder, "過去：マスターのCN");
  context.state.records = [middle, older, latest];
  context.renderHistory();
  assert.equal(element("field-nameNote").placeholder, "過去：マスターのCN");
  context.state.records.push(draft);
  middle.values.nameNote = "";
  context.renderHistory();
  assert.equal(element("field-nameNote").placeholder, "過去：古いCN");
  assert.equal(element("field-nameNote").value, "今回入力");
  assert.equal(element("field-note").placeholder, "前回：前回のメモ");
  older.values.nameNote = "";
  context.renderHistory();
  assert.equal(element("field-nameNote").placeholder, "");
  assert.equal(element("field-opponent").classList["needs-entry"], false);
  assert.equal(element("field-car").classList["needs-entry"], undefined);
  assert.equal(element("field-opponentCar").classList["needs-entry"], true);
  assert.equal(element("field-course").classList["needs-entry"], true);
  assert.equal(element("opponentManufacturer").classList["needs-entry"], true);
  element("opponentManufacturer").value = "manufacturer:TOYOTA";
  context.renderHistory();
  assert.equal(element("opponentManufacturer").classList["needs-entry"], false);
  assert.equal(element("field-opponentCar").classList["needs-entry"], true);
  context.state.draft.values.opponentCar = "車種";
  context.state.draft.values.homeShop = "";
  context.renderHistory();
  assert.equal(element("field-opponentCar").classList["needs-entry"], false);
  assert.equal(element("field-nameNote").placeholder, "");
});

test("entry warning permits saving or editing with any missing fields", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "record-poc", "app.js"), "utf8");
  const start = source.indexOf("  function confirmMissingEntry(values)");
  const end = source.indexOf('  $("entryWarningEdit").onclick', start);
  const highlighted = source.match(/  const highlightedFields = \[[\s\S]*?\];/);
  assert.ok(start >= 0 && end > start && highlighted);
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, { textContent: "", hidden: false, disabled: false });
    return elements.get(id);
  };
  const dialog = element("entryWarning");
  dialog.addEventListener = (name, callback) => { dialog.onclose = callback; };
  dialog.showModal = () => { dialog.open = true; };
  const context = vm.createContext({ M, $: element, fieldTitles: {}, Promise });
  vm.runInContext(highlighted[0] + "\n" + source.slice(start, end), context);
  const values = { ...M.newDraft().values, date: "2026-12-25", opponent: "相手", card: "" };
  let result = context.confirmMissingEntry(values);
  assert.equal(element("entryWarningSave").disabled, false);
  dialog.returnValue = "edit"; dialog.onclose();
  assert.equal(await result, false);
  values.card = "CARD";
  result = context.confirmMissingEntry(values);
  assert.equal(element("entryWarningSave").disabled, false);
  assert.match(element("entryWarningMessage").textContent, /コース/);
  dialog.returnValue = "save"; dialog.onclose();
  assert.equal(await result, true);
});

test("incomplete records preserve unknown-card numbers and allocate after the date is edited", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "record-poc", "app.js"), "utf8");
  const start = source.indexOf('  $("entryForm").onsubmit');
  const end = source.indexOf('  $("undoEntry").onclick', start);
  const editStart = source.indexOf('  $("recordEditorForm").onsubmit');
  const editEnd = source.indexOf('  $("historyPrevious").onclick', editStart);
  assert.ok(start >= 0 && end > start && editStart >= 0 && editEnd > editStart);
  for (const missing of [["opponent"], ["date"], ["card"], ["date", "card", "opponent"]]) {
    const draft = record({ date: "2026-12-25", card: "CARD" });
    for (const key of missing) draft.values[key] = "";
    const elements = new Map();
    const element = id => {
      if (!elements.has(id)) elements.set(id, { checked: false, textContent: "", getAttribute: () => "false" });
      return elements.get(id);
    };
    let task, saved;
    const context = vm.createContext({
      M, C, $, structuredClone, Date,
      state: { records: [], draft, settings: { ...structuredClone(M.defaultSettings), shopAliases: {} } },
      checkboxes: ["choice", "night", "random"], confirmMissingEntry: async () => true,
      run: fn => { task = fn(); }, persist: async next => { saved = structuredClone(next); },
      newSessionDraft: () => M.newDraft(), clearDraftUndo() {}, renderDraft() {}, renderRecords() {},
      renderHistory() {}, renderSummary() {}, editingRecordId: draft.id,
      editorValues: () => ({ ...context.state.records[0].values, date: "2026-12-25" })
    });
    function $(id) { return element(id); }
    vm.runInContext(source.slice(start, end) + source.slice(editStart, editEnd), context);
    element("entryForm").onsubmit({ preventDefault() {} });
    await task;
    const savedRecord = saved.records[0];
    assert.equal(savedRecord.values.opponent, draft.values.opponent);
    const expected = `20261225-${missing.includes("card") ? "不明" : "CARD"}-001`;
    assert.equal(savedRecord.temporaryNo, missing.includes("date") ? undefined : expected);
    assert.equal(savedRecord.values.card, draft.values.card);
    M.validateBackup({ schema: 1, records: saved.records, draft: saved.draft, settings: saved.settings });
    const restored = M.mergeImportCsv([], M.toImportCsv(saved.records)).records;
    assert.equal(restored.length, 1);
    assert.equal(restored[0].temporaryNoPending, savedRecord.temporaryNoPending);
    M.toExcelCsv(saved.records);
    M.viewerSnapshot(saved.records, saved.draft.values, {}, Date.now());
    element("recordEditor").close = () => {};
    context.state.records = restored;
    element("recordEditorForm").onsubmit({ preventDefault() {} });
    await task;
    assert.equal(saved.records[0].temporaryNo, expected);
    assert.equal(saved.records[0].temporaryNoPending, undefined);
    assert.equal(saved.records[0].id, draft.id);
    if (missing.includes("card")) {
      context.editingRecordId = draft.id;
      context.editorValues = () => ({ ...context.state.records[0].values, card: "CARD" });
      element("recordEditorForm").onsubmit({ preventDefault() {} });
      await task;
      assert.equal(saved.records[0].values.card, "CARD");
      assert.equal(saved.records[0].temporaryNo, expected);
    }
  }
});

test("record editor groups vehicle and shop choices without losing manual or historical values", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "record-poc", "app.js"), "utf8");
  const start = source.indexOf("  function groupedEditorPicker(");
  const end = source.indexOf("  function openRecordEditor(", start);
  assert.ok(start >= 0 && end > start);
  const element = tag => ({
    tagName: tag, children: [], open: false, textContent: "",
    append(...children) { this.children.push(...children); }
  });
  const context = vm.createContext({
    state: { settings: { shopsByArea: { "東京都": ["店舗A"], "大阪府": ["店舗B"] } } },
    C: { vehicleGroups: () => [{ manufacturer: "TOYOTA", values: ["車A"] }] },
    document: { createElement: element },
    Option: function (text, value) { this.text = text; this.value = value; this.dataset = {}; }
  });
  vm.runInContext(source.slice(start, end), context);
  const makeInput = () => ({
    options: [{ value: "", dataset: {} }, { value: "旧値", dataset: {} }, { value: "", dataset: { manual: "true" } }],
    selectedIndex: 1,
    get selectedOptions() { return [this.options[this.selectedIndex]]; },
    get value() { return this.selectedOptions[0].value; },
    set value(value) { this.selectedIndex = this.options.findIndex(option => option.value === value); },
    add(option) { this.options.push(option); }
  });
  const input = makeInput(), manual = { hidden: true, value: "", focus() {} };
  const shop = context.groupedEditorPicker("battleShop", input, manual, [["旧値", "旧値"]]);
  assert.deepEqual(shop.children.slice(3).map(item => item.children[0].textContent), ["東京都", "大阪府", "エリア未分類"]);
  shop.children[3].children[1].onclick();
  assert.equal(input.value, "店舗A");
  shop.children[2].onclick();
  assert.equal(input.selectedOptions[0].dataset.manual, "true");
  assert.equal(manual.value, "店舗A");
  const vehicle = context.groupedEditorPicker("opponentCar", makeInput(), { hidden: true, value: "", focus() {} }, [["旧値", "旧値"]]);
  assert.deepEqual(vehicle.children.slice(3).map(item => item.children[0].textContent), ["TOYOTA", "メーカー未分類"]);
});

test("battle history indents the empty message but not the results table", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "record-poc", "app.js"), "utf8");
  const start = source.indexOf('    $("history").classList.toggle("history-empty"');
  const end = source.indexOf("  function updateColumnFilter(", start);
  assert.ok(start >= 0 && end > start);
  const history = {
    classList: { toggle(_name, enabled) { history.empty = enabled; } },
    replaceChildren() { this.content = null; },
    append(content) { this.content = content; }
  };
  const table = {};
  const context = vm.createContext({
    records: [], saved: {}, $: () => history,
    document: { createTextNode: text => text },
    recordsTable: () => table
  });
  vm.runInContext("function renderHistoryResult() {\n" + source.slice(start, end), context);
  context.renderHistoryResult();
  assert.equal(history.empty, true);
  assert.equal(history.content, "該当する過去対戦はありません。");
  context.records.push({});
  context.renderHistoryResult();
  assert.equal(history.empty, false);
  assert.equal(history.content, table);
});

test("team search combines past records and settings, deduplicates normalized names", () => {
  const r = record({ team: "Ｔｅａｍ甲" });
  assert.deepEqual(M.teamSuggestions([r], ["Team甲", "Team乙", "別"], "t"), ["Ｔｅａｍ甲", "Team乙"]);
  assert.deepEqual(M.teamSuggestions([r], [], ""), []);
  assert.deepEqual(M.teamSuggestions([r], [], "甲", r.id), []);
});

test("player selection copies latest affiliations and battle shop, allows edits, and preserves past records", () => {
  const first = record({ team: "以前のチーム", teamShop: "以前のチーム店舗" });
  const last = record({ team: "前回チーム", teamShop: "前回チーム店舗", homeArea: "福井県",
    battleArea: "大阪府", battleShop: "前回対戦店", course: "前回コース", car: "前回自車", opponentCar: "前回相手車" });
  const candidate = M.playerSuggestions([first, last], "A", {})[0];
  assert.equal(candidate, last.values);
  const draft = record({ team: "別の相手のチーム", battleArea: "東京都", battleShop: "今回対戦店", course: "今回コース" });
  const applied = M.applyPlayerCandidate(draft.values, candidate);
  for (const key of ["opponent", "homeArea", "homeShop", "team", "teamShop", "battleArea", "battleShop"]) assert.equal(applied[key], candidate[key]);
  for (const key of ["course", "car", "opponentCar"]) assert.equal(applied[key], candidate[key]);
  assert.equal(applied.win, "");
  applied.battleShop = "今回の修正店舗";
  assert.equal(last.values.battleShop, "前回対戦店");
  assert.equal(draft.values.battleShop, "今回対戦店");
  const noBattle = M.applyPlayerCandidate(draft.values, { ...candidate, battleArea: "", battleShop: "" });
  assert.equal(noBattle.battleArea, "東京都");
  assert.equal(noBattle.battleShop, "今回対戦店");
  const areaOnly = M.applyPlayerCandidate(draft.values, { ...candidate, battleShop: "" });
  assert.equal(areaOnly.battleArea, "大阪府");
  assert.equal(areaOnly.battleShop, "");
  applied.team = "今回の修正";
  assert.equal(last.values.team, "前回チーム");
  assert.equal(draft.values.team, "別の相手のチーム");
  const empty = M.applyPlayerCandidate(applied, { ...candidate, team: "", teamShop: "" });
  assert.equal(empty.team, "");
  assert.equal(empty.teamShop, "");
});

test("paste uses exact player identity for previous values and never copies a previous result into this match", () => {
  const old = record({ opponent: "ABC", team: "チーム", teamShop: "チーム店", course: "コース",
    car: "自車", opponentCar: "相手車", opponentStars: "★", battleArea: "大阪府", battleShop: "対戦店",
    nameNote: "HISTORICAL_CN", note: "HISTORICAL_NOTE" });
  const values = M.newDraft().values;
  const result = M.applyPasteWithHistory(values, "★★★★\tＡＢＣ\t東京都\tGiGO○○", [old],
    { "セガ○○": "GiGO○○" });
  assert.equal(result.matched, true);
  for (const key of ["team", "teamShop", "course", "car", "opponentCar", "battleArea", "battleShop"]) {
    assert.equal(result.values[key], old.values[key]);
  }
  assert.equal(result.values.opponentStars, "★★★★");
  assert.equal(result.values.homeShop, "GiGO○○");
  assert.equal(result.values.homeArea, "東京都");
  assert.equal(result.values.win, "");
  assert.equal(result.values.nameNote, "");
  assert.equal(result.values.note, "");
  assert.equal(old.values.win, "1");
  for (const text of ["★\tAB\t東京都\tセガ○○", "★\tABC\t東京都\t別店", "★\tABC\t東京都\t"]) {
    assert.equal(M.applyPasteWithHistory(values, text, [old], {}).matched, false);
  }
  assert.equal(M.applyPasteWithHistory(values, "★\tABC\t東京都\tセガ○○", [old], {}, old.id).matched, false);
});

test("prefecture shop settings validate and old backups remain compatible", () => {
  assert.equal(M.prefectures.length, 47);
  M.validateSettings({ ...M.defaultSettings, shopsByArea: { "東京都": ["店舗A"], HKG: ["店舗B"] } });
  for (const shopsByArea of [null, [], { "東京都": "店舗A" }, { "東京都": [1] }, { "": [] }]) {
    assert.throws(() => M.validateSettings({ ...M.defaultSettings, shopsByArea }));
  }
  const legacy = structuredClone(M.defaultSettings);
  delete legacy.shopsByArea;
  M.validateBackup({ schema: 1, records: [], draft: M.newDraft(), settings: legacy });
});

test("history import appends without overwriting existing records or duplicating a second import", () => {
  const existing = record({ team: "保持" });
  const incoming = record();
  const data = { schema: 1, records: [incoming, { ...existing, values: { ...existing.values, team: "上書き禁止" } }] };
  const result = M.mergeHistory([existing], data);
  assert.equal(result.length, 2);
  assert.equal(result[0].values.team, "保持");
  assert.deepEqual(M.mergeHistory(result, data), result);
  assert.equal(existing.values.team, "保持");
  assert.throws(() => M.mergeHistory(result, { schema: 1, records: [incoming, {}] }));
});

test("master history replaces formal records and finalizes only exact provisional number matches", () => {
  const corrected = { ...record({ note: "wrong" }), id: "excel-datano:37224" };
  const removed = { ...record(), id: "excel-datano:37225" };
  const local = { ...record({ note: "keep local" }), temporaryNo: "20261117-CARD-001" };
  const adopted = { ...record({ note: "before Excel" }), temporaryNo: "20261117-CARD-002" };
  const legacy = record({ note: "legacy local without a provisional number" });
  const existing = [corrected, removed, local, adopted, legacy], before = structuredClone(existing);
  const data = { schema: 1, masterType: "OPPONENT_Master", records: [
    { ...corrected, values: { ...corrected.values, note: "fixed by Excel" } },
    { ...record({ opponent: "CORRECTED NAME", date: "2026-11-18" }),
      id: "excel-datano:37226", temporaryNo: adopted.temporaryNo }
  ] };
  const original = structuredClone(data);
  const result = M.replaceHistory(existing, data);
  assert.deepEqual(result, { records: [...data.records, local, legacy],
    added: 1, updated: 1, removed: 1, finalized: 1, retained: 2 });
  assert.deepEqual(existing, before);
  assert.deepEqual(data, original);
  assert.deepEqual(M.replaceHistory(result.records, data), {
    records: result.records, added: 0, updated: 0, removed: 0, finalized: 0, retained: 2
  });
  const empty = M.replaceHistory(existing, { ...data, records: [] });
  assert.deepEqual(empty.records, [local, adopted, legacy]);
  assert.equal(empty.removed, 2);
});

test("master history rejects duplicate and nonformal identifiers atomically", () => {
  const local = { ...record(), temporaryNo: "20261117-CARD-001" }, before = structuredClone(local);
  const formal = { ...record(), id: "excel-datano:1", temporaryNo: local.temporaryNo };
  for (const [incoming, error] of [
    [[formal, structuredClone(formal)], /Data_No.*重複/],
    [[formal, { ...formal, id: "excel-datano:2" }], /仮No.*重複/],
    [[local], /正式/],
    [[{ ...formal, values: { ...formal.values, date: "" } }], /日付/]
  ]) {
    assert.throws(() => M.replaceHistory([local], { schema: 1, masterType: "OPPONENT_Master", records: incoming }), error);
    assert.deepEqual(local, before);
  }
  assert.throws(() => M.replaceHistory([local], { schema: 1, records: [] }), /形式/);
});

test("master accepts Data_No. without a provisional number and never guesses a local duplicate", () => {
  const local = record({ opponent: "KOK" });
  const official = { ...record({ opponent: "KOK" }), id: "excel-datano:42" };
  const master = { schema: 1, masterType: "OPPONENT_Master", records: [official] };
  const result = M.replaceHistory([local], master);
  assert.deepEqual(result.records, [official, local]);
  assert.equal(result.added, 1);
  assert.equal(result.finalized, 0);
  assert.equal(M.replaceHistory(result.records, master).added, 0);
});

test("autofill covers agreed fields while retaining current session fields and entered notes", () => {
  const previous = record();
  const current = record();
  for (const [key] of M.fields) {
    previous.values[key] = `past-${key}`;
    current.values[key] = `current-${key}`;
  }
  const retained = ["date", "card", "myRank", "myStars", "season", "round", "nameNote", "note"];
  const filled = M.applyPlayerCandidate(current.values, previous.values);
  for (const [key] of M.fields) {
    if (retained.includes(key)) assert.equal(filled[key], current.values[key]);
    else if (key === "win") assert.equal(filled[key], "");
    else if (key === "normalizedName") assert.equal(filled[key], M.normalizeName(previous.values.opponent));
    else assert.equal(filled[key], previous.values[key]);
  }
  assert.equal(current.values.note, "current-note");
  assert.equal(previous.values.win, "past-win");
});

test("opponent selection keeps current notes for Excel CSV instead of copying historical notes", () => {
  const previous = record({ nameNote: "HISTORICAL_CN", note: "HISTORICAL_NOTE" });
  const current = record({ nameNote: "ENTERED_CN", note: "ENTERED_NOTE" });
  const selected = { ...current, values: M.applyPlayerCandidate(current.values, previous.values) };
  const csv = M.toExcelCsv([selected]);
  assert.ok(csv.includes('"ENTERED_CN","ENTERED_NOTE"'));
  assert.ok(!csv.includes("HISTORICAL_CN"));
  assert.ok(!csv.includes("HISTORICAL_NOTE"));
  const empty = M.applyPlayerCandidate(record().values, previous.values);
  assert.equal(empty.nameNote, "");
  assert.equal(empty.note, "");
  assert.equal(previous.values.note, "HISTORICAL_NOTE");
});

test("course history uses same opponent and course, latest result including unknown, and excludes edited record", () => {
  const win = record({ course: "土坂(雪)：往路", win: "1", date: "2026-01-01" });
  const loss = record({ course: "土坂(雪)：往路", win: "0", date: "2026-01-02" });
  const different = record({ course: "秋名：下", win: "1", date: "2026-01-03" });
  const records = [win, loss, different, record({ homeShop: "別の店", course: loss.values.course })];
  assert.equal(M.previousCourseMatch(records, win.values, {}), loss);
  assert.equal(M.previousCourseMatch(records, different.values, {}), different);
  assert.equal(M.previousCourseMatch(records, win.values, {}, loss.id), win);
  assert.equal(M.previousCourseMatch(records, { ...win.values, course: "記録なし" }, {}), undefined);
  const unknown = record({ course: win.values.course, win: "", date: "2026-01-04" });
  assert.equal(M.previousCourseMatch([...records, unknown], win.values, {}), unknown);
});

test("previous result treats an absent win flag as a loss only when a record exists", () => {
  assert.equal(M.previousOutcome(undefined), undefined);
  assert.equal(M.previousOutcome(record({ win: "1" })), "1");
  for (const win of ["", "0", "other"]) {
    const r = record({ win });
    assert.equal(M.previousOutcome(r), "0");
    assert.equal(r.values.win, win);
  }
});

test("unknown player clears all opponent fields and result while preserving current session values", () => {
  const previous = record();
  for (const [key] of M.fields) previous.values[key] = `old-${key}`;
  const applied = M.applyUnknownPlayer(previous.values, " 新規相手 ");
  const retained = ["date", "card", "myRank", "myStars", "season", "round"];
  for (const [key] of M.fields) {
    if (key === "opponent" || key === "normalizedName") assert.equal(applied[key], "新規相手");
    else if (key === "opponentRank") assert.equal(applied[key], previous.values.myRank);
    else if (key === "opponentStars") assert.equal(applied[key], previous.values.myStars);
    else assert.equal(applied[key], retained.includes(key) ? previous.values[key] : "");
  }
  assert.equal(previous.values.team, "old-team");
});

test("unmatched Viewer paste never carries previous opponent details into a new player", () => {
  const previous = record({ team: "旧チーム", course: "旧コース", car: "旧車",
    battleArea: "大阪府", battleShop: "旧店", note: "旧メモ" });
  const result = M.applyPasteWithHistory(previous.values, "★★\t新規相手\t東京都\t新規所属店", [], {});
  assert.equal(result.matched, false);
  assert.equal(result.values.opponent, "新規相手");
  assert.equal(result.values.battleArea, "東京都");
  assert.equal(result.values.opponentStars, "★★");
  assert.equal(result.values.opponentRank, previous.values.myRank);
  for (const key of ["team", "course", "car", "battleShop", "note", "win"]) assert.equal(result.values[key], "");
  assert.equal(previous.values.course, "旧コース");
});

test("opponent rank defaults to own rank without overwriting manual or historical rank", () => {
  const values = { ...M.newDraft().values, myRank: "RUBY" };
  const first = M.syncDefaultOpponentRank(values, "");
  assert.equal(first.opponentRank, "RUBY");
  assert.equal(M.syncDefaultOpponentRank({ ...first, myRank: "PRIDE" }, "RUBY").opponentRank, "PRIDE");
  assert.equal(M.syncDefaultOpponentRank({ ...first, myRank: "PRIDE", opponentRank: "BLUE" }, "RUBY").opponentRank, "BLUE");
  assert.equal(M.syncDefaultOpponentRank({ ...first, myRank: "PRIDE", opponent: "PLAYER" }, "RUBY").opponentRank, "RUBY");
  const candidate = record({ opponentRank: "BLUE" }).values;
  assert.equal(M.applyPlayerCandidate(first, candidate).opponentRank, "BLUE");
  assert.equal(M.applyPlayerCandidate(first, { ...candidate, opponentRank: "" }).opponentRank, "RUBY");
});

test("star and PRIDE controls honor bounds, empty defaults and explicit invalid input", () => {
  const values = { ...M.newDraft().values, myRank: "ルビー", myStars: "★★★★",
    opponentRank: "ルビー", opponentStars: "" };
  const original = structuredClone(values);
  assert.equal(M.adjustRankStars(values, "opponentStars", 1).opponentStars, "★★★★★");
  assert.equal(M.adjustRankStars(values, "opponentStars", -1).opponentStars, "★★★");
  assert.equal(M.adjustRankStars({ ...values, myStars: "★" }, "myStars", -1).myStars, "★");
  assert.equal(M.adjustRankStars({ ...values, myStars: "★★★★ ★★★★" }, "myStars", 1).myStars, "★★★★★★★★");
  assert.equal(M.adjustRankStars({ ...values, myStars: "" }, "myStars", 1).myStars, "★");
  assert.equal(M.adjustRankStars({ ...values, myStars: "" }, "myStars", -1).myStars, "");
  const pride = { ...values, opponentRank: "PRIDE" };
  assert.equal(M.adjustRankStars(pride, "opponentStars", 1).opponentStars, "1");
  const down = M.adjustRankStars(pride, "opponentStars", -1);
  assert.equal(down.opponentRank, "ルビー");
  assert.equal(down.opponentStars, "★★★★★★★★");
  assert.equal(M.adjustRankStars({ ...pride, opponentStars: "1" }, "opponentStars", -1).opponentStars, "1");
  assert.equal(M.adjustRankStars({ ...pride, opponentStars: "1234" }, "opponentStars", 1).opponentStars, "1235");
  assert.throws(() => M.adjustRankStars({ ...pride, opponentStars: "bad" }, "opponentStars", 1), /数値/);
  assert.throws(() => M.adjustRankStars({ ...values, myStars: "★★★★★★★★★" }, "myStars", 1), /1～8/);
  assert.match(M.rankStarsError("PRIDE", "0"), /1以上/);
  assert.deepEqual(values, original);
});

test("opponent stars follow own defaults but preserve manual and historical input", () => {
  const values = { ...M.newDraft().values, myRank: "ルビー", myStars: "★★★★" };
  const first = M.syncDefaultOpponentRank(values, "", "");
  assert.equal(first.opponentStars, "★★★★");
  assert.equal(M.hasMatchDraft({ ...M.newDraft(), values: first }), false);
  const changed = { ...first, myStars: "★★★★★" };
  assert.equal(M.syncDefaultOpponentRank(changed, "ルビー", "★★★★").opponentStars, "★★★★★");
  assert.equal(M.syncDefaultOpponentRank({ ...changed, opponentStars: "★★" }, "ルビー", "★★★★").opponentStars, "★★");
  assert.equal(M.syncDefaultOpponentRank({ ...changed, opponent: "ABC" }, "ルビー", "★★★★").opponentStars, "★★★★");
  assert.equal(M.applyPlayerCandidate(first, record({ opponentRank: "ルビー", opponentStars: "★★" }).values).opponentStars, "★★");
});

test("numeric Viewer paste sets PRIDE even when a matched history has a different rank", () => {
  const values = { ...M.newDraft().values, myRank: "ルビー", myStars: "★★★★" };
  const history = record({ opponentRank: "ルビー", opponentStars: "★★" });
  for (const records of [[], [history]]) {
    const applied = M.applyPasteWithHistory(values, "1234\tABC\t東京都\tセガ○○", records, {});
    assert.equal(applied.values.opponentRank, "PRIDE");
    assert.equal(applied.values.opponentStars, "1234");
  }
  assert.equal(M.applyPaste(values, "1234\tABC\t東京都\tセガ○○").opponentRank, "PRIDE");
  assert.equal(M.applyPaste(values, "★★\tABC\t東京都\tセガ○○").opponentRank, values.opponentRank);
});

test("rank breakdowns combine normalized stars and order by battle time, not edit time", () => {
  const make = (myStars, time, win) => ({ ...record({ card: "A", season: "S", round: "R",
    date: "2026-12-06", myRank: "ルビー", myStars, win }),
    opponentConfirmedAt: `2026-12-06T${time}+09:00` });
  const rows = [make("★★★★ ★★★", "09:00:00", "1"), make("★★★★★★", "10:00:00", "0"),
    { ...make("★★★★★★★", "11:00:00", "1"), id: "excel-datano:1" },
    { ...make("★★★★★", "08:00:00", ""), updatedAt: "2099-01-01" }];
  const original = structuredClone(rows);
  const round = M.summarizePivot(rows, ["A"])[0].rounds[0];
  for (const card of [round.cards[0], round.days[0].cards[0]]) {
    assert.deepEqual(card.ranks.map(rank => [rank.stars, rank.wins, rank.total, rank.unknown]), [
      ["★★★★★★★", 2, 2, 0], ["★★★★★★", 0, 1, 0], ["★★★★★", 0, 1, 1]
    ]);
    assert.equal(card.total, 4);
    assert.equal(card.wins, 2);
  }
  assert.deepEqual(rows, original);
});

test("course summaries group attributes, courses, cards and ranks without changing existing totals", () => {
  const make = (course, card, stars, win, time) => ({
    ...record({ season: "S1", round: "1st", date: "2026-12-06", course, card, myRank: "RUBY", myStars: stars, win }),
    opponentConfirmedAt: `2026-12-06T${time}+09:00`
  });
  const rows = [
    make("A", "B", "★", "1", "08:00:00"),
    make("A", "A", "★★", "0", "09:00:00"),
    make("A", "A", "★ ★", "1", "10:00:00"),
    make("B", "A", "★", "", "11:00:00"),
    make("D", "A", "★", "1", "07:00:00"),
    make("Old", "A", "★", "1", "12:00:00")
  ];
  const definitions = [
    { label: "D", courseAttribute: "テクニカル" }, { label: "B", courseAttribute: "テクニカル" },
    { label: "A", courseAttribute: "高速" }
  ];
  const before = structuredClone({ rows, definitions });
  const round = M.summarizePivot(rows, ["B", "A"], definitions)[0].rounds[0];
  assert.deepEqual(round.courseGroups.map(group => [group.name, group.wins, group.total, group.unknown]), [
    ["テクニカル", 1, 2, 1], ["高速", 2, 3, 0], ["", 1, 1, 0]
  ]);
  assert.deepEqual(round.courseGroups[0].courses.map(course => course.name), ["D", "B"]);
  const course = round.courseGroups[1].courses[0];
  assert.deepEqual(course.cards.map(card => card.name), ["B", "A"]);
  assert.deepEqual(course.cards[1].ranks.map(rank => [rank.stars, rank.wins, rank.total]), [["★★", 1, 2]]);
  assert.deepEqual([round.wins, round.total, round.unknown], [4, 6, 1]);
  assert.equal(round.cards.reduce((sum, card) => sum + card.total, 0), round.total);
  assert.equal(round.days[0].total, round.total);
  assert.deepEqual({ rows, definitions }, before);
});

test("course summaries keep missing classifications and historical courses instead of guessing from names", () => {
  const rows = ["高速コース", ""].map(course => record({ season: "S1", round: "1st", course, win: "1" }));
  const groups = M.summarizePivot(rows, [], [{ label: "高速コース", courseAttribute: null }])[0].rounds[0].courseGroups;
  assert.equal(groups.length, 1);
  assert.equal(groups[0].name, "");
  assert.equal(groups[0].total, 2);
  assert.deepEqual(new Set(groups[0].courses.map(course => course.name)), new Set(["高速コース", ""]));
  assert.equal(M.summarizePivot(rows, [])[0].rounds[0].courseGroups[0].total, 2);
});

test("team summaries count saved official and app records, preserve shops and deduplicate members", () => {
  const make = (id, opponent, time, win, teamShop = "TeamShop", homeShop = "Shop") => ({
    ...record({ opponent, homeShop, team: "Team", teamShop, win, date: "2026-12-06" }),
    id, opponentConfirmedAt: `2026-12-06T${time}+09:00`
  });
  const rows = [make("excel-datano:1", "ＡＢＣ", "09:00:00", "1"),
    make("app-1", "ABC", "10:00:00", "0"),
    make("app-2", "ABC", "11:00:00", "", "TeamShop", "OtherShop"),
    make("app-3", "New", "12:00:00", "1", "RenamedTeamShop")];
  const original = structuredClone(rows);
  const teams = M.summarizeTeams(rows);
  assert.deepEqual(teams.map(team => [team.teamShop, team.wins, team.total, team.unknown]), [
    ["RenamedTeamShop", 1, 1, 0], ["TeamShop", 1, 3, 1]
  ]);
  assert.deepEqual(teams[1].members.map(member => [member.opponent, member.homeShop]), [
    ["ABC", "OtherShop"], ["ABC", "Shop"]
  ]);
  assert.deepEqual(teams.flatMap(team => team.members.map(member => [member.homeShop, member.wins, member.total, member.unknown])), [
    ["Shop", 1, 1, 0], ["OtherShop", 0, 1, 1], ["Shop", 1, 2, 0]
  ]);
  assert.deepEqual(rows, original);
});

test("season settings accept lists and remain compatible with older backups", () => {
  M.validateSettings({ ...M.defaultSettings, seasons: ["シーズン6"] });
  assert.throws(() => M.validateSettings({ ...M.defaultSettings, seasons: "シーズン6" }));
  const legacy = structuredClone(M.defaultSettings);
  delete legacy.seasons;
  M.validateBackup({ schema: 1, records: [], draft: M.newDraft(), settings: legacy });
});
