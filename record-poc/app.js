/* global RecordModel, RecordStorage, RecordCatalog, RecordMaintenance, RecordBackgrounds */
(async function () {
  "use strict";
  const M = RecordModel;
  const S = RecordStorage;
  const C = RecordCatalog;
  const maintenance = RecordMaintenance;
  const $ = id => document.getElementById(id);
  $("appVersion").textContent = `V${maintenance.version}`;
  let state, db, backgrounds, revision = 0, pending = 0, failure = null, busy = false, opponentEdited = false;
  let backgroundSaving = false;
  let draftUndo = null;
  let resetComplete = false;
  let historyPage = 0;
  const historyDateFilter = document.createElement("select");
  const historyOpponentFilter = document.createElement("select");
  const historyOpponentSearch = document.createElement("input");
  const historyOpponentControls = document.createElement("div");
  const historyOpponentToggle = document.createElement("button");
  const historyOpponentOptions = document.createElement("div");
  const historyCardFilter = document.createElement("select");
  const detailsOpen = new Map();
  const sectionTabs = {
    viewer: [["viewer", "１．Viewer"], ["wave", "２．MATCHING WAVE"]],
    entry: [["round", "１．ラウンド情報"], ["card", "２．カード情報"], ["battle", "３．対戦情報"]],
    summary: [["cards", "１．カード別"], ["days", "２．日別"], ["courses", "３．コース別"], ["history", "４．対戦相手"], ["teams", "５．対戦チーム"]],
    settings: [["master", "１．マスター登録"], ["display", "２．画面設定"], ["backup", "３．バックアップ"], ["maintenance", "４．保守・データ管理"]]
  };
  const viewerUrl = "https://pand-gthb.github.io/initialdac-round-data-auto-json-00/";
  const viewerOrigin = new URL(viewerUrl).origin;
  const viewerChannel = "dac-record-viewer-v1";
  let viewerReady = false, viewerDayTimer = null, viewerSyncTimer = null, viewerLoadTimer = null, viewerSyncId = 0;
  let viewerToolbarTimer = null, viewerToolbarReady = false, viewerToolbarSeq = 0, viewerToolbarToken = "";
  let viewerCard = null;
  let viewerSnapshotCache = null;
  let viewerConfirmation = null;
  const selectedSections = Object.fromEntries(Object.entries(sectionTabs).map(([id, sections]) => [id, sections[0][0]]));
  let activeTab = "entry";
  let slotCatalog, slotCard;
  const cardSlotIds = ["cardSlot1", "cardSlot2", "cardSlot3"];
  let slotVehicleIds = [];
  const resultObservers = [];
  const appScope = new URL("./", document.baseURI).href;
  let offlineSetup = Promise.resolve(), offlineSetupError = null;
  let masterPreview = null;
  let masterFiles = [];
  const masterTitles = {
    STORE_Master: "01_店舗", TEAM_Master: "02_自分用チーム", CARD_Master: "03_カード",
    OPPONENT_Master: "04_対戦履歴", ROUND_Master: "05_ラウンド設定", CAR_Master: "06_車種",
    RANK_Master: "07_ランク", AREA_Master: "08_エリア", CORD_Master: "09_コード"
  };
  const dailyMasters = ["STORE_Master", "TEAM_Master", "CARD_Master", "OPPONENT_Master"];
  let opponentManufacturer = "";
  let queue = Promise.resolve();
  const primary = new Set(["opponent", "nameNote", "homeArea", "homeShop", "opponentRank", "opponentStars", "copiedRate",
    "battleArea", "battleShop", "team", "teamShop", "course", "night", "choice", "random",
    "car", "opponentCar", "win", "behavior", "note"]);
  const roundFields = ["date", "season", "round"];
  const sessionFields = [...roundFields, "card", "myRank", "myStars"];
  const battleFieldOrder = ["opponent", "nameNote", "homeArea", "homeShop", "opponentRank", "opponentStars",
    "team", "teamShop", "course", "choice", "night", "random", "car", "opponentCar",
    "battleArea", "battleShop", "behavior", "note", "win"];
  const fieldTitles = { myRank: "自ランク", myStars: "星数", behavior: "ブレフラ\n・譲り", battleArea: "対戦店舗\nエリア", teamShop: "チーム\n所属店舗",
    battleShop: "対戦店舗", homeArea: "所属店舗\nエリア", car: "自車種", opponentCar: "相手車種",
    opponentRank: "相手ランク", opponentStars: "★・PRIDE", copiedRate: "勝率", choice: "選択権", win: "勝" };
  const checkboxes = ["night", "random", "choice"];
  const conditionIcons = { choice: "☝️", night: "🌙", random: "🔀" };
  const lists = { card: "cards", season: "seasons", course: "courses", car: "cars", opponentCar: "cars", team: "teams", teamShop: "teamShops", round: "rounds" };
  const dropdowns = ["season", "round", "card", "myRank", "opponentRank", "battleShop", "homeShop", "teamShop", "course", "car", "opponentCar", "behavior"];
  const highlightedFields = ["date", "card", "opponent", "opponentRank", "opponentStars",
    "team", "course", "opponentCar", "battleArea", "battleShop"];
  const noTeam = "（チーム無所属）";
  const settingLabels = { seasons: "シーズン", rounds: "ラウンド", cards: "カード", courses: "コース", cars: "車種", teams: "チーム", teamShops: "チーム所属店舗" };
  function report(error) {
    console.error(error);
    $("error").textContent = error.message || String(error);
    $("error").hidden = false;
  }
  function persistenceStatus() {
    $("status").textContent = failure ? "保存失敗：救出用JSONを保存してください"
      : pending ? "端末内に保存中…（完了前に閉じないでください）" : "";
    $("status").hidden = !failure && !pending;
  }
  function reportPersistenceFailure(error) {
    failure = error;
    if (viewerReady) {
      viewerReady = false;
      setViewerToolbarReady(false);
      clearTimeout(viewerDayTimer);
      clearTimeout(viewerSyncTimer);
      $("viewerStatus").textContent = "記録の保存に失敗したため、Viewerとの同期を停止しました。";
      try { postViewer({ type: "clear" }); }
      catch (clearError) { report(new Error(`Viewerへの同期停止通知に失敗しました。（${clearError.message}）`)); }
    }
    report(error);
  }
  function persist(snapshot = structuredClone(state), draftOnly = false) {
    if (resetComplete) return Promise.reject(new Error("初期化済みです。アプリを開き直してください。"));
    // Only autosave is draft-only; every other write invalidates the snapshot cache in queue order.
    const cacheSource = draftOnly ? state : null;
    snapshot = M.withoutCardNumbers(snapshot);
    pending++;
    persistenceStatus();
    const operation = queue.then(async () => {
      if (failure) throw failure;
      revision = await S.write(db, snapshot, revision);
      sendViewerSnapshot(snapshot, cacheSource);
    });
    queue = operation.catch(reportPersistenceFailure).finally(() => {
      pending--;
      persistenceStatus();
    });
    return operation;
  }
  function autosave() {
    markDraftEdits();
    $("saveEntry").textContent = "この対戦を保存";
    updateSaveWarning();
    void persist(undefined, true).catch(() => { /* persist reports the failure and keeps the in-memory draft. */ });
  }
  function rememberDetails(details, key, initial = details.open) {
    details.open = detailsOpen.has(key) ? detailsOpen.get(key) : initial;
    let previous = details.open;
    details.addEventListener("toggle", () => {
      if (details.open === previous || resetComplete) return;
      previous = details.open;
      detailsOpen.set(key, previous);
      const snapshot = Object.fromEntries(detailsOpen);
      pending++;
      persistenceStatus();
      const operation = queue.then(async () => {
        if (resetComplete) return;
        if (failure) throw failure;
        await S.writeDetails(db, snapshot, revision);
      });
      queue = operation.catch(reportPersistenceFailure).finally(() => {
        pending--;
        persistenceStatus();
      });
    });
  }
  function updateSaveWarning() {
    const active = M.hasMatchDraft(state.draft, state.paste, state.playerSearch);
    $("saveEntry").classList.toggle("unsaved", active);
    $("saveReminder").hidden = !active;
  }
  function rememberDraftApplication(before) {
    if (!M.fields.some(([key]) => before.draft.values[key] !== state.draft.values[key])) {
      clearDraftUndo();
      return;
    }
    draftUndo = { before: before.draft, after: structuredClone(state.draft),
      beforeSearch: before.playerSearch || "", afterSearch: state.playerSearch || "",
      lastValues: structuredClone(state.draft.values), editedFields: new Set() };
    $("undoEntry").disabled = false;
  }
  function markDraftEdits() {
    if (!draftUndo || draftUndo.after.id !== state.draft.id) return;
    for (const [key] of M.fields) {
      if (draftUndo.lastValues[key] !== state.draft.values[key]) draftUndo.editedFields.add(key);
    }
    draftUndo.lastValues = structuredClone(state.draft.values);
  }
  function clearDraftUndo() {
    draftUndo = null;
    $("undoEntry").disabled = true;
  }
  function confirmDraftReplacement(before, after) {
    const changed = M.fields.some(([key]) => !sessionFields.includes(key) &&
      !["opponent", "normalizedName"].includes(key) && before[key] &&
      !(key === "opponentRank" && before[key] === before.myRank) &&
      !(key === "opponentStars" && !before.opponent && before[key] === before.myStars) && before[key] !== after[key]);
    return !changed || confirm("反映すると入力中の対戦情報の一部が置き換わります。続行しますか？\n別の対戦を始める場合は、先に現在の対戦を保存してください。");
  }
  function changeDraftCourse(course) {
    const previous = state.draft.values;
    state.draft.values = M.withCourse(previous, course);
    if (state.draft.values !== previous) {
      for (const key of ["choice", "night", "random"]) $(`field-${key}`).checked = false;
    }
  }
  async function flush() {
    await queue;
    if (failure) throw failure;
  }
  function postViewer(message) {
    $("viewerFrame").contentWindow.postMessage({ channel: viewerChannel, ...message }, viewerOrigin);
  }
  function setViewerToolbarReady(ready) {
    viewerToolbarReady = ready;
    for (const id of ["viewerRank", "viewerSearch", "viewerSearchClear", "viewerUnmatched"]) $(id).disabled = !ready;
  }
  function updateViewerToolbar(field, value) {
    if (!viewerReady || !viewerToolbarReady) return;
    postViewer({ type: "toolbar-set", field, value, seq: ++viewerToolbarSeq, token: viewerToolbarToken });
  }
  $("viewerSearch").addEventListener("input", event => updateViewerToolbar("search", event.target.value));
  $("viewerSearchClear").addEventListener("click", () => {
    const input = $("viewerSearch");
    input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.focus();
  });
  $("viewerRank").addEventListener("change", event => updateViewerToolbar("rank", event.target.value));
  let viewerPress = null, suppressViewerClick = false;
  function cancelViewerPress() {
    if (viewerPress) clearTimeout(viewerPress.timer);
    viewerPress = null;
  }
  function viewerUnmatched(menu) {
    if (viewerReady && viewerToolbarReady) postViewer({ type: "toolbar-unmatched", menu, token: viewerToolbarToken });
  }
  $("viewerUnmatched").onclick = () => {
    if (suppressViewerClick) { suppressViewerClick = false; return; }
    viewerUnmatched(false);
  };
  $("viewerUnmatched").oncontextmenu = event => { event.preventDefault(); cancelViewerPress(); viewerUnmatched(true); };
  $("viewerUnmatched").onpointerdown = event => {
    if (event.pointerType !== "touch") return;
    cancelViewerPress();
    viewerPress = { x: event.clientX, y: event.clientY, timer: setTimeout(() => {
      viewerPress = null;
      suppressViewerClick = true;
      setTimeout(() => { suppressViewerClick = false; }, 1000);
      viewerUnmatched(true);
    }, 550) };
  };
  $("viewerUnmatched").onpointermove = event => {
    if (viewerPress && (Math.abs(event.clientX - viewerPress.x) > 8 || Math.abs(event.clientY - viewerPress.y) > 8)) cancelViewerPress();
  };
  $("viewerUnmatched").onpointerup = $("viewerUnmatched").onpointercancel = cancelViewerPress;
  async function confirmViewerDraft(id) {
    let timer;
    const ready = new Promise(resolve => {
      viewerConfirmation = { id, resolve };
      timer = setTimeout(() => resolve(false), 5000);
    });
    try {
      postViewer({ type: "confirm-wait", id });
      if (!await ready) throw new Error("Viewerが上書き確認に対応していません。Viewerを最新版に更新してから再送してください。");
      try {
        return confirm("未保存の対戦情報があります。新しい相手情報で置き換えますか？\n「キャンセル」を選ぶと、現在の入力を保持します。");
      } finally {
        postViewer({ type: "confirm-done", id });
      }
    } finally {
      clearTimeout(timer);
      viewerConfirmation = null;
    }
  }
  function scheduleViewerDay() {
    clearTimeout(viewerDayTimer);
    if (!viewerReady) return;
    const now = Date.now();
    const offset = 5 * 60 * 60 * 1000;
    const next = (Math.floor((now + offset) / 86400000) + 1) * 86400000 - offset;
    viewerDayTimer = setTimeout(() => {
      void flush().then(() => sendViewerSnapshot(state), error => {
        reportPersistenceFailure(error);
      });
    }, Math.max(1, next - now));
  }
  function sendViewerSnapshot(snapshot, cacheSource = null) {
    if (!viewerReady || !snapshot || resetComplete) return;
    try {
      const now = Date.now();
      const values = snapshot.draft.values;
      let payload;
      if (cacheSource && viewerSnapshotCache?.source === cacheSource &&
          now >= viewerSnapshotCache.at && now < viewerSnapshotCache.validUntil) {
        payload = { ...viewerSnapshotCache.payload,
          myRankKey: values.myRank === "ルビー" ? M.viewerRankKey(values.myRank, values.myStars) : null };
      } else {
        const result = M.viewerSnapshotDetails(snapshot.records, values, snapshot.settings.shopAliases, now);
        payload = result.payload;
        viewerSnapshotCache = cacheSource ? { source: cacheSource, at: now, ...result } : null;
      }
      const id = String(++viewerSyncId);
      clearTimeout(viewerSyncTimer);
      const card = snapshot.draft.values.card;
      postViewer({ type: "snapshot", id, payload, recorderVersion: `V${maintenance.version}`,
        cardChanged: viewerCard !== null && viewerCard !== card });
      viewerCard = card;
      viewerSyncTimer = setTimeout(() => {
        $("viewerStatus").textContent = "Viewerから同期の応答がありません。ページを再読み込みしてください。";
        viewerReady = false;
        setViewerToolbarReady(false);
        try { postViewer({ type: "clear" }); }
        catch (error) { report(new Error(`Viewerへの同期停止通知に失敗しました。（${error.message}）`)); }
      }, 10000);
      scheduleViewerDay();
    } catch (error) {
      $("viewerStatus").textContent = "Viewerへの同期に失敗しました。ページを再読み込みしてください。";
      viewerReady = false;
      setViewerToolbarReady(false);
      try { postViewer({ type: "clear" }); }
      catch (clearError) { report(new Error(`Viewerへの同期停止通知に失敗しました。（${clearError.message}）`)); }
      report(error);
    }
  }
  function loadViewer() {
    viewerReady = false;
    setViewerToolbarReady(false);
    clearTimeout(viewerToolbarTimer);
    viewerToolbarSeq = 0;
    viewerToolbarToken = "";
    viewerCard = null;
    clearTimeout(viewerDayTimer);
    clearTimeout(viewerSyncTimer);
    clearTimeout(viewerLoadTimer);
    $("viewerStatus").textContent = "Viewerを読み込み中です。";
    $("viewerFrame").src = viewerUrl;
    viewerLoadTimer = setTimeout(() => {
      if (!viewerReady) $("viewerStatus").textContent = "Viewerと接続できません。通信状態を確認してページを再読み込みしてください。";
    }, 15000);
  }
  function showTab(id) {
    activeTab = id;
    $("viewerToolbar").hidden = id !== "viewer";
    for (const tab of Object.keys(sectionTabs)) $(tab).hidden = tab !== id;
    for (const button of document.querySelectorAll("[data-tab]")) button.setAttribute("aria-pressed", String(button.dataset.tab === id));
    if (id === "viewer") {
      if (!$("viewerFrame").hasAttribute("src")) loadViewer();
    }
    showSection(id, selectedSections[id]);
    if (id === "summary" && state) {
      renderSummary();
      renderOpponentTeams();
    }
  }
  function showSection(tab, section) {
    selectedSections[tab] = section;
    if (tab === "viewer") {
      if (tab === activeTab && viewerReady) postViewer({ type: "display", mode: section });
    } else {
      for (const panel of $(tab).querySelectorAll("[data-subpanel]")) panel.hidden = panel.dataset.subpanel !== section;
    }
    if (tab !== activeTab) return;
    const navigation = $("subtabs");
    if (navigation.dataset.tab !== tab) {
      const buttons = sectionTabs[tab].map(([key, title]) => {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = title;
        button.dataset.section = key;
        button.onclick = () => showSection(tab, key);
        return button;
      });
      navigation.replaceChildren(...buttons);
      navigation.dataset.tab = tab;
    }
    for (const button of navigation.children) button.setAttribute("aria-pressed", String(button.dataset.section === section));
  }
  function displayStars(element, value) {
    const formatted = C.formatStars(value);
    if (!/^★+( ★+)*$/.test(formatted)) {
      element.textContent = formatted;
      return;
    }
    element.replaceChildren(...formatted.split(" ").map(group => {
      const span = document.createElement("span");
      span.textContent = group;
      return span;
    }));
  }
  function setupStarInput(input, observers = resultObservers) {
    input.rows = 1;
    input.classList.add("star-input");
    const resize = () => {
      if (!input.clientWidth) return;
      input.style.height = "0px";
      input.style.height = `${input.scrollHeight + input.offsetHeight - input.clientHeight}px`;
    };
    const format = () => {
      const original = input.value;
      const clean = text => text.replace(/[\r\n]+/g, " ");
      const formatted = C.formatStars(clean(original));
      if (formatted !== original) {
        const start = C.formatStars(clean(original.slice(0, input.selectionStart))).length;
        const end = C.formatStars(clean(original.slice(0, input.selectionEnd))).length;
        input.value = formatted;
        input.setSelectionRange(start, end);
      }
      resize();
    };
    input.addEventListener("input", event => { if (!event.isComposing) format(); });
    input.addEventListener("compositionend", format);
    input.addEventListener("keydown", event => { if (event.key === "Enter" && !event.isComposing) event.preventDefault(); });
    const observer = new ResizeObserver(resize);
    observer.observe(input);
    observers.push(observer);
    return resize;
  }
  function addConditionIcon(caption, key) {
    const icon = document.createElement("span");
    icon.className = "condition-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = conditionIcons[key];
    caption.prepend(icon);
  }
  function setupRankStars(input, key, onAdjust, onError = report) {
    const wrapper = document.createElement("span");
    wrapper.className = "rank-stars-control";
    input.replaceWith(wrapper);
    const buttons = [-1, 1].map(direction => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = direction < 0 ? "▼" : "▲";
      button.setAttribute("aria-label", `${key === "myStars" ? "自分" : "相手"}の★・PRIDEを${direction < 0 ? "減らす" : "増やす"}`);
      button.addEventListener("click", () => {
        try {
          onAdjust(direction);
        } catch (error) { onError(error); }
      });
      return button;
    });
    wrapper.append(buttons[0], input, buttons[1]);
    input.placeholder = "未入力";
    input.setAttribute("aria-label", key === "myStars" ? "自分の★・PRIDE" : "相手の★・PRIDE");
  }
  function renderRankStars() {
    for (const key of ["myStars", "opponentStars"]) {
      const input = $(`field-${key}`);
      input.value = C.formatStars(state.draft.values[key]);
      input.setCustomValidity(M.rankStarsError(state.draft.values[key === "myStars" ? "myRank" : "opponentRank"], state.draft.values[key]));
      input.dispatchEvent(new Event("rank-stars-render"));
    }
  }
  function setupDateValidation(input) {
    input.placeholder = "YYYY-MM-DD";
    input.pattern = "\\d{4}-\\d{2}-\\d{2}";
    input.title = "YYYY-MM-DD形式で入力してください";
    input.addEventListener("input", () => {
      const value = input.value;
      const date = new Date(`${value}T00:00:00Z`);
      input.setCustomValidity(!value || (/^\d{4}-\d{2}-\d{2}$/.test(value) &&
        !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value)
        ? "" : "実在する日付をYYYY-MM-DD形式で入力してください。");
    });
  }
  function attachDateCalendar(input, id, onError = report) {
    const container = document.createElement("span");
    container.className = "date-control";
    const calendar = document.createElement("input");
    calendar.id = id;
    calendar.className = "date-calendar";
    calendar.type = "date";
    calendar.value = input.validity.valid ? input.value : "";
    calendar.setAttribute("aria-label", "日付をカレンダーから選択");
    calendar.title = "カレンダーから選択";
    calendar.addEventListener("click", () => {
      calendar.value = input.validity.valid ? input.value : "";
      if (typeof calendar.showPicker === "function") {
        try { calendar.showPicker(); } catch (error) { onError(error); }
      }
    });
    calendar.addEventListener("change", () => {
      input.value = calendar.value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    input.addEventListener("input", () => { calendar.value = input.validity.valid ? input.value : ""; });
    input.replaceWith(container);
    container.append(input, calendar);
  }
  function buildFields() {
    const orderedFields = [
      ...sessionFields.map(key => M.fields.find(([field]) => field === key)),
      ...[...primary].map(key => M.fields.find(([field]) => field === key)),
      ...M.fields.filter(([key]) => !sessionFields.includes(key) && !primary.has(key))
    ];
    for (const [key, originalTitle] of orderedFields) {
      if (key === "normalizedName" || key === "copiedRate") continue;
      const title = fieldTitles[key] || originalTitle;
      const label = document.createElement("label");
      label.textContent = title;
      if (title.includes("\n")) label.classList.add("two-line-caption");
      const checkbox = checkboxes.includes(key);
      const select = dropdowns.includes(key) || ["myRank", "opponentRank", "battleArea", "homeArea"].includes(key);
      const stars = ["myStars", "opponentStars"].includes(key);
      const input = document.createElement(key === "win" ? "button" : select ? "select" : stars ? "textarea" : "input");
      input.id = `field-${key}`;
      if (key === "win") {
        input.type = "button";
        input.textContent = "勝";
        input.className = "win-toggle";
        input.setAttribute("aria-pressed", "false");
        input.addEventListener("click", () => {
          const pressed = input.getAttribute("aria-pressed") !== "true";
          input.setAttribute("aria-pressed", String(pressed));
          state.draft.values.win = pressed ? "1" : "0";
          autosave();
          renderHistory();
        });
      } else if (select) {
        const options = ["battleArea", "homeArea"].includes(key)
          ? ["", ...M.prefectures].map(value => [value, value || "未入力"])
          : ["myRank", "opponentRank"].includes(key)
          ? ["", "不明", "緑◆", "青◆", "赤◆", "エメラルド", "サファイア", "ルビー", "PRIDE"].map(value => [value, value || "未入力"])
          : [["", "未入力"], ["1", "あり"], ["0", "なし"]];
        for (const [value, text] of options) input.add(new Option(text, value));
      } else {
        if (!stars) input.type = checkbox ? "checkbox" : "text";
        if (checkbox) label.className = "checkbox-field";
        if (key === "date") setupDateValidation(input);
        if (lists[key] && key !== "team") input.setAttribute("list", `list-${lists[key]}`);
      }
      if (stars) {
        const resize = setupStarInput(input);
        input.addEventListener("rank-stars-render", resize);
      }
      input.addEventListener("input", () => {
        const previousRank = state.draft.values.myRank;
        const previousStars = state.draft.values.myStars;
        const previousValue = state.draft.values[key];
        if (key === "card" && !input.disabled && !$("saveCardSlots").disabled &&
            (input.value !== state.draft.values.card || input.selectedOptions[0]?.dataset.manual === "true") &&
            !confirm("未保存のスロット変更を破棄してカードを切り替えますか？")) {
          renderDropdown("card");
          renderHeaderCard();
          return;
        }
        if (key === "opponent") {
          state.playerSearch = input.value;
          opponentEdited = true;
        }
        if (dropdowns.includes(key)) {
          const manual = $(`manual-${key}`);
          manual.hidden = input.selectedOptions[0]?.dataset.manual !== "true";
          if (!manual.hidden) { manual.focus(); return; }
        }
        const value = checkbox ? (input.checked ? "1" : "0")
          : stars ? C.normalizeStars(input.value) : input.value;
        if (key === "course") changeDraftCourse(value);
        else state.draft.values[key] = value;
        if (key === "opponent") {
          state.draft.values.normalizedName = M.normalizeName(input.value);
          state.draft = M.startOpponentTime(state.draft, state.draft.values, state.settings.shopAliases);
        }
        if (key === "homeArea" || (key === "battleArea" && value !== previousValue)) {
          const shopField = key === "battleArea" ? "battleShop" : "homeShop";
          state.draft.values[shopField] = "";
          $(`field-${shopField}`).value = "";
          renderDropdown(shopField);
        }
        if (stars) input.setCustomValidity(M.rankStarsError(state.draft.values[key === "myStars" ? "myRank" : "opponentRank"], value));
        updateContext(key, previousRank, previousStars);
        autosave();
        renderHistory();
        if (key === "opponent" || key === "team") renderSuggestions(key);
      });
      label.append(input);
      if (key === "opponentCar") {
        const row = document.createElement("span");
        row.className = "opponent-car-controls";
        const manufacturer = document.createElement("select");
        manufacturer.id = "opponentManufacturer";
        manufacturer.setAttribute("aria-label", "相手車種のメーカー");
        input.setAttribute("aria-label", "相手車種");
        manufacturer.addEventListener("input", () => {
          opponentManufacturer = manufacturer.value;
          state.draft.values.opponentCar = "";
          renderDropdown("opponentCar");
          autosave();
          renderHistory();
        });
        input.replaceWith(row);
        row.append(manufacturer, input);
      }
      if (key === "date") attachDateCalendar(input, "dateCalendar");
      if (dropdowns.includes(key)) {
        const manual = document.createElement("input");
        manual.id = `manual-${key}`;
        manual.type = "text";
        manual.hidden = true;
        manual.placeholder = "リストにない値を直接入力";
        manual.setAttribute("aria-label", title + "を直接入力");
        manual.addEventListener("input", () => {
          const previousRank = state.draft.values.myRank;
          const previousStars = state.draft.values.myStars;
          if (key === "course") changeDraftCourse(manual.value);
          else state.draft.values[key] = manual.value;
          updateContext(key, previousRank, previousStars);
          autosave();
          renderHistory();
          if (key === "team") renderSuggestions(key);
        });
        manual.addEventListener("change", () => {
          renderDropdown(key);
          updateContext(key);
          autosave();
        });
        label.append(manual);
      }
      if (key === "course") {
        const result = document.createElement("p");
        result.id = "courseResult";
        result.className = "hint";
        result.setAttribute("role", "status");
        input.setAttribute("aria-describedby", "courseResult");
        label.append(result);
      }
      if (stars) setupRankStars(input, key, direction => {
        const previous = state.draft.values;
        state.draft.values = M.adjustRankStars(previous, key, direction);
        updateContext(key, previous.myRank, previous.myStars);
        renderRankStars();
        renderDropdown(key === "myStars" ? "myRank" : "opponentRank");
        autosave();
        renderHistory();
      });
      const fieldContainer = document.createElement("div");
      fieldContainer.dataset.field = key;
      if (key === "note") fieldContainer.className = "full-width";
      if (key === "opponent") {
        const row = document.createElement("div");
        row.className = "player-search-row";
        const button = document.createElement("button");
        button.type = "button";
        button.id = "pasteClipboard";
        button.textContent = "対戦相手";
        button.title = "手入力で検索中の文字を反映。それ以外はクリップボードから貼付して反映";
        input.setAttribute("aria-label", "対戦相手");
        input.placeholder = "1文字以上で検索";
        row.append(button, input);
        fieldContainer.append(row);
        input.addEventListener("keydown", event => {
          if (event.key === "Enter") event.preventDefault();
        });
        input.addEventListener("paste", event => {
          if (!event.clipboardData) return;
          event.preventDefault();
          const startedAt = new Date();
          const text = event.clipboardData.getData("text/plain");
          void run(() => applyPastedText(text, startedAt));
        });
      } else if (key === "win") fieldContainer.append(input);
      else fieldContainer.append(label);
      $(roundFields.includes(key) ? "roundFields" : sessionFields.includes(key) ? "cardFields"
        : "primaryFields").append(fieldContainer);
      if (key === "nameNote") {
        const result = document.createElement("p");
        result.id = "opponentResult";
        result.className = "hint";
        result.setAttribute("role", "status");
        $("field-opponent").setAttribute("aria-describedby", result.id);
        $("primaryFields").append(result);
      }
      if (key === "opponent" || key === "team") {
        const container = document.createElement("div");
        container.id = `${key}Suggestions`;
        container.className = "suggestions";
        container.setAttribute("role", "group");
        container.setAttribute("aria-label", title + "の検索候補");
        container.hidden = true;
        fieldContainer.append(container);
        input.autocomplete = "off";
        if (key === "team") {
          input.placeholder = "1文字以上でチーム名を検索";
          input.addEventListener("keydown", event => {
            if (event.key === "Enter" && !event.isComposing) event.preventDefault();
          });
        }
        input.addEventListener("focus", () => renderSuggestions(key));
        input.addEventListener("keydown", event => {
          if (event.key === "Escape") container.hidden = true;
          if (event.isComposing || !["ArrowDown", "ArrowUp"].includes(event.key)) return;
          if (container.hidden) renderSuggestions(key);
          const buttons = container.querySelectorAll("button");
          if (!buttons.length) return;
          event.preventDefault();
          buttons[event.key === "ArrowDown" ? 0 : buttons.length - 1].focus();
        });
        container.addEventListener("keydown", event => {
          if (event.isComposing) return;
          if (event.key === "Escape") {
            event.preventDefault();
            input.focus();
            container.hidden = true;
          } else if (["ArrowDown", "ArrowUp"].includes(event.key)) {
            const buttons = Array.from(container.querySelectorAll("button"));
            const index = buttons.indexOf(document.activeElement);
            if (index < 0) return;
            event.preventDefault();
            buttons[(index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length].focus();
          }
        });
      }
    }
    const teamField = document.createElement("div");
    teamField.className = "full-width";
    teamField.id = "cardTeamField";
    const teamLabel = document.createElement("label");
    teamLabel.textContent = "自チーム";
    const team = document.createElement("select");
    team.id = "cardTeam";
    team.setAttribute("aria-describedby", "cardTeamDetails");
    const teamDetails = document.createElement("p");
    teamDetails.id = "cardTeamDetails";
    teamDetails.className = "hint";
    teamDetails.setAttribute("role", "status");
    teamLabel.append(team, teamDetails);
    teamField.append(teamLabel);
    $("cardFields").append(teamField);
    const field = key => $("primaryFields").querySelector(`[data-field="${key}"]`);
    const courseBlock = document.createElement("div");
    courseBlock.className = "course-block full-width";
    courseBlock.id = "courseBlock";
    field("course").before(courseBlock);
    const conditions = document.createElement("div");
    conditions.className = "checkbox-row course-conditions";
    conditions.append(field("night"), field("random"));
    field("win").className = "full-width win-field";
    field("choice").id = "courseChoice";
    courseBlock.append(field("course"), conditions);
    field("opponentCar").after(field("battleArea"), field("battleShop"));
    for (const key of Object.keys(settingLabels)) {
      const datalist = document.createElement("datalist");
      datalist.id = `list-${key}`;
      document.body.append(datalist);
    }
  }
  function renderSuggestions(key) {
    const container = $(`${key}Suggestions`);
    const isPlayer = key === "opponent";
    const query = isPlayer ? $("field-opponent").value : state.draft.values[key];
    const candidates = isPlayer
      ? M.playerSuggestions(state.records, query, state.settings.shopAliases, state.draft.id)
      : C.teamSuggestions(state.records, query, state.draft.id);
    if (!isPlayer && M.normalizeSearchText(noTeam).includes(M.normalizeSearchText(query)) &&
        !candidates.some(candidate => candidate.team === noTeam)) {
      candidates.unshift({ team: noTeam, teamShop: "" });
    }
    container.replaceChildren();
    container.hidden = isPlayer && !query.trim();
    if (container.hidden) return;
    if (!candidates.length) {
      container.textContent = "該当する過去候補はありません。そのまま入力できます。";
      return;
    }
    for (const candidate of candidates) {
      const button = document.createElement("button");
      button.type = "button";
      if (isPlayer) {
        const identity = document.createElement("span");
        identity.textContent = `${candidate.opponent} / ${candidate.homeArea || "所属エリア不明"} / ${candidate.homeShop || "所属店不明"}`;
        const team = document.createElement("span");
        team.className = "suggestion-team";
        team.textContent = `チーム：${candidate.team || "未入力"}`;
        button.append(identity, team);
      } else {
        button.textContent = candidate.team === noTeam ? noTeam : `${candidate.team} / ${candidate.teamShop || "所属店舗未入力"}`;
      }
      button.onclick = () => {
        const before = structuredClone(state);
        if (isPlayer) {
          const values = M.applyPlayerCandidate(state.draft.values, candidate);
          state.draft = M.startOpponentTime(state.draft, values, state.settings.shopAliases);
          state.playerSearch = "";
        } else {
          state.draft.values.team = candidate.team;
          state.draft.values.teamShop = candidate.team === noTeam ? "" : candidate.teamShop;
        }
        rememberDraftApplication(before);
        autosave();
        renderDraft();
        $(`field-${key}`).focus();
        container.hidden = true;
      };
      container.append(button);
    }
  }
  function renderDropdown(key) {
    const value = state.draft.values[key];
    if (key === "opponentCar") {
      const groups = C.vehicleGroups(state.settings);
      if (value && !groups.some(group => group.values.includes(value))) {
        let unclassified = groups.find(group => group.manufacturer === null);
        if (!unclassified) groups.push(unclassified = { manufacturer: null, values: [] });
        unclassified.values.push(value);
      }
      const groupKey = group => group.manufacturer === null ? "unclassified" : `manufacturer:${group.manufacturer}`;
      const selectedGroup = value && groups.find(group => group.values.includes(value));
      if (selectedGroup) opponentManufacturer = groupKey(selectedGroup);
      else if (!groups.some(group => groupKey(group) === opponentManufacturer)) {
        opponentManufacturer = groups.length === 1 && groups[0].manufacturer === null ? "unclassified" : "";
      }
      const manufacturer = $("opponentManufacturer");
      manufacturer.replaceChildren(new Option("メーカー選択", ""), ...groups.map(group =>
        new Option(group.manufacturer || "メーカー未分類", groupKey(group))));
      manufacturer.value = opponentManufacturer;
      const group = groups.find(item => groupKey(item) === opponentManufacturer);
      const manualOption = new Option("直接入力…", "");
      manualOption.dataset.manual = "true";
      const select = $("field-opponentCar");
      select.replaceChildren(new Option("未入力", ""), ...(group?.values || []).map(item => new Option(item, item)), manualOption);
      select.value = value;
      $("manual-opponentCar").value = value;
      $("manual-opponentCar").hidden = true;
      return;
    }
    const choices = key === "teamShop" ? C.opponentTeams(state.records, state.draft.id)
      .filter(pair => pair.team === state.draft.values.team).map(pair => pair.teamShop)
      : C.choices(state.settings, key, state.draft.values) ?? (["battleShop", "homeShop"].includes(key)
      ? state.settings.shopsByArea?.[state.draft.values[key === "battleShop" ? "battleArea" : "homeArea"]] || []
      : ["myRank", "opponentRank"].includes(key) ? ["不明", "緑◆", "青◆", "赤◆", "エメラルド", "サファイア", "ルビー", "PRIDE"]
      : key === "behavior" ? state.records.map(record => record.values.behavior)
      : state.settings[lists[key]] || []);
    const select = $(`field-${key}`);
    const manualOption = new Option("直接入力…", "");
    manualOption.dataset.manual = "true";
    const restrictedCourse = key === "course" && !!state.settings.catalog;
    const values = [...new Set([...choices, ...(restrictedCourse ? [] : [value])])].filter(Boolean);
    const options = key === "car" && !state.settings.catalog
      ? C.vehicleOptions(state.settings, values).map(vehicleOption)
      : values.map(item => new Option(C.label(state.settings, key, item), item));
    if (restrictedCourse && value && !choices.includes(value)) {
      const previous = new Option(`候補外の前回値：${C.label(state.settings, key, value)}（選び直してください）`, value);
      previous.disabled = true;
      options.unshift(previous);
    }
    if (key === "battleShop") {
      select.replaceChildren(manualOption, new Option("未入力", ""), ...options);
      if (value) select.value = value;
      else select.selectedIndex = 1;
    } else {
      select.replaceChildren(new Option("未入力", ""), ...options, ...(restrictedCourse ? [] : [manualOption]));
      select.value = value;
    }
    $(`manual-${key}`).value = value;
    $(`manual-${key}`).hidden = true;
  }
  function updateContext(key, previousRank, previousStars) {
    if (["myRank", "opponentRank"].includes(key)) {
      const starsKey = key === "myRank" ? "myStars" : "opponentStars";
      const stars = C.normalizeStars(state.draft.values[starsKey]);
      const pride = state.draft.values[key] === "PRIDE";
      if ((pride && /^★+$/.test(stars)) || (!pride && /^\d+(?:\.\d+)?$/.test(stars))) {
        state.draft.values[starsKey] = "";
      }
    }
    if (key === "team") {
      const pair = C.opponentTeams(state.records, state.draft.id).find(pair => pair.team === state.draft.values.team);
      state.draft.values.teamShop = state.draft.values.team === noTeam ? "" : pair?.teamShop || "";
      renderDropdown("teamShop");
    }
    if (key === "card" && state.settings.catalog) {
      state.draft.values = C.applyCard(state.settings, state.draft.values);
      for (const field of ["myRank", "car"]) renderDropdown(field);
      renderRankStars();
    }
    if (["card", "myRank", "myStars"].includes(key) && previousRank !== undefined) {
      state.draft.values = M.syncDefaultOpponentRank(state.draft.values, previousRank, previousStars);
      renderDropdown("opponentRank");
      if (key !== "myStars") renderRankStars();
      else {
        $("field-opponentStars").value = C.formatStars(state.draft.values.opponentStars);
        $("field-opponentStars").setCustomValidity(M.rankStarsError(state.draft.values.opponentRank, state.draft.values.opponentStars));
        $("field-opponentStars").dispatchEvent(new Event("rank-stars-render"));
      }
    }
    if (["myRank", "opponentRank"].includes(key)) renderRankStars();
    if (key === "date") {
      applyDefaultRound(state);
      for (const field of ["season", "round", "course"]) renderDropdown(field);
    }
    if (key === "season") renderDropdown("round");
    if (key === "season" || key === "round") renderDropdown("course");
    if (sessionFields.includes(key)) renderCardRoundSummary();
    renderCatalogWarnings();
    if (["card", "myRank", "myStars"].includes(key)) renderHeaderCard();
  }
  const cardColors = ["green", "cyan", "red", "blue", "yellow", "orange", "purple", "pink",
    "teal", "lime", "indigo", "rose", "brown", "slate", "mint", "coral"];
  function cardNames() {
    return state.settings.catalog?.personal.cards.map(card => card.label) || state.settings.cards;
  }
  function cardColor(cards, name) {
    const index = cards.indexOf(name);
    return index < 0 ? "" : cardColors[index % cardColors.length];
  }
  function renderHeaderCard() {
    const select = $("headerCard");
    const value = state.draft.values.card;
    const options = [...$("field-card").options].filter(option => option.dataset.manual !== "true")
      .map(option => new Option(option.textContent, option.value));
    if (value && !options.some(option => option.value === value)) options.push(new Option(value, value));
    select.replaceChildren(...options);
    select.value = value;
    const color = cardColor(cardNames(), value) || "green";
    document.querySelector("header").dataset.cardColor = color;
    document.querySelector(".top-navigation").dataset.cardColor = color;
    $("headerRank").textContent = state.draft.values.myRank || "未入力";
    displayStars($("headerStars"), state.draft.values.myStars || "未入力");
  }
  function renderCardRoundSummary() {
    const values = state.draft.values;
    if (!values.card || !values.season || !values.round) {
      $("cardRoundSummary").textContent = "";
      return;
    }
    const matches = state.records.filter(record => record.values.card === values.card &&
      record.values.season === values.season && record.values.round === values.round);
    const wins = matches.filter(record => record.values.win === "1").length;
    const unknown = matches.filter(record => !["0", "1"].includes(record.values.win)).length;
    $("cardRoundSummary").textContent = `このラウンド：${wins}勝 / ${matches.length}戦` +
      (unknown ? `（勝敗未入力 ${unknown}）` : "");
  }
  function renderCatalogWarnings() {
    $("catalogWarnings").textContent = C.warnings(state.settings, state.draft.values).join("\n");
    const card = C.selectedCard(state.settings, state.draft.values);
    $("saveCardRank").hidden = !card;
    renderCardTeam(card);
    renderCardSlots(card);
  }
  function renderCardTeam(card) {
    const select = $("cardTeam");
    const teams = state.settings.catalog?.personal.teams || [];
    select.replaceChildren(new Option(card ? "未所属・未登録" : "カードを選択", ""),
      ...teams.map(team => new Option(team.label, team.id)));
    if (card && card.teamId === null && card.teamLabel) {
      let value = "__unlinked__";
      while (teams.some(team => team.id === value)) value += "_";
      const option = new Option(`未紐付け：${card.teamLabel}`, value);
      option.disabled = true;
      select.add(option);
      select.value = value;
    } else select.value = card?.teamId || "";
    select.disabled = !card;
    const selectedTeam = teams.find(team => team.id === card?.teamId);
    $("cardTeamDetails").textContent = card
      ? `チーム番号：${selectedTeam?.number || "未登録"} / 所属店舗：${selectedTeam?.homeStoreLabel || "未登録"}` : "";
    fitResult("cardTeamDetails");
  }
  function renderCardSlots(card) {
    const catalog = state.settings.catalog;
    $("cardSlotEditor").hidden = !card;
    if (slotCatalog === catalog && slotCard === card) return;
    slotCatalog = catalog;
    slotCard = card;
    $("cardSlotStatus").textContent = "";
    $("saveCardSlots").disabled = true;
    $("exportCardSlots").disabled = !card;
    if (card) renderCardSlotValues(cardSlotIds.map((_, i) =>
      card.activeSlots.find(slot => slot.slot === i + 1)?.vehicleId || ""));
  }
  function renderCardSlotValues(selected) {
    slotVehicleIds = selected;
    for (const [index, id] of cardSlotIds.entries()) {
      const label = slotCatalog.common.vehicles.find(vehicle => vehicle.id === selected[index])?.label || "未登録";
      $(id).textContent = label;
      $(id).setAttribute("aria-label", `スロット${index + 1}：${label}`);
    }
    const changed = selected.some((id, i) => id !== (slotCard.activeSlots.find(slot => slot.slot === i + 1)?.vehicleId || ""));
    $("saveCardSlots").disabled = !changed;
    $("exportCardSlots").disabled = changed;
  }
  function openCardVehiclePicker(index) {
    if (!slotCard) return;
    const picker = $("cardVehiclePicker");
    const current = slotVehicleIds[index];
    const vehicles = slotCatalog.common.vehicles;
    const garageIds = new Set(slotCard.garage.map(slot => slot.vehicleId));
    const byId = new Map(vehicles.map(vehicle => [vehicle.id, vehicle]));
    const choose = ({ id, label }) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.classList.toggle("primary", id === current);
      if (id === current) button.setAttribute("aria-current", "true");
      button.onclick = () => {
        const selected = [...slotVehicleIds];
        selected[index] = id;
        renderCardSlotValues(selected);
        $("cardSlotStatus").textContent = $("saveCardSlots").disabled ? "" : "未保存のスロット変更があります。";
        picker.close();
      };
      return button;
    };
    $("cardVehiclePickerTitle").textContent = `スロット${index + 1}の車種`;
    $("garageSlotVehicles").replaceChildren(choose({ id: "", label: "未登録" }),
      ...[...garageIds].map(id => choose(byId.get(id))));
    const other = $("allSlotVehicles");
    const otherSection = $("otherSlotVehicles");
    otherSection.hidden = !vehicles.some(vehicle => !garageIds.has(vehicle.id));
    other.replaceChildren();
    const renderOtherVehicles = () => {
      if (!otherSection.open || other.childElementCount) return;
      const groups = C.vehicleGroups(state.settings).map(group => {
        const labels = new Set(group.values);
        return { manufacturer: group.manufacturer,
          vehicles: vehicles.filter(vehicle => !garageIds.has(vehicle.id) && labels.has(vehicle.label)) };
      }).filter(group => group.vehicles.length);
      const groupedIds = new Set(groups.flatMap(group => group.vehicles.map(vehicle => vehicle.id)));
      const remaining = vehicles.filter(vehicle => !garageIds.has(vehicle.id) && !groupedIds.has(vehicle.id));
      if (remaining.length) {
        let unclassified = groups.find(group => group.manufacturer === null);
        if (!unclassified) groups.push(unclassified = { manufacturer: null, vehicles: [] });
        unclassified.vehicles.push(...remaining);
      }
      other.replaceChildren(...groups.map(group => {
        const details = document.createElement("details");
        const summary = document.createElement("summary");
        summary.textContent = group.manufacturer || "メーカー未分類";
        details.append(summary, ...group.vehicles.map(choose));
        return details;
      }));
    };
    otherSection.ontoggle = renderOtherVehicles;
    renderOtherVehicles();
    picker.showModal();
    picker.scrollTop = 0;
  }
  function settingsTable(rows, headings) {
    const table = document.createElement("table");
    table.className = `settings-table${headings ? "" : " card-info"}`;
    if (headings) {
      const header = table.createTHead().insertRow();
      for (const title of headings) {
        const cell = document.createElement("th");
        cell.scope = "col";
        cell.textContent = title;
        header.append(cell);
      }
    }
    const body = table.createTBody();
    for (const values of rows) {
      const row = body.insertRow();
      values.forEach((value, index) => {
        const cell = document.createElement(!headings && index === 0 ? "th" : "td");
        if (!headings && index === 0) cell.scope = "row";
        if (value instanceof Node) {
          cell.append(value);
          if (value instanceof HTMLElement && value.classList.contains("win-rate")) {
            cell.style.backgroundColor = value.style.backgroundColor;
            cell.style.color = value.style.color;
          }
        }
        else cell.textContent = value;
        row.append(cell);
      });
    }
    return table;
  }
  function colorWinRate(node, wins, matches) {
    const color = M.winRateColor(wins, matches);
    node.style.backgroundColor = color?.background || "";
    node.style.color = color?.foreground || "";
  }
  function winRateNode(wins, matches, text) {
    const node = document.createElement("span");
    node.className = "win-rate";
    node.textContent = text;
    colorWinRate(node, wins, matches);
    return node;
  }
  function vehicleOption(item) {
    const option = new Option(item.label, item.value);
    option.disabled = item.divider;
    return option;
  }
  function renderRoundChoices() {
    const rounds = state.settings.catalog?.common.rounds.filter(round => round.seasonId === $("roundSeason").value) || [];
    const selected = $("roundSelector").value;
    $("roundSelector").replaceChildren(new Option("選択してください", ""),
      ...rounds.map(round => new Option(round.roundLabel, round.id)));
    $("roundSelector").value = rounds.some(round => round.id === selected) ? selected
      : rounds.find(round => round.roundLabel === state.draft.values.round)?.id || "";
    renderRoundCourses();
  }
  function renderRoundCourses() {
    const common = state.settings.catalog?.common;
    const round = common?.rounds.find(item => item.id === $("roundSelector").value);
    $("roundCourses").replaceChildren();
    if (!round) {
      $("roundCourses").textContent = "シーズン・ラウンドを選択してください。";
      return;
    }
    const period = document.createElement("p");
    period.className = "hint";
    period.textContent = `開催期間：${round.startDate} ～ ${round.endDate}`;
    const rows = C.roundCourseRows(common.courses, round.courseIds, course => course);
    const courses = document.createElement("table");
    courses.className = "round-course-table";
    courses.setAttribute("aria-label", "対象コース");
    const body = courses.createTBody();
    for (const values of rows) {
      const row = body.insertRow();
      for (const course of values) {
        const cell = row.insertCell();
        if (!course) continue;
        const label = C.label(state.settings, "course", course.label);
        if (!course.officialUrl) {
          cell.textContent = label;
        } else {
          const link = document.createElement("a");
          link.href = course.officialUrl;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.textContent = label;
          link.setAttribute("aria-label", `${label}の公式コース情報（新しいタブ）`);
          cell.append(link);
        }
      }
    }
    $("roundCourses").append(period, rows.length ? courses : document.createTextNode("対象コースはありません。"));
  }
  function renderOpponentTeams() {
    const query = M.normalizeSearchText($("opponentTeamSearch").value);
    const pairs = M.summarizeTeams(state.records, state.settings.shopAliases).filter(pair =>
      M.normalizeSearchText(`${pair.team} ${pair.teamShop}`).includes(query));
    const number = value => value.toLocaleString("ja-JP");
    const members = pair => {
      const details = document.createElement("details");
      rememberDetails(details, `team-members:${JSON.stringify([pair.team, pair.teamShop])}`, false);
      const summary = document.createElement("summary");
      summary.textContent = `${number(pair.members.length)}人`;
      details.append(summary);
      const list = document.createElement("ul");
      list.className = "team-member-list";
      for (const member of pair.members) {
        const item = document.createElement("li");
        const name = document.createElement("span");
        name.className = "member-identity";
        name.append([member.opponent, member.homeShop].filter(Boolean).join("　"));
        const rank = document.createElement("span");
        rank.className = "member-rank";
        rank.textContent = [member.rank, C.formatStars(member.stars)].filter(Boolean).join(" ");
        if (rank.textContent) name.append(rank);
        const result = document.createElement("span");
        result.className = "member-result";
        for (const [className, text] of [
          ["member-wins", number(member.wins)], ["member-divider", "/"],
          ["member-total", number(member.total)], ["member-rate", `（${(member.wins / member.total * 100).toFixed(1)}%）`]
        ]) {
          const part = className === "member-rate"
            ? winRateNode(member.wins, member.total, text) : document.createElement("span");
          part.classList.add(className);
          part.textContent = text;
          result.append(part);
        }
        if (member.unknown) result.title = `勝敗未入力${number(member.unknown)}件を対戦数に含みます。`;
        item.append(name, result);
        list.append(item);
      }
      details.append(list);
      return details;
    };
    $("opponentTeamList").replaceChildren(pairs.length
      ? settingsTable(pairs.map(pair => [pair.team, pair.teamShop || "未登録", number(pair.wins), number(pair.total),
        winRateNode(pair.wins, pair.total, `${(pair.wins / pair.total * 100).toFixed(1)}%${pair.unknown ? `（勝敗未入力${number(pair.unknown)}）` : ""}`), members(pair)]),
      ["チーム名", "所属店舗", "勝数", "対戦数", "勝率", "対戦したメンバ"])
      : document.createTextNode("該当する相手チームの記録はありません。"));
  }
  function applyDefaultRound(snapshot) {
    if (!snapshot.records.some(record => record.id === snapshot.draft.id)) {
      const values = snapshot.draft.values;
      const round = C.selectedRound(snapshot.settings, values);
      const outsidePeriod = round && (values.date < round.startDate || values.date > round.endDate);
      const suggested = C.suggestContext(snapshot.settings, outsidePeriod ? { ...values, season: "", round: "" } : values);
      if (suggested.season || suggested.round) snapshot.draft.values = suggested;
    }
  }
  function newSessionDraft(previous) {
    const draft = M.newDraft();
    if (state.settings.catalog) {
      draft.values = C.suggestContext(state.settings, draft.values);
      if (C.choices(state.settings, "card", previous).includes(previous.card)) {
        draft.values.card = previous.card;
        draft.values = C.applyCard(state.settings, draft.values);
        draft.values.opponentRank = draft.values.myRank;
        draft.values.opponentStars = draft.values.myStars;
      }
    }
    return draft;
  }
  function renderAreas() {
    for (const key of ["battleArea", "homeArea"]) {
      const input = $(`field-${key}`);
      const value = state.draft.values[key];
      const areas = [...new Set([...(state.settings.catalog?.common.areas.map(area => area.label) || M.prefectures), ...Object.keys(state.settings.shopsByArea || {}),
        ...state.records.flatMap(record => [record.values.battleArea, record.values.homeArea]), value])].filter(Boolean);
      input.replaceChildren(new Option("未入力", ""), ...areas.map(area => new Option(area, area)));
      input.value = value;
    }
  }
  function renderDraft() {
    if (draftUndo && draftUndo.after.id !== state.draft.id) clearDraftUndo();
    markDraftEdits();
    opponentEdited = false;
    opponentManufacturer = "";
    renderAreas();
    for (const [key] of M.fields) {
      const input = $(`field-${key}`);
      if (input) {
        const value = state.draft.values[key];
        if (input.tagName === "SELECT" && !Array.from(input.options).some(option => option.value === value)) {
          input.add(new Option(value, value));
        }
        if (key === "win") input.setAttribute("aria-pressed", String(value === "1"));
        else if (checkboxes.includes(key)) input.checked = value === "1";
        else input.value = ["myStars", "opponentStars"].includes(key) ? C.formatStars(value) : value;
      }
    }
    $("dateCalendar").value = state.draft.values.date;
    $("field-opponent").value = state.playerSearch || state.draft.values.opponent;
    const editing = state.records.some(r => r.id === state.draft.id);
    $("entryTitle").hidden = !editing;
    $("entryTitle").textContent = editing ? "旧版で訂正中だった下書き（保存済み記録は変更できません）" : "";
    for (const key of dropdowns) renderDropdown(key);
    renderRankStars();
    for (const key of ["opponent", "team"]) $(`${key}Suggestions`).hidden = true;
    renderHistory();
    renderCardRoundSummary();
    renderHeaderCard();
    updateSaveWarning();
  }
  function appendHighlighted(container, value, ranges) {
    for (const part of M.searchHighlightParts(value, ranges)) {
      if (part.matched) {
        const mark = document.createElement("mark");
        mark.textContent = part.text;
        container.append(mark);
      } else container.append(document.createTextNode(part.text));
    }
  }
  function isAppRecord(record) {
    return !record.id.startsWith("excel-datano:");
  }
  let editingRecordId = null;
  const editorControls = new Map();
  const editorObservers = [];
  $("recordEditor").addEventListener("close", () => {
    editorObservers.splice(0).forEach(observer => observer.disconnect());
  });
  function editorValues() {
    const original = state.records.find(record => record.id === editingRecordId);
    return Object.fromEntries([...editorControls].map(([key, control]) => {
      const value = control.toggle ? control.input.dataset.value
        : control.manual && control.input.selectedOptions[0]?.dataset.manual ? control.manual.value : control.input.value;
      if (original && ["myStars", "opponentStars"].includes(key) && value === C.formatStars(original.values[key])) {
        return [key, original.values[key]];
      }
      return [key, value];
    }));
  }
  function groupedEditorPicker(key, input, manual, choices) {
    const vehicle = key === "car" || key === "opponentCar";
    const groups = vehicle ? C.vehicleGroups(state.settings).map(group => ({
      name: group.manufacturer || "メーカー未分類", values: [...group.values]
    })) : Object.entries(state.settings.shopsByArea || {}).map(([name, values]) => ({ name, values: [...values] }));
    const known = new Set(groups.flatMap(group => group.values));
    const other = choices.map(([value]) => value).filter(value => value && !known.has(value));
    if (other.length) groups.push({ name: vehicle ? "メーカー未分類" : "エリア未分類", values: other });
    const picker = document.createElement("details");
    picker.className = "editor-grouped-picker";
    const summary = document.createElement("summary");
    const sync = () => {
      summary.textContent = input.selectedOptions[0]?.dataset.manual === "true"
        ? "直接入力…" : input.value || "未入力";
    };
    const choose = (text, action) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = text;
      button.onclick = () => { action(); sync(); picker.open = false; };
      return button;
    };
    picker.append(summary, choose("未入力", () => { input.value = ""; manual.hidden = true; }));
    picker.append(choose("直接入力…", () => {
      const previous = input.value;
      input.selectedIndex = Array.from(input.options).findIndex(option => option.dataset.manual === "true");
      manual.hidden = false;
      manual.value = previous || manual.value;
      manual.focus();
    }));
    for (const group of groups.filter(group => group.values.length)) {
      const section = document.createElement("details");
      const heading = document.createElement("summary");
      heading.textContent = group.name;
      section.append(heading);
      for (const value of [...new Set(group.values)]) {
        section.append(choose(value, () => {
          if (!Array.from(input.options).some(option => option.value === value)) input.add(new Option(value, value));
          input.value = value;
          manual.hidden = true;
        }));
      }
      picker.append(section);
    }
    input.hidden = true;
    sync();
    return picker;
  }
  function openRecordEditor(record) {
    if (busy || resetComplete || !isAppRecord(record)) return;
    editingRecordId = record.id;
    editorObservers.splice(0).forEach(observer => observer.disconnect());
    editorControls.clear();
    $("recordEditorError").hidden = true;
    const container = $("recordEditorInputs");
    container.replaceChildren();
    const round = document.createElement("div");
    const card = document.createElement("div");
    round.className = card.className = "session-fields editor-session-fields";
    const battle = document.createElement("div");
    battle.id = "recordEditorBattle";
    battle.className = "grid";
    const fields = new Map();
    const starResizers = [];
    const areas = [...new Set([...(state.settings.catalog?.common.areas.map(area => area.label) || M.prefectures),
      ...Object.keys(state.settings.shopsByArea || {}), ...state.records.flatMap(item => [item.values.battleArea, item.values.homeArea])])]
      .filter(Boolean);
    const showEditorError = error => {
      $("recordEditorError").textContent = error.message || String(error);
      $("recordEditorError").hidden = false;
    };
    const ordered = [...sessionFields, ...battleFieldOrder];
    for (const key of ordered) {
      const field = M.fields.find(([name]) => name === key);
      if (!field) throw new Error(`修正項目が不正です：${key}`);
      const fieldContainer = document.createElement("div");
      fieldContainer.dataset.field = key;
      const label = document.createElement("label");
      const title = fieldTitles[key] || field[1];
      if (title.includes("\n")) label.classList.add("two-line-caption");
      const caption = document.createElement("span");
      caption.className = "field-caption";
      caption.textContent = title;
      const controls = document.createElement("span");
      controls.className = "field-controls";
      const value = record.values[key];
      let choices = null;
      if (["battleArea", "homeArea"].includes(key)) {
        choices = [...new Set([...areas, value])]
          .filter(Boolean).map(item => [item, item]);
      } else if (["battleShop", "homeShop"].includes(key)) {
        choices = [...new Set([...Object.values(state.settings.shopsByArea || {}).flat(), value])]
          .filter(Boolean).map(item => [item, item]);
      } else if (dropdowns.includes(key)) {
        const defaults = ["myRank", "opponentRank"].includes(key)
          ? ["不明", "緑◆", "青◆", "赤◆", "エメラルド", "サファイア", "ルビー", "PRIDE"]
          : key === "behavior" ? state.records.map(item => item.values.behavior) : [];
        const options = [...new Set([...(C.choices(state.settings, key, record.values) || []),
          ...(state.settings[lists[key]] || []), ...defaults, value])].filter(Boolean);
        choices = options.map(item => [item, C.label(state.settings, key, item)]);
      }
      let input, manual, clearToggle;
      const toggle = key === "win" || checkboxes.includes(key);
      if (toggle) {
        input = document.createElement(key === "win" ? "button" : "input");
        input.type = key === "win" ? "button" : "checkbox";
        input.dataset.value = value;
        clearToggle = document.createElement("button");
        clearToggle.type = "button";
        clearToggle.className = "editor-clear-flag";
        clearToggle.setAttribute("aria-label", `${key === "win" ? "勝敗" : title.replace("\n", "")}を未入力に戻す`);
        const syncClear = () => {
          clearToggle.disabled = input.dataset.value === "";
          clearToggle.textContent = clearToggle.disabled ? "未入力" : "未入力に戻す";
        };
        clearToggle.onclick = () => {
          input.dataset.value = "";
          if (key === "win") input.setAttribute("aria-pressed", "false");
          else input.checked = false;
          syncClear();
        };
        if (key === "win") {
          input.className = "win-toggle";
          input.textContent = "勝";
          input.setAttribute("aria-pressed", String(value === "1"));
          input.onclick = () => {
            const pressed = input.getAttribute("aria-pressed") !== "true";
            input.setAttribute("aria-pressed", String(pressed));
            input.dataset.value = pressed ? "1" : "0";
            syncClear();
          };
        } else {
          input.checked = value === "1";
          input.onchange = () => { input.dataset.value = input.checked ? "1" : "0"; syncClear(); };
          label.className = "checkbox-field";
          addConditionIcon(caption, key);
        }
        syncClear();
      } else if (choices) {
        input = document.createElement("select");
        choices.unshift(["", "未入力"]);
        if (!choices.some(([optionValue]) => optionValue === value)) choices.push([value, value]);
        for (const [optionValue, text] of choices) input.add(new Option(text, optionValue));
        if (!["battleArea", "homeArea"].includes(key)) {
          const option = new Option("直接入力…", "");
          option.dataset.manual = "true";
          input.add(option);
          manual = document.createElement("input");
          manual.type = "text";
          manual.hidden = true;
          manual.setAttribute("aria-label", `${caption.textContent}を直接入力`);
          input.addEventListener("change", () => {
            manual.hidden = !input.selectedOptions[0]?.dataset.manual;
            if (!manual.hidden) { manual.value = value; manual.focus(); }
          });
        }
        input.value = value;
      } else {
        input = document.createElement(["myStars", "opponentStars"].includes(key) ? "textarea" : "input");
        if (key === "date") { input.type = "text"; setupDateValidation(input); }
        input.value = ["myStars", "opponentStars"].includes(key) ? C.formatStars(value) : value;
      }
      input.setAttribute("aria-label", title.replace("\n", ""));
      if (key === "win") fieldContainer.append(input, clearToggle);
      else if (checkboxes.includes(key)) {
        label.append(input, caption);
        fieldContainer.append(label, clearToggle);
      } else {
        controls.append(input);
        if (["car", "opponentCar", "battleShop", "homeShop", "teamShop"].includes(key)) {
          controls.append(groupedEditorPicker(key, input, manual, choices));
        }
        if (manual) controls.append(manual);
        label.append(caption, controls);
        fieldContainer.append(label);
        if (key === "date") attachDateCalendar(input, "recordEditorDateCalendar", showEditorError);
      }
      editorControls.set(key, { input, manual, toggle });
      fields.set(key, fieldContainer);
    }
    for (const key of ["myStars", "opponentStars"]) {
      const { input } = editorControls.get(key);
      const resize = setupStarInput(input, editorObservers);
      starResizers.push(resize);
      const rankKey = key === "myStars" ? "myRank" : "opponentRank";
      const validate = () => input.setCustomValidity(M.rankStarsError(editorValues()[rankKey], input.value));
      input.addEventListener("input", validate);
      editorControls.get(rankKey).input.addEventListener("change", validate);
      setupRankStars(input, key, direction => {
        const values = M.adjustRankStars(editorValues(), key, direction);
        const rank = editorControls.get(rankKey).input;
        if (!Array.from(rank.options).some(option => option.value === values[rankKey])) rank.add(new Option(values[rankKey], values[rankKey]));
        rank.value = values[rankKey];
        input.value = C.formatStars(values[key]);
        validate();
        resize();
      }, showEditorError);
    }
    round.append(...roundFields.map(key => fields.get(key)));
    card.append(...["card", "myRank", "myStars"].map(key => fields.get(key)));
    const row = (name, ...keys) => battleRow(name, ...keys.map(key => fields.get(key)));
    fields.get("teamShop").classList.add("secondary-battle-field");
    const course = document.createElement("div");
    course.className = "course-block full-width";
    const conditions = document.createElement("div");
    conditions.className = "checkbox-row course-conditions";
    conditions.append(...["choice", "night", "random"].map(key => fields.get(key)));
    course.append(fields.get("course"), conditions);
    fields.get("win").className = "full-width win-field";
    battle.append(
      row("opponent", "opponent", "nameNote"),
      row("affiliation", "homeArea", "homeShop"),
      row("rank", "opponentRank", "opponentStars"),
      row("team", "team", "teamShop"),
      course, fields.get("car"), fields.get("opponentCar"),
      row("shop", "battleArea", "battleShop"),
      row("behavior", "behavior", "note"), fields.get("win")
    );
    container.append(round, card, battle);
    $("recordEditor").showModal();
    starResizers.forEach(resize => resize());
  }
  function recordsTable(records, mode, { matches = new Map(), filters = {}, savedStats = null } = {}) {
    const opponentHistory = mode === "opponent";
    const showAffiliation = opponentHistory;
    const columns = [
      ["日付", r => [r.opponentConfirmedAt ? M.matchDateTime(r) : r.values.date,
        [r.values.season, r.values.round].filter(Boolean).join(" / "),
        !showAffiliation && r.temporaryNo ? `仮No. ${r.temporaryNo}` : ""].filter(Boolean).join("\n")],
      ...(showAffiliation ? [
        ["修正"],
        ["登録No.", r => isAppRecord(r) ? r.temporaryNo : r.id.slice("excel-datano:".length)]
      ] : []),
      ["自カード", r => r.values.card],
      ...(showAffiliation ? [
        ["相手・ランク", r => r.values.opponent],
        ["エリア：店舗"],
        ["チーム"]
      ] : []),
      ...(!showAffiliation ? [["相手ランク", r => [r.values.opponentRank, C.formatStars(r.values.opponentStars)].filter(Boolean).join("\n")]] : []),
      ["コース", r => C.label(state.settings, "course", r.values.course)],
      ...(!opponentHistory ? [["勝敗", r => r.values.win === "1" ? "勝" : r.values.win === "0" ? "負" : "未入力"]] : []),
      ...(!showAffiliation ? [
        ["CNメモ・追加メモ", r => [
          r.values.nameNote ? `CN：${r.values.nameNote}` : "",
          r.values.note ? `追加：${r.values.note}` : ""
        ].filter(Boolean).join("\n")]
      ] : [])
    ];
    const wrapper = document.createElement("div");
    wrapper.className = "records-table-scroll";
    wrapper.tabIndex = 0;
    wrapper.setAttribute("role", "region");
    wrapper.setAttribute("aria-label", showAffiliation ? "保存済みの対戦一覧" : "同じ相手の過去記録一覧");
    const table = document.createElement("table");
    table.className = "records-table";
    const header = table.createTHead().insertRow();
    for (const [label] of columns) {
      const th = document.createElement("th");
      th.scope = "col";
      th.textContent = label;
      if (Object.hasOwn(filters, label)) th.append(filters[label]);
      header.append(th);
    }
    const body = table.createTBody();
    for (const record of records) {
      const row = body.insertRow();
      row.classList.toggle("record-win", record.values.win === "1");
      row.classList.toggle("record-provisional", showAffiliation && isAppRecord(record));
      const outcome = record.values.win === "1" ? "勝" : record.values.win === "0" ? "負" : "未入力";
      const rowDetails = (showAffiliation
        ? `相手ランク：${record.values.opponentRank || "未入力"}\n★・PRIDE：${C.formatStars(record.values.opponentStars) || "未入力"}` +
          "\n"
        : "") +
        `自車：${record.values.car || "未入力"}\n相手車：${record.values.opponentCar || "未入力"}` +
        (showAffiliation ? `\nCNメモ：${record.values.nameNote || "未入力"}\n追加メモ：${record.values.note || "未入力"}` : "") +
        (opponentHistory ? `\n勝敗：${outcome}` : "");
      row.title = rowDetails;
      if (showAffiliation) row.addEventListener("mouseenter", () => {
        const stats = M.excelHistoryStats(state.records, { ...record.values, course: "" }, state.settings.shopAliases);
        const rate = stats.total
          ? `${stats.total.wins}勝 / ${stats.total.matches}戦（${Math.round(stats.total.wins / stats.total.matches * 100)}%）`
          : stats.reason;
        row.title = `Excel基準：${rate}\n${rowDetails}`;
      }, { once: true });
      const found = matches.get(record) || {};
      function appendPair(cell, firstKey, secondKey) {
        const first = record.values[firstKey];
        const second = record.values[secondKey];
        if (first) appendHighlighted(cell, first, found[firstKey]);
        if (first && second) cell.append("：");
        if (second) appendHighlighted(cell, second, found[secondKey]);
        if (!first && !second) cell.append("－");
      }
      for (const [label, value] of columns) {
        const cell = row.insertCell();
        if (label === "修正") {
          if (isAppRecord(record)) {
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = "修正";
            button.setAttribute("aria-label", `${record.values.date} ${record.values.opponent}の記録を修正`);
            button.onclick = () => openRecordEditor(record);
            cell.append(button);
          } else cell.textContent = "—";
        } else if (label === "相手・ランク" && showAffiliation) {
          const name = record.values.opponent;
          if (opponentHistory && name) {
            const copy = document.createElement("button");
            copy.type = "button";
            copy.className = "opponent-copy";
            copy.setAttribute("aria-label", `${name}をコピー（${outcome}）`);
            appendHighlighted(copy, name, found.opponent);
            copy.onclick = async () => {
              const status = $("opponentCopyStatus");
              status.hidden = false;
              try {
                if (!navigator.clipboard?.writeText) throw new Error("コピー非対応");
                await navigator.clipboard.writeText(name);
                status.textContent = "相手名をコピーしました。";
              } catch {
                status.textContent = "クリップボードにコピーできませんでした。相手名を選択して手動でコピーしてください。";
              }
            };
            cell.append(copy);
          } else appendHighlighted(cell, name || "—", found.opponent);
          const rank = document.createElement("span");
          rank.className = "record-opponent-rank";
          rank.textContent = [record.values.opponentRank || "ランク未入力", C.formatStars(record.values.opponentStars)].filter(Boolean).join("\n");
          cell.append(rank);
          for (const [key, caption] of [["nameNote", "CNメモ"], ["note", "追加メモ"]]) {
            if (!found[key]) continue;
            cell.append(document.createTextNode(`\n${caption}：`));
            appendHighlighted(cell, record.values[key], found[key]);
          }
        } else if (label === "エリア：店舗") {
          cell.append("所属＝");
          appendPair(cell, "homeArea", "homeShop");
          cell.append("\n対戦＝");
          appendPair(cell, "battleArea", "battleShop");
        } else if (opponentHistory && label === "チーム") {
          appendPair(cell, "team", "teamShop");
        } else if (!showAffiliation && label === "相手ランク") {
          cell.classList.add("record-rank-cell");
          cell.textContent = value(record) || "—";
        } else if (!showAffiliation && label === "コース") {
          cell.append(value(record) || "—");
          const stats = savedStats.courses.get(record.values.course);
          const rate = winRateNode(stats.wins, stats.matches,
            `${stats.wins.toLocaleString("ja-JP")} / ${stats.matches.toLocaleString("ja-JP")}（${Math.round(stats.wins / stats.matches * 100)}%）`);
          rate.classList.add("history-rate");
          rate.title = "端末内の保存済み記録全体の同じ相手・コース戦績" +
            (stats.unknown ? `（勝敗未入力${stats.unknown.toLocaleString("ja-JP")}件を対戦数に含む）` : "");
          cell.append(rate);
        } else cell.textContent = value(record) || "—";
      }
    }
    wrapper.append(table);
    return wrapper;
  }
  function fitResult(id) {
    const hint = $(id);
    if (!hint || !hint.clientWidth || !hint.textContent) return;
    hint.style.removeProperty("font-size");
    const range = document.createRange();
    range.selectNodeContents(hint);
    const textWidth = range.getBoundingClientRect().width;
    if (textWidth > hint.clientWidth) {
      const size = parseFloat(getComputedStyle(hint).fontSize);
      hint.style.fontSize = `${Math.floor(size * hint.clientWidth / textWidth * 100) / 100}px`;
    }
  }
  function renderHistory() {
    renderCatalogWarnings();
    for (const key of highlightedFields) {
      const empty = !state.draft.values[key].trim();
      $(`field-${key}`).classList.toggle("needs-entry", empty);
      $(`manual-${key}`)?.classList.toggle("needs-entry", empty);
    }
    $("opponentManufacturer").classList.toggle("needs-entry", !$("opponentManufacturer").value);
    $("primaryFields").classList.toggle("current-win", $("field-win").getAttribute("aria-pressed") === "true");
    const history = M.findHistory(state.records, state.draft.values, state.settings.shopAliases);
    const records = history.filter(record => record.id !== state.draft.id);
    const saved = M.savedOpponentStats(state.records, state.draft.values, state.settings.shopAliases, history);
    const editingLatest = saved.latestMatch?.id === state.draft.id;
    let previous = editingLatest ? null : saved.latestMatch;
    let cnNote = previous?.values.nameNote || "";
    if (editingLatest || !cnNote.trim()) {
      let previousAt = "", latestCnAt = "";
      for (const record of records) {
        const hasCnNote = Boolean(record.values.nameNote.trim());
        if (!editingLatest && !hasCnNote) continue;
        const at = M.matchDateTime(record, state.settings.shopAliases);
        if (editingLatest && at > previousAt) {
          previousAt = at;
          previous = record;
        }
        if (hasCnNote && at > latestCnAt) {
          latestCnAt = at;
          cnNote = record.values.nameNote;
        }
      }
    }
    $("field-nameNote").placeholder = cnNote.trim() ? `過去：${cnNote}` : "";
    const note = previous?.values.note || "";
    $("field-note").placeholder = note ? `前回：${note}` : "";
    const at = M.hasCurrentOpponentTime(state.draft, state.settings.shopAliases)
      ? state.draft.opponentConfirmedAt : "";
    $("opponentTimeInfo").hidden = !state.draft.values.opponent.trim();
    $("opponentTimeInfo").textContent = at
      ? at.slice(0, 10) === state.draft.values.date
        ? `相手入力開始時刻 ${at.slice(11, 19)}（端末時刻）`
        : "対戦日と取得日が異なるため、CSVには日付のみを出力します。"
      : "相手情報の入力開始時に時刻を取得します。未取得の場合は保存時刻を使います。";
    const rank = $("field-opponentRank");
    rank.dataset.rank = ["サファイア", "ルビー", "PRIDE"].includes(rank.value) ? rank.value : "";
    const behavior = state.draft.values.behavior;
    const brakeFlash = [behavior, C.label(state.settings, "behavior", behavior)]
      .some(text => text.normalize("NFKC").includes("ブレフラ"));
    for (const id of ["field-behavior", "manual-behavior"]) $(id).classList.toggle("brake-flash", brakeFlash);
    const identityReady = state.draft.values.opponent.trim() && state.draft.values.homeShop.trim();
    const resultNode = (count, matches, unit, unknown = 0) => {
      const text = `${count.toLocaleString("ja-JP")}${unit} / ${matches.toLocaleString("ja-JP")}戦` +
        `（${matches ? `${Math.round(count / matches * 100)}%` : "—"}）`;
      const node = winRateNode(count, matches, text);
      node.title = unit === "回" ? "対象の相手との保存済み全対戦に対する選択権取得率"
        : "端末内の保存済み正式・アプリ記録全体から集計" +
          (unknown ? `（勝敗未入力${unknown.toLocaleString("ja-JP")}件を対戦数に含む）` : "");
      return node;
    };
    const resultRow = (title, value) => {
      const row = document.createElement("span");
      row.className = "history-result-row";
      const label = document.createElement("span");
      label.className = "history-result-label";
      const colon = document.createElement("span");
      colon.textContent = "：";
      label.append(title, colon);
      const content = document.createElement("span");
      content.append(value);
      row.append(label, content);
      return row;
    };
    const matchContext = record => record
      ? [M.matchDateTime(record, state.settings.shopAliases),
        [record.values.season, record.values.round].filter(Boolean).join(" ")].filter(Boolean).join("　") : "なし";
    $("opponentResult").replaceChildren(
      resultRow("前回対戦", matchContext(saved.latestMatch)),
      resultRow("勝率", identityReady
        ? resultNode(saved.total.wins, saved.total.matches, "勝", saved.total.unknown) : "相手名と所属店を選択してください"));
    const color = M.winRateColor(saved.total.wins, saved.total.matches);
    $("field-opponent").style.backgroundColor = color?.background || "";
    $("field-opponent").style.color = color?.foreground || "";
    const courseMatch = M.previousCourseMatch(state.records, state.draft.values, state.settings.shopAliases, state.draft.id, records);
    const result = M.previousOutcome(courseMatch);
    $("field-course").classList.toggle("previous-win", result === "1");
    $("field-course").classList.toggle("previous-loss", result === "0");
    const course = state.draft.values.course;
    const courseStats = saved.courses.get(course) || { wins: 0, matches: 0, unknown: 0 };
    $("courseResult").replaceChildren(
      resultRow("前回勝", matchContext(saved.courseLastWins.get(course))),
      resultRow("勝率", !course ? "未選択" : identityReady
        ? resultNode(courseStats.wins, courseStats.matches, "勝", courseStats.unknown) : "相手名と所属店を選択してください"),
      resultRow("選択率", identityReady
        ? resultNode(saved.choice.choices, saved.choice.matches, "回") : "相手名と所属店を選択してください"));
    $("history").classList.toggle("history-empty", !records.length);
    $("history").replaceChildren();
    $("history").append(records.length ? recordsTable(records.slice(0, 10), "current", { savedStats: saved })
      : document.createTextNode("該当する過去対戦はありません。"));
  }
  function updateColumnFilter(select, records, key) {
    const previous = select.value;
    const values = [...new Set(records.map(record => record.values[key]).filter(Boolean))];
    const names = key === "card"
      ? M.sortCardNames(values, cardNames())
      : key === "date" ? values.sort().reverse() : values.sort((a, b) => a.localeCompare(b, "ja"));
    const options = document.createDocumentFragment();
    options.append(new Option("すべて", ""));
    for (const name of names) options.append(new Option(name, name));
    select.replaceChildren(options);
    select.value = names.includes(previous) ? previous : "";
  }
  function renderRecords() {
    if (resetComplete) return;
    $("recordCount").textContent = `(${state.records.length.toLocaleString("ja-JP")}件)`;
    renderSavedRecords();
  }
  function renderSummary() {
    const cards = cardNames();
    const seasons = M.summarizePivot(state.records, cards, state.settings.catalog?.common.courses);
    const number = value => value.toLocaleString("ja-JP");
    const rate = stats => stats.total ? `${(stats.wins / stats.total * 100).toFixed(1)}%` : "—";
    function resultNode(stats) {
      const result = document.createElement("span");
      result.className = "summary-result";
      const values = document.createElement("span");
      values.className = "summary-values";
      colorWinRate(values, stats.wins, stats.total);
      for (const text of [`${number(stats.wins)}勝`, " / ", `${number(stats.total)}戦`]) {
        const part = document.createElement("span");
        part.textContent = text;
        values.append(part);
      }
      values.append(winRateNode(stats.wins, stats.total, `（${rate(stats)}）`));
      result.append(values);
      if (stats.unknown) {
        const unknown = document.createElement("span");
        unknown.className = "summary-unknown";
        unknown.textContent = `（勝敗未入力 ${number(stats.unknown)}）`;
        result.append(unknown);
      }
      return result;
    }
    function expandable(parent, key, label, stats, initiallyOpen) {
      const details = document.createElement("details");
      details.className = "summary-group";
      rememberDetails(details, `summary:${key}`, initiallyOpen);
      const summary = document.createElement("summary");
      const name = document.createElement("span");
      name.textContent = label || "未入力";
      summary.append(name, resultNode(stats));
      details.append(summary);
      parent.append(details);
      return details;
    }
    function cardTable(parent, rows) {
      const entries = rows.flatMap(card => [
        { card: card.name, label: "合計", stats: card, total: true },
        ...card.ranks.map(rank => ({ card: card.name,
          label: [rank.name || "ランク未入力", C.formatStars(rank.stars)].filter(Boolean).join(" "), stats: rank }))
      ]);
      const table = settingsTable(entries.map(entry => [
        entry.total ? entry.card || "未入力" : "", entry.label, number(entry.stats.wins), number(entry.stats.total),
        winRateNode(entry.stats.wins, entry.stats.total, rate(entry.stats)), number(entry.stats.unknown)
      ]), ["カード", "自ランク・★／PRIDE", "勝数", "戦数", "勝率", "未入力"]);
      table.classList.add("summary-table");
      const tableRows = Array.from(table.tBodies[0].rows);
      tableRows.forEach((row, index) => {
        const color = cardColor(cards, entries[index].card);
        if (color) row.dataset.cardColor = color;
        row.classList.toggle("summary-rank-row", !entries[index].total);
        row.classList.toggle("summary-card-total", !!entries[index].total);
        if (!entries[index].total) {
          row.hidden = true;
          return;
        }
        const rankRows = [];
        for (let i = index + 1; i < entries.length && !entries[i].total; i++) rankRows.push(tableRows[i]);
        if (!rankRows.length) return;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "summary-rank-toggle";
        button.setAttribute("aria-expanded", "false");
        button.setAttribute("aria-label", `${entries[index].card || "未入力"}の自ランク別内訳`);
        button.textContent = "▶ 合計";
        button.onclick = () => {
          const open = button.getAttribute("aria-expanded") !== "true";
          button.setAttribute("aria-expanded", String(open));
          button.textContent = `${open ? "▼" : "▶"} 合計`;
          rankRows.forEach(rankRow => { rankRow.hidden = !open; });
        };
        row.cells[1].replaceChildren(button);
      });
      const wrapper = document.createElement("div");
      wrapper.className = "summary-table-scroll";
      wrapper.append(table);
      parent.append(wrapper);
    }
    function courseGroups(parent, groups, key, initiallyOpen) {
      for (const group of groups) {
        const groupDetails = expandable(parent, JSON.stringify([...key, group.name]),
          group.name || "分類未設定", group, initiallyOpen);
        for (const course of group.courses) {
          const courseDetails = expandable(groupDetails, JSON.stringify([...key, group.name, course.name]),
            C.label(state.settings, "course", course.name) || "コース未入力", course, false);
          cardTable(courseDetails, course.cards);
        }
      }
    }
    for (const [id, kind] of [["summaryCards", "card"], ["summaryDays", "day"], ["summaryCourses", "course"]]) {
      const container = $(id);
      container.style.setProperty("--summary-count-width", `calc(${number(state.records.length).length}ch + 1em)`);
      container.replaceChildren();
      const current = document.createElement("div");
      current.className = "summary-current";
      const values = state.draft.values;
      const title = document.createElement("strong");
      title.textContent = kind === "day" ? "選択中の日付" : "選択中のラウンド";
      const context = document.createElement("p");
      context.textContent = [values.season || "シーズン未入力", values.round || "ラウンド未入力",
        ...(kind === "day" ? [values.date || "日付未入力"] : [])].join(" / ");
      current.append(title, context);
      if (values.season && values.round && (kind !== "day" || values.date)) {
        const season = seasons.find(item => item.name === values.season);
        const round = season?.rounds.find(item => item.name === values.round);
        const stats = kind === "day" ? round?.days.find(item => item.name === values.date) : round;
        const total = document.createElement("p");
        const currentStats = stats || { wins: 0, total: 0, unknown: 0 };
        total.className = "summary-total";
        total.append("合計 ", resultNode(currentStats));
        current.append(total);
        if (kind === "course" && stats?.courseGroups.length) {
          courseGroups(current, stats.courseGroups, ["course-current", values.season, values.round], true);
        } else if (kind !== "course" && stats?.cards.length) cardTable(current, stats.cards);
        else current.append(document.createTextNode("該当する保存済み記録はありません。"));
      } else {
        current.append(document.createTextNode("ラウンド情報を入力してください。"));
      }
      container.append(current);
      if (!seasons.length) {
        container.append(document.createTextNode("集計できる保存済み記録はありません。"));
        continue;
      }
      for (const season of seasons) {
        const seasonKey = JSON.stringify([kind, season.name]);
        const seasonDetails = expandable(container, seasonKey, season.name, season,
          season.name === state.draft.values.season);
        for (const round of season.rounds) {
          const current = season.name === state.draft.values.season && round.name === state.draft.values.round;
          const roundDetails = expandable(seasonDetails, JSON.stringify([kind, season.name, round.name]),
            round.name, round, current);
          if (kind === "card") cardTable(roundDetails, round.cards);
          else if (kind === "course") courseGroups(roundDetails, round.courseGroups, [kind, season.name, round.name], current);
          else for (const day of round.days) {
            const dayDetails = expandable(roundDetails, JSON.stringify([kind, season.name, round.name, day.name]),
              day.name, day, false);
            cardTable(dayDetails, day.cards);
          }
        }
      }
    }
  }
  function renderSavedRecords() {
    if (resetComplete) return;
    if (!$("savedRecords").open) {
      $("recordList").replaceChildren();
      $("recordSearchInfo").textContent = "";
      $("historyPages").hidden = true;
      return;
    }
    const query = $("search").value.trim();
    updateColumnFilter(historyDateFilter, state.records, "date");
    const date = historyDateFilter.value;
    const selectedOpponent = historyOpponentFilter.value;
    const selectedCard = historyCardFilter.value;
    const opponentQuery = historyOpponentSearch.value.trim();
    let result = M.recordHistoryPage(state.records, query, historyPage, selectedOpponent, selectedCard, date, opponentQuery);
    const searchRows = result.searchRows;
    updateColumnFilter(historyOpponentFilter, searchRows, "opponent");
    if (!historyOpponentOptions.hidden) renderHistoryOpponentOptions();
    updateColumnFilter(historyCardFilter, searchRows.filter(M.opponentNameFilter(historyOpponentFilter.value)), "card");
    if (selectedOpponent !== historyOpponentFilter.value || selectedCard !== historyCardFilter.value) {
      result = M.recordHistoryPage(state.records, query, historyPage, historyOpponentFilter.value, historyCardFilter.value, date, opponentQuery);
    }
    const opponent = historyOpponentFilter.value;
    historyPage = result.page;
    const count = value => value.toLocaleString("ja-JP");
    const total = query || date || opponent || opponentQuery || historyCardFilter.value ? `検索結果：${count(result.total)}件 / 全${count(state.records.length)}件`
      : `全${count(result.total)}件`;
    $("recordSearchInfo").textContent = result.total
      ? `${total}（${count(result.firstShown)}〜${count(result.lastShown)}件目を表示）` : total;
    $("historyPages").hidden = result.lastPage === 0;
    $("historyPrevious").disabled = historyPage === 0;
    $("historyNext").disabled = historyPage === result.lastPage;
    $("historyPageNumber").textContent = `${count(historyPage + 1)} / ${count(result.lastPage + 1)}ページ`;
    const container = $("recordList");
    const left = container.firstElementChild?.scrollLeft || 0;
    const filters = { 日付: historyDateFilter, "相手・ランク": historyOpponentControls, 自カード: historyCardFilter };
    const focused = [historyDateFilter, historyOpponentSearch, historyOpponentToggle, historyCardFilter]
      .find(filter => filter === document.activeElement);
    const selection = focused === historyOpponentSearch
      ? [focused.selectionStart, focused.selectionEnd, focused.selectionDirection] : null;
    const wrapper = recordsTable(result.rows, "opponent", { matches: result.matches, filters });
    container.replaceChildren(wrapper);
    wrapper.scrollLeft = left;
    if (focused) focused.focus({ preventScroll: true });
    if (selection) historyOpponentSearch.setSelectionRange(...selection);
  }
  function changeHistoryPage(step, button) {
    historyPage += step;
    renderSavedRecords();
    if (button.disabled) $(step > 0 ? "historyPrevious" : "historyNext").focus();
  }
  function renderSettings() {
    renderTheme();
    for (const key of Object.keys(settingLabels)) {
      $(`list-${key}`).replaceChildren(...(state.settings[key] || []).map(value =>
        new Option(key === "courses" ? C.label(state.settings, "course", value) : value, value)));
    }
    const selectedSeason = $("roundSeason").value;
    const seasons = state.settings.catalog?.common.seasons || [];
    $("roundSeason").replaceChildren(new Option("選択してください", ""), ...seasons.map(season => new Option(season.label, season.id)));
    $("roundSeason").value = seasons.some(season => season.id === selectedSeason) ? selectedSeason
      : seasons.find(season => season.label === state.draft.values.season)?.id || "";
    renderRoundChoices();
    renderOpponentTeams();
    $("catalogInfo").textContent = state.settings.catalog
      ? `設定済み：${state.settings.catalog.common.vehicles.length}車種・${state.settings.catalog.common.rounds.length}ラウンド・${state.settings.catalog.common.stores.length}店舗・${state.settings.catalog.personal.cards.length}カード`
      : "マスターは未登録です。初回は対戦履歴以外の設定マスターをすべて取り込んでください。";
  }
  function renderTheme() {
    const dark = state.settings.theme === "dark";
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    if (viewerReady) postViewer({ type: "theme", theme: dark ? "dark" : "light" });
    $("themeToggle").setAttribute("aria-label", dark ? "明色に切替" : "暗色に切替");
    $("themeToggle").title = dark ? "明色に切替" : "暗色に切替";
    $("themeToggle").setAttribute("aria-pressed", String(dark));
  }
  async function run(action, errorTarget = null) {
    if (busy || resetComplete) return;
    busy = true;
    $("headerCard").disabled = true;
    $("entryFields").disabled = true;
    $("masterFields").disabled = true;
    $("backgroundFields").disabled = true;
    $("excelExportFields").disabled = true;
    $("maintenanceFields").disabled = true;
    try {
      if (!failure) $("error").hidden = true;
      await flush();
      await action();
    } catch (error) {
      report(error);
      if (errorTarget) {
        errorTarget.textContent = `${error.message || String(error)} 修正内容は保存されていません。` +
          (failure ? "この修正画面の内容は救出用JSONに含まれません。画面を閉じる前に内容を控えてください。" : "");
        errorTarget.hidden = false;
      }
    }
    finally {
      busy = false;
      if (!resetComplete) {
        $("headerCard").disabled = false;
        $("entryFields").disabled = false;
        $("masterFields").disabled = false;
        if (backgrounds) $("backgroundFields").disabled = false;
        $("excelExportFields").disabled = false;
        $("maintenanceFields").disabled = false;
      }
    }
  }
  function download(name, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  function backupText() {
    return JSON.stringify({ ...M.withoutCardNumbers(state), revision: undefined, exportedAt: new Date().toISOString() }, null, 2);
  }
  function maintenanceCounts() {
    const app = state.records.filter(isAppRecord).length;
    const hasDraft = M.hasMatchDraft(state.draft, state.paste, state.playerSearch);
    return { official: state.records.length - app, app, hasDraft };
  }
  function formatBytes(value) {
    return Number.isFinite(value) ? `${(value / 1024 / 1024).toFixed(2)} MiB` : "取得不可";
  }
  async function usageSnapshot() {
    const counts = maintenanceCounts();
    const stateBytes = new Blob([JSON.stringify(M.withoutCardNumbers(state))]).size;
    const estimate = navigator.storage?.estimate ? await navigator.storage.estimate() : null;
    const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : null;
    const caches = globalThis.caches ? await maintenance.cacheNames() : null;
    return {
      appVersion: maintenance.version,
      ...counts,
      stateJsonBytes: stateBytes,
      originUsageBytes: estimate?.usage ?? null,
      originQuotaBytes: estimate?.quota ?? null,
      persistentStorage: persisted,
      appCacheGenerations: caches?.length ?? null,
      saveState: failure ? "失敗" : pending ? "保存中" : "保存済み",
      secureContext: window.isSecureContext,
      serviceWorkerSupported: "serviceWorker" in navigator,
      online: navigator.onLine
    };
  }
  async function updateUsage() {
    const data = await usageSnapshot();
    if (resetComplete) return;
    $("usageInfo").textContent = [
      `正式な過去記録：${data.official.toLocaleString("ja-JP")}件`,
      `Excel未反映のアプリ入力記録：${data.app.toLocaleString("ja-JP")}件`,
      `対戦情報の下書き：${data.hasDraft ? "あり" : "なし"}（日付・カード等の継続値は除く）`,
      `アプリ内データのJSON換算：${formatBytes(data.stateJsonBytes)}（保存容量・メモリ実測ではありません）`,
      `同じ接続先全体の保存使用量：約${formatBytes(data.originUsageBytes)} / 保存上限の目安：${formatBytes(data.originQuotaBytes)}`,
      `アプリ用キャッシュ：${data.appCacheGenerations === null ? "確認非対応" : `${data.appCacheGenerations}世代`}`,
      `ストレージ保持：${data.persistentStorage === null ? "確認非対応" : data.persistentStorage ? "許可済み" : "未許可"}`,
      `保存状態：${data.saveState}`
    ].join("\n");
    return data;
  }
  function finishReset() {
    resetComplete = true;
    $("headerCard").disabled = true;
    $("headerCard").replaceChildren(new Option("未入力", ""));
    $("headerRank").textContent = "未入力";
    $("headerStars").textContent = "未入力";
    document.querySelector("header").dataset.cardColor = "green";
    document.querySelector(".top-navigation").dataset.cardColor = "green";
    $("themeToggle").disabled = true;
    if (backgrounds) {
      backgrounds.notify();
      backgrounds.dispose();
    }
    db.close();
    resultObservers.forEach(observer => observer.disconnect());
    state = null;
    masterPreview = null;
    masterFiles = [];
    slotCatalog = slotCard = null;
    slotVehicleIds = [];
    historyDateFilter.replaceChildren();
    historyOpponentFilter.replaceChildren();
    historyCardFilter.replaceChildren();
    const main = document.querySelector("main");
    const heading = document.createElement("h2");
    heading.textContent = "このアプリの端末内データを初期化しました";
    const message = document.createElement("p");
    message.textContent = "このタブを閉じてください。再利用する場合は開き直し、マスターまたはJSONバックアップを読み込んでください。別タブに残る古い内容を救出した場合は、消去済みデータの再取込に注意してください。";
    main.replaceChildren(heading, message, $("status").closest("footer"));
    $("status").textContent = "初期化完了・このタブでの入力と保存は停止しています";
    $("status").hidden = false;
    $("error").hidden = true;
  }
  buildFields();
  for (const label of document.querySelectorAll("label")) {
    if (label.classList.contains("plain-label")) continue;
    const caption = document.createElement("span");
    caption.className = "field-caption";
    const controls = document.createElement("span");
    controls.className = "field-controls";
    for (const node of Array.from(label.childNodes)) {
      if (node.nodeType === Node.TEXT_NODE) caption.append(node);
      else controls.append(node);
    }
    label.append(caption, controls);
  }
  for (const key of checkboxes) {
    const input = $(`field-${key}`);
    const label = input.closest("label");
    const caption = label.querySelector(".field-caption");
    addConditionIcon(caption, key);
    label.replaceChildren(input, caption);
  }
  const courseLabel = $("field-course").closest("label");
  $("field-course").setAttribute("aria-label", "コース");
  const courseField = document.createElement("div");
  courseField.className = "course-field";
  const courseHeading = document.createElement("div");
  courseHeading.className = "course-heading";
  courseHeading.append(courseLabel.querySelector(".field-caption"));
  courseField.append(courseHeading, courseLabel.querySelector(".field-controls"));
  courseLabel.replaceWith(courseField);
  $("courseBlock").querySelector(".course-conditions").prepend($("courseChoice"));
  const battleField = key => $(`field-${key}`).closest("[data-field]");
  const battleRow = (name, ...children) => {
    const row = document.createElement("div");
    row.className = `battle-row battle-row-${name}`;
    row.append(...children);
    return row;
  };
  battleField("note").classList.remove("full-width");
  $("primaryFields").replaceChildren(
    battleRow("opponent", battleField("opponent"), battleField("nameNote")),
    battleRow("affiliation", battleField("homeArea"), battleField("homeShop")), $("opponentResult"),
    battleRow("rank", battleField("opponentRank"), battleField("opponentStars")),
    battleRow("team", battleField("team"), battleField("teamShop")),
    $("courseBlock"), $("courseResult"), $("courseHistory"), battleField("car"), battleField("opponentCar"),
    battleRow("shop", battleField("battleArea"), battleField("battleShop")),
    battleRow("behavior", battleField("behavior"), battleField("note")),
    battleField("win")
  );
  for (const [key, accessibleName] of [["teamShop", "チーム所属店舗"], ["battleShop", "対戦店舗"]]) {
    if (key === "teamShop") battleField(key).classList.add("secondary-battle-field");
    $(`field-${key}`).setAttribute("aria-label", accessibleName);
  }
  for (const button of document.querySelectorAll("[data-help]")) {
    button.addEventListener("click", () => {
      $("helpTitle").textContent = button.getAttribute("aria-label");
      $("helpContent").replaceChildren($(button.dataset.help).content.cloneNode(true));
      $("helpDialog").showModal();
    });
  }
  $("closeHelp").onclick = () => $("helpDialog").close();
  $("helpDialog").addEventListener("keydown", event => {
    if (event.key === "Escape" && !event.isComposing) {
      event.preventDefault();
      $("helpDialog").close();
    }
  });
  for (const id of ["cardTeamDetails"]) {
    let width = 0;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width === width) return;
      width = entry.contentRect.width;
      fitResult(id);
    });
    observer.observe($(id));
    resultObservers.push(observer);
  }
  for (const button of document.querySelectorAll("[data-tab]")) button.onclick = () => showTab(button.dataset.tab);
  async function updateBackground(row, file) {
    const status = row.querySelector("[role=status]");
    const previous = status.textContent;
    let saved = false;
    backgroundSaving = true;
    status.textContent = "保存中…";
    try {
      if (file) await RecordBackgrounds.validate(file);
      await S.writeBackground(db, row.dataset.background, file ? { name: file.name, blob: file } : null, revision);
      saved = true;
      backgrounds.notify(row.dataset.background);
      await backgrounds.refresh(row.dataset.background);
    } catch (error) {
      status.textContent = saved ? "保存しましたが表示を更新できません。再読み込みしてください。" : previous;
      throw error;
    } finally {
      backgroundSaving = false;
    }
  }
  for (const row of document.querySelectorAll("[data-background]")) {
    const input = row.querySelector("input");
    input.addEventListener("change", () => {
      const file = input.files[0];
      input.value = "";
      if (!file) return;
      void run(() => updateBackground(row, file));
    });
    row.querySelector("button").onclick = () => run(() => updateBackground(row, null));
  }
  window.addEventListener("message", event => {
    if (event.origin !== viewerOrigin || event.source !== $("viewerFrame").contentWindow ||
        !event.data || event.data.channel !== viewerChannel) return;
    if (event.data.type === "confirm-ready" && viewerConfirmation?.id === event.data.id) {
      viewerConfirmation.resolve(true);
      return;
    }
    if (event.data.type === "ready") {
      viewerReady = true;
      clearTimeout(viewerLoadTimer);
      $("viewerStatus").textContent = "Viewerと実績を同期しています。";
      setViewerToolbarReady(false);
      viewerToolbarSeq = 0;
      viewerToolbarToken = crypto.randomUUID();
      postViewer({ type: "toolbar-init", token: viewerToolbarToken });
      clearTimeout(viewerToolbarTimer);
      viewerToolbarTimer = setTimeout(() => {
        if (!viewerToolbarReady) $("viewerStatus").textContent = "Viewerの共通検索に接続できません。両方を最新版に更新してください。";
      }, 5000);
      if (state) postViewer({ type: "theme", theme: state.settings.theme === "dark" ? "dark" : "light" });
      if (activeTab === "viewer") postViewer({ type: "display", mode: selectedSections.viewer });
      if (state) void flush().then(() => sendViewerSnapshot(state), error => {
        reportPersistenceFailure(error);
      });
      return;
    }
    if (event.data.type === "toolbar-state" && viewerReady && event.data.token === viewerToolbarToken &&
        Number.isSafeInteger(event.data.seq) &&
        event.data.seq >= viewerToolbarSeq && typeof event.data.search === "string" &&
        typeof event.data.rank === "string" &&
        [...$("viewerRank").options].some(option => option.value === event.data.rank)) {
      clearTimeout(viewerToolbarTimer);
      $("viewerSearch").value = event.data.search;
      $("viewerRank").value = event.data.rank;
      setViewerToolbarReady(true);
      return;
    }
    if (event.data.type === "snapshot-ok" && event.data.id === String(viewerSyncId)) {
      clearTimeout(viewerSyncTimer);
      $("viewerStatus").textContent = "";
      return;
    }
    if (event.data.type === "snapshot-error" && event.data.id === String(viewerSyncId)) {
      clearTimeout(viewerSyncTimer);
      viewerReady = false;
      setViewerToolbarReady(false);
      clearTimeout(viewerDayTimer);
      $("viewerStatus").textContent = "Viewerで実績を反映できません。ページを再読み込みしてください。";
      report(new Error("Viewerが実績の同期を拒否しました。"));
      return;
    }
    if (event.data.type !== "apply" || typeof event.data.id !== "string" ||
        typeof event.data.text !== "string" || !event.data.text.trim()) return;
    const id = event.data.id;
    if (busy || resetComplete || !state) {
      postViewer({ type: "result", id, ok: false, message: "記録アプリが処理中です。もう一度送信してください。" });
      return;
    }
    let answered = false;
    void run(async () => {
      try {
        showTab("entry");
        showSection("entry", "battle");
        window.scrollTo(0, 0);
        if (event.data.phaseEvidence && event.data.phaseEvidence.requestId !== id) {
          throw new Error("Phase学習の送信IDが一致しません。");
        }
        const applied = await applyPastedText(event.data.text, new Date(), id, event.data.phaseEvidence);
        postViewer({ type: "result", id, ok: applied, message: applied
          ? `${$("pasteInfo").textContent} 対戦はまだ保存されていません。` : "反映をキャンセルしました。" });
        answered = true;
      } catch (error) {
        postViewer({ type: "result", id, ok: false, message: "反映できませんでした。記録アプリのエラーを確認してください。" });
        answered = true;
        throw error;
      }
    }).then(() => {
      if (!answered) postViewer({ type: "result", id, ok: false,
        message: "記録を保存できないため反映できません。記録アプリのエラーを確認してください。" });
    });
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && viewerReady && state) {
      void flush().then(() => sendViewerSnapshot(state), reportPersistenceFailure);
    }
  });
  showTab("entry");
  $("entryForm").addEventListener("invalid", event => {
    const panel = event.target.closest("[data-subpanel]");
    if (panel) {
      showTab("entry");
      showSection("entry", panel.dataset.subpanel);
    }
  }, true);
  window.addEventListener("beforeunload", event => {
    if (pending || failure || backgroundSaving) { event.preventDefault(); event.returnValue = ""; }
  });
  try {
    db = await S.open();
    const stored = await S.read(db);
    if (stored && stored.reset !== true) {
      state = M.validateBackup(stored);
      revision = stored.revision;
      const settings = C.compactGarages(C.cleanOpponentLists(state.settings));
      if (state !== stored || settings !== state.settings) {
        state.settings = settings;
        await persist();
      }
    } else {
      revision = stored?.revision ?? 0;
      state = { schema: 1, records: [], draft: M.newDraft(), settings: structuredClone(M.defaultSettings), paste: "" };
      await persist();
    }
    const savedDetails = await S.readDetails(db);
    if (savedDetails !== undefined && (!savedDetails || typeof savedDetails !== "object" ||
      Array.isArray(savedDetails) || Object.values(savedDetails).some(value => typeof value !== "boolean"))) {
      throw new Error("表示状態のデータが不正です。");
    }
    for (const [key, value] of Object.entries(savedDetails || {})) detailsOpen.set(key, value);
    backgrounds = RecordBackgrounds.create(db, {
      entry: $("entry"), summary: $("summary"), settings: $("settings"), header: document.querySelector("header")
    }, (key, value, url) => {
      const row = document.querySelector(`[data-background="${key}"]`);
      row.querySelector("[role=status]").textContent = value ? `設定済み：${value.name}` : "未設定";
      row.querySelector("button").disabled = !value;
      const thumbnail = row.querySelector("img");
      if (url) thumbnail.src = url;
      else thumbnail.removeAttribute("src");
      thumbnail.hidden = !url;
    }, report);
    await backgrounds.refresh().catch(report);
    for (const details of document.querySelectorAll("[data-details-key]")) {
      rememberDetails(details, details.dataset.detailsKey);
    }
    const hasDraft = M.hasMatchDraft(state.draft, state.paste, state.playerSearch) ||
      state.records.some(record => record.id === state.draft.id);
    const today = M.newDraft().values.date;
    if (state.draft.values.date !== today) {
      if (!hasDraft || confirm(`途中の下書きの日付は ${state.draft.values.date || "未入力"} です。下書きを残したまま今日（${today}）に変更しますか？\n「キャンセル」で元の日付を保持します。`)) {
        state.draft.values.date = today;
        await persist();
      }
    }
    const previousValues = state.draft.values;
    if (!hasDraft) {
      applyDefaultRound(state);
      state.draft.values = M.syncDefaultOpponentRank(state.draft.values,
        state.draft.values.myRank, state.draft.values.myStars);
    }
    if (state.draft.values !== previousValues) await persist();
    renderDraft();
    renderSettings();
    renderRecords();
    $("headerCard").disabled = false;
    $("entryFields").disabled = false;
    $("masterFields").disabled = false;
    $("backgroundFields").disabled = false;
    $("excelExportFields").disabled = false;
    $("maintenanceFields").disabled = false;
    for (const id of ["checkUsage", "showDiagnostics"]) $(id).disabled = false;
    for (const id of ["csv", "backup", "rescue", "restore", "importHistory", "importHistoryCsv", "persist"]) $(id).disabled = false;
    $("themeToggle").disabled = false;
    persistenceStatus();
  } catch (error) {
    report(error);
    $("status").textContent = "初期化失敗：保存できないため入力を開始できません";
    $("status").hidden = false;
    return;
  }
  $("themeToggle").onclick = () => {
    void run(async () => {
      const next = structuredClone(state);
      next.settings.theme = state.settings.theme === "dark" ? "light" : "dark";
      await persist(next);
      state = next;
      renderTheme();
    });
  };
  $("headerCard").addEventListener("change", () => {
    const card = $("field-card");
    card.value = $("headerCard").value;
    card.dispatchEvent(new Event("input", { bubbles: true }));
  });
  $("pasteClipboard").onclick = () => {
    if (busy) return;
    const startedAt = new Date();
    const entered = opponentEdited ? $("field-opponent").value : "";
    if (entered.trim()) {
      void run(() => applyPastedText(entered, startedAt));
      return;
    }
    if (!navigator.clipboard?.readText) {
      report(new Error("このブラウザではクリップボードを読み取れません。対戦相手欄へ直接ペーストしてください。"));
      return;
    }
    let reading;
    try {
      reading = navigator.clipboard.readText().then(text => ({ text }), error => ({ error }));
    }
    catch (error) {
      report(error);
      return;
    }
    void run(async () => {
      const read = await reading;
      if (read.error) throw new Error(`貼付できませんでした。ブラウザの許可を確認するか、対戦相手欄へ直接ペーストしてください。（${read.error.message}）`);
      if (!read.text.trim()) throw new Error("クリップボードと検索欄が空です。Viewerでコピーしてから貼付してください。");
      await applyPastedText(read.text, startedAt);
    });
  };
  async function applyPastedText(text, startedAt, viewerRequestId = null, phaseEvidence = null) {
    if (viewerRequestId && M.hasMatchDraft(state.draft, state.paste, state.playerSearch) &&
        !await confirmViewerDraft(viewerRequestId)) return false;
    const before = structuredClone(state);
    $("saveEntry").textContent = "この対戦を保存";
    state.paste = text;
    await persist();
    if (!text.includes("\t") && text.trim() && !/[\r\n]/.test(text.trim())) {
      const name = text.trim();
      const candidates = M.playerSuggestions(state.records, name, state.settings.shopAliases, state.draft.id);
      const next = structuredClone(state);
      next.paste = "";
      next.playerSearch = "";
      if (candidates.length) {
        next.draft.values.opponent = name;
        next.draft.values.normalizedName = M.normalizeName(name);
      }
      if (!candidates.length) {
        next.draft.values = M.applyUnknownPlayer(next.draft.values, name);
        next.draft.status = "pending";
      }
      if (!viewerRequestId && !confirmDraftReplacement(state.draft.values, next.draft.values)) {
        updateSaveWarning();
        return false;
      }
      next.draft = M.startOpponentTime(next.draft, next.draft.values, next.settings.shopAliases, startedAt);
      next.draft = M.attachPhaseEvidence(next.draft, phaseEvidence, next.settings.shopAliases);
      await persist(next);
      state = next;
      rememberDraftApplication(before);
      renderDraft();
      if (candidates.length) renderSuggestions("opponent");
      $("pasteInfo").textContent = candidates.length
        ? "名前を読み取りました。検索候補をクリックして反映してください。"
        : "名前を反映しました。過去候補がないため相手関連の欄は空欄にしました。";
      return true;
    }
    const applied = M.applyPasteWithHistory(state.draft.values, text,
      state.records, state.settings.shopAliases, state.draft.id);
    if (!viewerRequestId && !confirmDraftReplacement(state.draft.values, applied.values)) {
      updateSaveWarning();
      return false;
    }
    const next = structuredClone(state);
    next.draft.values = applied.values;
    next.draft = M.startOpponentTime(next.draft, applied.values, next.settings.shopAliases, startedAt);
    next.draft = M.attachPhaseEvidence(next.draft, phaseEvidence, next.settings.shopAliases);
    next.paste = "";
    next.playerSearch = "";
    await persist(next);
    state = next;
    rememberDraftApplication(before);
    renderDraft();
    if (!applied.matched) renderSuggestions("opponent");
    $("pasteInfo").textContent = viewerRequestId ? "" : applied.matched
      ? "4列と前回情報を反映・保存しました。"
      : "4列を反映・保存しました。一致する過去記録がありません。所属店舗を確認するか、相手候補を選んでください。";
    return true;
  }
  function confirmMissingEntry(values) {
    const missing = highlightedFields.filter(key => !values[key].trim());
    if (!missing.length) return Promise.resolve(true);
    const titles = missing.map(key => (fieldTitles[key] || M.fields.find(([name]) => name === key)[1]).replace("\n", ""));
    $("entryWarningMessage").textContent = `未入力：${titles.join("、")}`;
    const dialog = $("entryWarning");
    dialog.returnValue = "";
    return new Promise(resolve => {
      dialog.addEventListener("close", () => resolve(dialog.returnValue === "save"), { once: true });
      dialog.showModal();
    });
  }
  $("entryWarningEdit").onclick = () => $("entryWarning").close("edit");
  $("entryWarningSave").onclick = () => $("entryWarning").close("save");
  $("entryForm").onsubmit = event => {
    event.preventDefault();
    void run(async () => {
      if (!await confirmMissingEntry(state.draft.values)) return;
      const now = new Date().toISOString();
      const next = structuredClone(state);
      for (const key of checkboxes) next.draft.values[key] = $(`field-${key}`).checked ? "1" : "0";
      next.draft.values.win = $("field-win").getAttribute("aria-pressed") === "true" ? "1" : "0";
      if (next.records.some(r => r.id === next.draft.id)) {
        throw new Error("保存済み記録の訂正はできません。必要ならJSONバックアップを保存し、下書きを破棄して新規入力してください。");
      }
      M.validateRecord(next.draft);
      if (next.draft.values.opponent.trim()) {
        next.draft = M.captureOpponentTime(next.draft, next.draft.values, next.settings.shopAliases);
      } else {
        delete next.draft.opponentConfirmedAt;
      }
      delete next.draft.opponentConfirmedIdentity;
      delete next.draft.opponentTimeMode;
      if (next.draft.values.date) {
        const allocation = M.nextTemporaryNo(next.records, next.temporaryNoCounters, next.draft.values);
        next.draft.temporaryNo = allocation.temporaryNo;
        next.temporaryNoCounters = allocation.counters;
      } else {
        next.draft.temporaryNoPending = true;
      }
      const number = next.draft.temporaryNo;
      next.records = M.upsert(next.records, { ...next.draft, createdAt: now, updatedAt: now });
      next.draft = newSessionDraft(state.draft.values);
      next.paste = "";
      next.playerSearch = "";
      await persist(next);
      state = next;
      clearDraftUndo();
      renderDraft();
      renderRecords();
      $("saveEntry").textContent = number ? `保存完了（仮No. ${number}）` : "保存完了（日付入力後に仮No.を採番）";
    });
  };
  $("undoEntry").onclick = () => run(async () => {
    if (!draftUndo) return;
    const next = structuredClone(state);
    const result = M.undoDraftApplication(next.draft, draftUndo.before, draftUndo.after, draftUndo.editedFields);
    if (result.draft.values.opponent !== next.draft.values.opponent &&
        (next.playerSearch || "") === draftUndo.afterSearch) next.playerSearch = draftUndo.beforeSearch;
    next.draft = result.draft;
    await persist(next);
    state = next;
    clearDraftUndo();
    renderDraft();
    $("pasteInfo").textContent = result.restored
      ? "直前の反映を元に戻しました。反映後に編集した項目は保持しました。"
      : "戻せる項目はありません。反映後の入力は保持しました。";
  });
  $("newEntry").onclick = () => run(async () => {
    if (!confirm("現在の下書きを破棄しますか？ 保存済みの対戦は消えません。")) return;
    const next = structuredClone(state);
    next.draft = newSessionDraft(state.draft.values);
    next.paste = "";
    next.playerSearch = "";
    await persist(next);
    state = next;
    clearDraftUndo();
    renderDraft();
    $("saveEntry").textContent = "この対戦を保存";
  });
  $("savedRecords").ontoggle = renderSavedRecords;
  function cancelRecordEditor() {
    if (busy) return;
    const original = state.records.find(record => record.id === editingRecordId);
    const values = editorValues();
    if (original && Object.entries(values).some(([key, value]) => value !== original.values[key]) &&
        !confirm("修正途中の内容を破棄しますか？")) return;
    $("recordEditor").close();
    editingRecordId = null;
  }
  $("recordEditorCancel").onclick = cancelRecordEditor;
  $("recordEditor").addEventListener("cancel", event => {
    event.preventDefault();
    cancelRecordEditor();
  });
  $("recordEditorForm").onsubmit = event => {
    event.preventDefault();
    void run(async () => {
      $("recordEditorFields").disabled = true;
      $("recordEditorError").hidden = true;
      try {
        const next = structuredClone(state);
        const values = editorValues();
        const original = next.records.find(record => record.id === editingRecordId);
        if (!original) throw new Error("修正対象の記録が見つかりません。");
        for (const key of ["myStars", "opponentStars"]) {
          if (values[key] !== original.values[key]) values[key] = C.normalizeStars(values[key]);
          const rankKey = key === "myStars" ? "myRank" : "opponentRank";
          if (values[key] !== original.values[key] || values[rankKey] !== original.values[rankKey]) {
            const error = M.rankStarsError(values[rankKey], values[key]);
            if (error) throw new Error(error);
          }
        }
        next.records = M.editAppRecord(next.records, editingRecordId, values, new Date().toISOString());
        const edited = next.records.find(record => record.id === editingRecordId);
        if (original.temporaryNoPending && edited.values.date) {
          const allocation = M.nextTemporaryNo(next.records, next.temporaryNoCounters, edited.values);
          edited.temporaryNo = allocation.temporaryNo;
          delete edited.temporaryNoPending;
          next.temporaryNoCounters = allocation.counters;
        }
        await persist(next);
        state = next;
        $("recordEditor").close();
        editingRecordId = null;
        renderRecords();
        renderHistory();
        renderSummary();
      } finally {
        $("recordEditorFields").disabled = false;
      }
    }, $("recordEditorError"));
  };
  $("historyPrevious").onclick = event => changeHistoryPage(-1, event.currentTarget);
  $("historyNext").onclick = event => changeHistoryPage(1, event.currentTarget);
  historyOpponentControls.className = "history-opponent-combobox";
  historyOpponentSearch.type = "search";
  historyOpponentSearch.className = "opponent-column-filter";
  historyOpponentSearch.placeholder = "相手名を検索";
  historyOpponentSearch.setAttribute("aria-label", "相手名を部分一致で検索");
  historyOpponentSearch.setAttribute("role", "combobox");
  historyOpponentSearch.setAttribute("aria-autocomplete", "list");
  historyOpponentSearch.setAttribute("aria-controls", "historyOpponentOptions");
  historyOpponentSearch.setAttribute("aria-expanded", "false");
  historyOpponentToggle.type = "button";
  historyOpponentToggle.textContent = "▼";
  historyOpponentToggle.setAttribute("aria-label", "相手の候補を表示");
  historyOpponentToggle.setAttribute("aria-controls", "historyOpponentOptions");
  historyOpponentOptions.id = "historyOpponentOptions";
  historyOpponentOptions.className = "history-opponent-options";
  historyOpponentOptions.setAttribute("role", "listbox");
  historyOpponentOptions.setAttribute("aria-label", "対戦相手の候補");
  historyOpponentOptions.hidden = true;
  function showHistoryOpponentOptions(open) {
    if (open && historyOpponentOptions.hidden) renderHistoryOpponentOptions();
    historyOpponentOptions.hidden = !open;
    historyOpponentSearch.setAttribute("aria-expanded", String(open));
    historyOpponentToggle.setAttribute("aria-expanded", String(open));
  }
  function renderHistoryOpponentOptions() {
    const query = M.normalizeSearchText(historyOpponentSearch.value);
    const names = Array.from(historyOpponentFilter.options).slice(1)
      .map(option => option.value)
      .filter(name => M.normalizeSearchText(name).includes(query));
    historyOpponentOptions.replaceChildren();
    for (const name of ["", ...names]) {
      const option = document.createElement("button");
      option.type = "button";
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", String(historyOpponentFilter.value === name));
      option.textContent = name || "すべて";
      option.onclick = () => {
        historyOpponentFilter.value = name;
        historyOpponentSearch.value = name;
        showHistoryOpponentOptions(false);
        historyPage = 0;
        renderSavedRecords();
        historyOpponentSearch.focus({ preventScroll: true });
      };
      historyOpponentOptions.append(option);
    }
  }
  const searchOpponent = () => { historyPage = 0; renderSavedRecords(); };
  historyOpponentSearch.addEventListener("input", event => {
    historyOpponentFilter.value = "";
    if (!event.isComposing) { searchOpponent(); showHistoryOpponentOptions(true); }
  });
  historyOpponentSearch.addEventListener("compositionend", () => { searchOpponent(); showHistoryOpponentOptions(true); });
  historyOpponentSearch.addEventListener("keydown", event => {
    if (event.isComposing) return;
    if (event.key === "Escape") showHistoryOpponentOptions(false);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      showHistoryOpponentOptions(true);
      const options = historyOpponentOptions.querySelectorAll("button");
      if (options.length) options[event.key === "ArrowDown" ? 0 : options.length - 1].focus();
    }
  });
  historyOpponentToggle.onclick = () => {
    showHistoryOpponentOptions(historyOpponentOptions.hidden);
    if (!historyOpponentOptions.hidden) historyOpponentSearch.focus({ preventScroll: true });
  };
  historyOpponentOptions.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      event.preventDefault();
      showHistoryOpponentOptions(false);
      historyOpponentSearch.focus({ preventScroll: true });
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const options = Array.from(historyOpponentOptions.querySelectorAll("button"));
      const index = options.indexOf(document.activeElement);
      if (index < 0) return;
      event.preventDefault();
      options[(index + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length].focus();
    }
  });
  document.addEventListener("click", event => {
    if (!historyOpponentControls.contains(event.target)) showHistoryOpponentOptions(false);
  });
  historyOpponentControls.append(historyOpponentSearch, historyOpponentToggle, historyOpponentOptions);
  for (const [filter, title] of [
    [historyDateFilter, "対戦日で絞り込み"],
    [historyCardFilter, "対戦相手の自カードで絞り込み"]
  ]) {
    filter.className = filter === historyDateFilter ? "opponent-column-filter history-date-filter" : "opponent-column-filter";
    filter.setAttribute("aria-label", title);
    filter.setAttribute("aria-controls", "recordList");
    filter.onchange = () => { historyPage = 0; renderSavedRecords(); };
  }
  $("search").oninput = () => {
    historyPage = 0;
    const open = Boolean($("search").value.trim() || historyDateFilter.value || historyOpponentFilter.value ||
      historyOpponentSearch.value.trim() || historyCardFilter.value);
    if ($("savedRecords").open !== open) $("savedRecords").open = open;
    else renderSavedRecords();
  };
  $("cardTeam").onchange = () => {
    const card = C.selectedCard(state.settings, state.draft.values);
    const teamId = $("cardTeam").value || null;
    void run(async () => {
      if (!card) throw new Error("登録カードを選択してください。");
      const next = structuredClone(state);
      next.settings = C.updateCardTeam(state.settings, card.id, teamId);
      await persist(next);
      state = next;
    }).then(() => renderCatalogWarnings());
  };
  for (const [index, id] of cardSlotIds.entries()) {
    $(id).onclick = event => {
      event.currentTarget.focus({ preventScroll: true });
      openCardVehiclePicker(index);
    };
  }
  $("closeCardVehiclePicker").onclick = () => $("cardVehiclePicker").close();
  $("exportCardSlots").onclick = () => {
    const card = C.selectedCard(state.settings, state.draft.values);
    if (!card) return;
    const name = card.label.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").slice(0, 100);
    download(`dac-slots-${name}.csv`, M.toCardSlotsCsv(card), "text/csv;charset=utf-8");
    $("cardSlotStatus").textContent = "Excelの該当カード列の13～15行に、CSVの3セルを値として貼り付けてください。";
  };
  $("saveCardSlots").onclick = () => run(async () => {
    const card = C.selectedCard(state.settings, state.draft.values);
    if (!card || card !== slotCard) throw new Error("登録カードを選択し直してください。");
    const vehicleIds = slotVehicleIds;
    let settings;
    try { settings = C.updateCardSlots(state.settings, card.id, vehicleIds); }
    catch (error) {
      $("cardSlotStatus").textContent = error.message;
      throw error;
    }
    const values = state.draft.values;
    const car = C.choices(settings, "car", values).includes(values.car) ? values.car : "";
    const next = { ...state, settings, draft: { ...state.draft, values: { ...values, car } } };
    await persist(next);
    state = next;
    renderDropdown("car");
    renderCatalogWarnings();
    $("cardSlotStatus").textContent = values.car && !car
      ? "保存しました。現在の入力の自車種を選び直してください。"
      : "スロット変更を端末に保存しました。";
  });
  $("roundSeason").onchange = renderRoundChoices;
  $("roundSelector").onchange = renderRoundCourses;
  $("opponentTeamSearch").oninput = () => {
    if ($("opponentTeamSearch").value.trim()) $("opponentTeams").open = true;
    renderOpponentTeams();
  };
  function clearMasterPreview(message = "") {
    masterPreview = null;
    $("applyMasters").disabled = true;
    $("cancelMasters").disabled = true;
    $("masterDiffPanel").hidden = true;
    $("masterDiffPanel").open = false;
    $("masterDiffs").replaceChildren();
    $("masterInfo").textContent = message;
  }
  function runMaster(action) {
    return run(async () => {
      try { await action(); }
      catch (error) {
        $("masterInfo").textContent = error.message || String(error);
        throw error;
      }
    });
  }
  function showMasterDiffs(diffs) {
    const container = $("masterDiffs");
    container.replaceChildren();
    const titles = { label: "カード名", teamId: "チームID", teamLabel: "チーム名",
      rank: "現在ランク", stars: "★・PRIDE",
      activeSlots: "登録車両", garage: "車庫" };
    const display = value => Array.isArray(value)
      ? value.map(slot => `${slot.slot}: ${slot.label}（${slot.vehicleId}）`).join(" / ") || "なし"
      : value || "なし";
    const displayDiff = (key, value) => {
      if (key !== "stars") return display(value);
      const stars = document.createElement("span");
      stars.className = "star-groups";
      displayStars(stars, value || "なし");
      return stars;
    };
    for (const diff of diffs) {
      const section = document.createElement("section");
      const heading = document.createElement("h3");
      heading.textContent = `カード：${diff.app.label}`;
      const rows = Object.keys(titles).filter(key => JSON.stringify(diff.app[key]) !== JSON.stringify(diff.excel[key]))
        .map(key => [titles[key], displayDiff(key, diff.app[key]), displayDiff(key, diff.excel[key])]);
      section.append(heading, settingsTable(rows, ["項目", "現在", "読込後（Excel）"]));
      container.append(section);
    }
    if (!diffs.length) container.textContent = "既存カードの変更差分はありません。";
  }
  function historyReplacementText(result) {
    return `正式記録：追加${result.added}件・修正${result.updated}件・削除${result.removed}件。` +
      ` 仮登録から正式登録へ${result.finalized}件移行、未反映のアプリ記録${result.retained}件は保持します。`;
  }
  function selectedMasterTypes() {
    return [...$("masterChoices").querySelectorAll("input:checked")].map(input => input.value);
  }
  function masterFileCounts(data) {
    const fields = {
      STORE_Master: [["stores", "店舗"]], TEAM_Master: [["teams", "チーム"]],
      CARD_Master: [["cards", "カード"]], ROUND_Master: [["seasons", "シーズン"], ["rounds", "ラウンド"], ["courses", "コース"]],
      CAR_Master: [["vehicles", "車種"]], RANK_Master: [["rankLabels", "ランク"], ["starLabels", "星"], ["rankLevels", "比較値"]],
      AREA_Master: [["areas", "エリア"]], CORD_Master: [["behaviorCodes", "コード"]]
    };
    if (data.masterType === "OPPONENT_Master") return `${data.records.length.toLocaleString("ja-JP")}件`;
    return fields[data.masterType].map(([key, title]) =>
      `${title}${data.data[key].length.toLocaleString("ja-JP")}件`).join("・");
  }
  function renderMasterSelection() {
    const selected = selectedMasterTypes();
    const issues = [];
    for (const input of $("masterChoices").querySelectorAll("input")) {
      const files = masterFiles.filter(file => file.data.masterType === input.value);
      const count = files.length;
      const status = input.parentElement.querySelector("small");
      status.textContent = count > 1 ? (input.checked ? "重複あり" : "重複あり（対象外）")
        : count === 1 ? `${masterFileCounts(files[0].data)}${input.checked ? "" : "（対象外）"}` +
          (input.checked && input.value === "OPPONENT_Master" && masterPreview?.historyResult
            ? `（追加${masterPreview.historyResult.added}・修正${masterPreview.historyResult.updated}・削除${masterPreview.historyResult.removed}・正式化${masterPreview.historyResult.finalized}）` : "")
          : input.checked ? "ファイル不足" : "";
      status.title = files.map(file => file.name).join("\n");
      const controls = input.closest(".master-choice").querySelector(".master-file-controls");
      controls.replaceChildren(...files.map(file => {
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = count > 1 ? `${file.name}を外す` : "外す";
        remove.title = file.name;
        remove.setAttribute("aria-label", `${masterTitles[input.value]}：${file.name}を外す`);
        remove.onclick = () => {
          masterFiles.splice(masterFiles.indexOf(file), 1);
          clearMasterPreview();
          renderMasterSelection();
        };
        return remove;
      }));
      if (input.checked && count !== 1) issues.push(input.value);
    }
    if (!selected.length) issues.push("取り込む内容を選択してください。");
    if (!state?.settings.catalog && Object.keys(masterTitles).some(type =>
      type !== "OPPONENT_Master" && !selected.includes(type))) {
      issues.push("初回は対戦履歴以外の設定マスターをすべて選択してください。");
    }
    $("masterSelectionInfo").textContent = !selected.length ? "取り込む内容を選択してください。"
      : !state?.settings.catalog && Object.keys(masterTitles).some(type =>
        type !== "OPPONENT_Master" && !selected.includes(type))
        ? "初回は対戦履歴以外の設定マスターをすべて選択してください。"
        : issues.length ? "各項目のファイル不足・重複を確認してください。"
          : "内容を確認できます。";
    const hasExcludedFiles = masterFiles.some(file => !selected.includes(file.data.masterType));
    $("previewMasters").disabled = issues.length > 0 && !hasExcludedFiles;
  }
  for (const [type, title] of Object.entries(masterTitles)) {
    const row = document.createElement("div");
    row.className = "master-choice";
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.value = type;
    input.checked = dailyMasters.includes(type);
    input.onchange = () => { clearMasterPreview(); renderMasterSelection(); };
    const status = document.createElement("small");
    status.setAttribute("role", "status");
    label.append(input, document.createTextNode(title), status);
    const controls = document.createElement("div");
    controls.className = "master-file-controls";
    row.append(label, controls);
    $("masterChoices").append(row);
  }
  for (const button of document.querySelectorAll("[data-master-preset]")) {
    button.onclick = () => {
      for (const input of $("masterChoices").querySelectorAll("input")) {
        input.checked = button.dataset.masterPreset === "all" ||
          (button.dataset.masterPreset === "daily" && dailyMasters.includes(input.value));
      }
      if (button.dataset.masterPreset === "none") masterFiles = [];
      clearMasterPreview(button.dataset.masterPreset === "none"
        ? "追加済みファイルをすべて外しました。保存済みマスターは変更していません。" : "");
      renderMasterSelection();
    };
  }
  $("addMasterFiles").onclick = () => $("masterFiles").click();
  $("masterFiles").onchange = event => {
    const files = Array.from(event.target.files);
    if (!files.length) return;
    clearMasterPreview();
    void runMaster(async () => {
      const additions = await Promise.all(files.map(async file => {
        let data;
        try { data = JSON.parse(await file.text()); }
        catch (error) { throw new Error(`${file.name}を読み込めません：${error.message}`); }
        if (!Object.hasOwn(masterTitles, data?.masterType)) throw new Error(`${file.name}：未対応のマスター種類です。`);
        const selected = C.readSelectedMasters([data], [data.masterType]);
        if (data.masterType === "CARD_Master") data = { ...data, data: selected.masters.CARD_Master };
        if (data.masterType === "OPPONENT_Master") M.replaceHistory([], data);
        return { name: file.name, data };
      }));
      const nextFiles = [...masterFiles];
      for (const addition of additions) {
        const index = nextFiles.findIndex(file => file.data.masterType === addition.data.masterType);
        if (index >= 0) {
          if (!confirm(`${masterTitles[addition.data.masterType]}は追加済みです。\n${nextFiles[index].name}を${addition.name}に入れ替えますか？\n保存済みのマスターはまだ変更されません。`)) {
            $("masterInfo").textContent = "ファイル追加を中止しました。追加済みファイルとチェックは変更していません。";
            return;
          }
          nextFiles[index] = addition;
        } else nextFiles.push(addition);
      }
      masterFiles = nextFiles;
      renderMasterSelection();
    }).finally(() => { $("masterFiles").value = ""; });
  };
  $("previewMasters").onclick = () => {
    clearMasterPreview();
    void runMaster(async () => {
      const selected = selectedMasterTypes();
      masterFiles = masterFiles.filter(file => selected.includes(file.data.masterType));
      renderMasterSelection();
      const { masters, history } = C.readSelectedMasters(masterFiles.map(file => file.data), selected);
      if (!state.settings.catalog && Object.keys(masters).length !== 8) {
        throw new Error("初回は対戦履歴以外の設定マスターをすべて取り込んでください。");
      }
      const historyResult = history ? M.replaceHistory(state.records, history) : null;
      const missingBaselines = history ? M.missingExcelBaselines(history.records) : 0;
      const importedSettings = Object.keys(masters).length ? C.mergeMasters(state.settings, masters) : state.settings;
      M.validateSettings(importedSettings);
      const diffs = C.masterCardDiffs(state.settings, masters);
      masterPreview = { masters, settings: JSON.stringify(state.settings),
        records: JSON.stringify(state.records), importedSettings, historyResult };
      showMasterDiffs(diffs);
      $("masterInfo").textContent = missingBaselines
        ? `注意：04マスターの${missingBaselines.toLocaleString("ja-JP")}件にExcel基準の相手戦績がありません。該当する相手は勝率による着色ができない場合があります。`
        : "内容確認が完了しました。";
      $("masterDiffPanel").hidden = diffs.length === 0;
      $("applyMasters").disabled = false;
      $("cancelMasters").disabled = false;
      renderMasterSelection();
    });
  };
  renderMasterSelection();
  $("cancelMasters").onclick = () => {
    clearMasterPreview("取り込みを中止しました。");
    renderMasterSelection();
  };
  $("masterPreview").onsubmit = event => {
    event.preventDefault();
    void runMaster(async () => {
      if (!masterPreview) throw new Error("マスターを選択し直してください。");
      if (masterPreview.settings !== JSON.stringify(state.settings)) throw new Error("確認中に設定が変更されました。マスターを選択し直してください。");
      if (masterPreview.records !== JSON.stringify(state.records)) throw new Error("確認中に対戦記録が変更されました。マスターを選択し直してください。");
      const settings = masterPreview.importedSettings;
      M.validateSettings(settings);
      const next = structuredClone(state);
      next.settings = settings;
      if (masterPreview.historyResult) {
        next.records = masterPreview.historyResult.records;
        next.temporaryNoCounters = M.mergeTemporaryCounters(next.records,
          M.mergeTemporaryCounters(state.records, next.temporaryNoCounters));
      }
      if (!state.settings.catalog && !next.records.some(record => record.id === next.draft.id)) {
        next.draft.values = C.suggestContext(next.settings, next.draft.values);
      }
      await persist(next);
      state = next;
      renderDraft();
      renderRecords();
      renderSettings();
      clearMasterPreview("マスターを反映しました。");
      renderMasterSelection();
    });
  };
  $("saveCardRank").onclick = () => run(async () => {
    const card = C.selectedCard(state.settings, state.draft.values);
    if (!card) throw new Error("登録カードを選択してください。");
    if (!confirm(`${card.label}の現在状態を「${state.draft.values.myRank} ${C.formatStars(state.draft.values.myStars)}」に更新します。過去の記録は変更しません。実機の現在状態を確認しましたか？`)) return;
    const profiles = C.profiles(state.settings);
    const profile = profiles.find(item => item.id === card.id);
    profile.rank = state.draft.values.myRank;
    profile.stars = state.draft.values.myStars;
    const next = structuredClone(state);
    next.settings = C.updateProfiles(state.settings, profiles, new Date().toISOString());
    await persist(next);
    state = next;
    renderSettings();
    $("pasteInfo").textContent = `${card.label}の現在ランク・星を端末内設定に保存しました。`;
  });
  function exportExcelCsv(from, to, info, requireConfirmation) {
    info.textContent = "";
    if (from && to && from > to) throw new Error("出力期間の開始日は終了日以前にしてください。");
    const records = state.records.filter(record => isAppRecord(record) &&
      (!from || record.values.date >= from) && (!to || record.values.date <= to))
      .sort((a, b) => a.values.date.localeCompare(b.values.date));
    if (!records.length) throw new Error("指定期間にCSV出力できるアプリの保存済み対戦がありません。");
    const text = M.toExcelCsv(records);
    if (requireConfirmation && !confirm(`${records.length}件をExcel貼り付け用CSVに出力します。\n対象：${from || "最初"} ～ ${to || "最後"}\n出力済みの記録も含みます。ExcelでX列の仮No.を確認し、二重転記を避けてください。\n仮No.のない旧記録は、日付・カード・対戦内容で確認してください。`)) return;
    const now = new Date();
    const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(value => String(value).padStart(2, "0")).join("");
    const time = [now.getHours(), now.getMinutes()].map(value => String(value).padStart(2, "0")).join("");
    download(`dac-${date}-${time}.csv`, text, "text/csv;charset=utf-8");
    info.textContent = `${records.length}件のCSVダウンロードを開始しました。見出しを除くA～Y列をコピーしてください。Excelへの転記完了を示すものではありません。`;
  }
  $("excelCsv").onclick = () => run(async () => {
    if (!$("excelFrom").checkValidity() || !$("excelTo").checkValidity()) throw new Error("出力期間の日付を確認してください。");
    exportExcelCsv($("excelFrom").value, $("excelTo").value, $("excelCsvInfo"), true);
  });
  $("quickCsv").onclick = () => run(async () => exportExcelCsv("", "", $("quickCsvInfo"), false));
  $("csv").onclick = () => run(async () => download("dac-history-import-v1.csv", M.toImportCsv(state.records), "text/csv;charset=utf-8"));
  $("backup").onclick = () => run(async () => download("dac-backup.json", backupText(), "application/json"));
  $("rescue").onclick = () => download("dac-rescue.json", backupText(), "application/json");
  $("importHistory").onchange = event => {
    const file = event.target.files[0];
    if (!file) return;
    void run(async () => {
      const data = JSON.parse(await file.text());
      const next = structuredClone(state);
      const replacement = data.masterType === "OPPONENT_Master" ? M.replaceHistory(state.records, data) : null;
      if (replacement && !confirm(`${historyReplacementText(replacement)}\nこの対戦履歴マスターを反映しますか？`)) return;
      next.records = replacement ? replacement.records : M.mergeHistory(next.records, data);
      next.temporaryNoCounters = M.mergeTemporaryCounters(next.records,
        M.mergeTemporaryCounters(state.records, next.temporaryNoCounters));
      const added = next.records.length - state.records.length;
      await persist(next);
      state = next;
      renderDraft();
      renderRecords();
      renderSettings();
      $("importInfo").textContent = replacement
        ? `${historyReplacementText(replacement)} 入力途中・設定は保持しました。`
        : `${added}件追加しました。同じ対戦IDは重複追加しません。入力途中・設定は保持しました。`;
    }).finally(() => { $("importHistory").value = ""; });
  };
  $("importHistoryCsv").onchange = event => {
    const file = event.target.files[0];
    if (!file) return;
    void run(async () => {
      const result = M.mergeImportCsv(state.records, await file.text());
      const next = structuredClone(state);
      next.records = result.records;
      next.temporaryNoCounters = M.mergeTemporaryCounters(next.records, next.temporaryNoCounters);
      await persist(next);
      state = next;
      renderDraft();
      renderRecords();
      renderSettings();
      $("importCsvInfo").textContent = `${result.added}件追加、${result.updated}件の不足項目を補完、${result.skipped}件変更なし。入力中・設定は保持しました。`;
    }).finally(() => { $("importHistoryCsv").value = ""; });
  };
  $("restore").onchange = event => {
    const file = event.target.files[0];
    if (!file) return;
    void run(async () => {
      const data = M.validateBackup(JSON.parse(await file.text()));
      if (!confirm(`${data.records.length}件の記録・下書き・設定で置き換えます。現在のバックアップは取得済みですか？`)) return;
      const next = { schema: 1, records: data.records, draft: data.draft, settings: C.compactGarages(C.cleanOpponentLists(data.settings)), paste: typeof data.paste === "string" ? data.paste : "" };
      if (data.settingsDraft) next.settingsDraft = data.settingsDraft;
      if (typeof data.playerSearch === "string") next.playerSearch = data.playerSearch;
      next.temporaryNoCounters = M.mergeTemporaryCounters([...state.records, ...next.records],
        state.temporaryNoCounters, data.temporaryNoCounters);
      await persist(next);
      state = next;
      clearDraftUndo();
      renderDraft();
      renderSettings();
      renderRecords();
    }).finally(() => { $("restore").value = ""; });
  };
  $("persist").onclick = () => run(async () => {
    if (!navigator.storage?.persist) throw new Error("このブラウザは保持リクエストに対応していません。JSONバックアップを保管してください。");
    const granted = await navigator.storage.persist();
    $("storageInfo").hidden = false;
    $("storageInfo").textContent = granted
      ? "ストレージ保持が許可されました。ただしデータ削除・故障に備えバックアップが必要です。"
      : "保持は許可されませんでした。JSONバックアップを定期的に保管してください。";
  });
  $("checkUsage").onclick = () => { void updateUsage().catch(report); };
  $("showDiagnostics").onclick = async () => {
    try {
      const data = await updateUsage();
      if (resetComplete) return;
      $("diagnostics").value = JSON.stringify(data, null, 2);
      $("copyDiagnostics").disabled = false;
    } catch (error) { report(error); }
  };
  $("copyDiagnostics").onclick = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("コピー非対応です。表示中の診断情報を選択して手動でコピーしてください。");
      await navigator.clipboard.writeText($("diagnostics").value);
      if (!resetComplete) $("maintenanceInfo").textContent = "表示中の診断情報をコピーしました。対戦内容は含みません。";
    } catch (error) { report(error); }
  };
  $("refreshApp").onclick = () => run(async () => {
    await persist();
    location.reload();
  });
  $("cleanCaches").onclick = () => run(async () => {
    $("maintenanceInfo").textContent = "利用中・更新待ちの版を確認しています…";
    try {
      await offlineSetup;
      if (offlineSetupError) throw offlineSetupError;
      const count = await maintenance.cleanOldCaches(appScope);
      $("maintenanceInfo").textContent = `不要な旧版キャッシュを${count}世代整理しました。現在版・利用中・更新待ちの版と、記録・下書き・設定は保持しました。`;
    } catch (error) {
      $("maintenanceInfo").textContent = "キャッシュ整理は完了していません。一部だけ整理された可能性があります。記録・下書き・設定は変更していません。";
      throw error;
    }
  });
  $("clearOfficial").onclick = () => run(async () => {
    const counts = maintenanceCounts();
    if (!counts.official) throw new Error("消去できる正式な過去記録はありません。");
    if (!confirm(`正式な過去記録${counts.official}件を消去しますか？\nアプリ入力記録${counts.app}件・下書き・設定・仮No.の採番履歴は保持します。\n履歴検索の再利用には04のマスターの再読込が必要です。`)) return;
    const next = structuredClone(state);
    next.temporaryNoCounters = M.mergeTemporaryCounters(state.records, state.temporaryNoCounters);
    next.records = M.replaceHistory(state.records, { schema: 1, masterType: "OPPONENT_Master", records: [] }).records;
    await persist(next);
    state = next;
    clearMasterPreview();
    renderDraft();
    renderRecords();
    renderSettings();
    $("usageInfo").textContent = "データが変更されました。「使用状況を確認・更新」で再確認してください。";
    $("diagnostics").value = "";
    $("copyDiagnostics").disabled = true;
    $("maintenanceInfo").textContent = `正式な過去記録${counts.official}件を消去しました。アプリ入力記録・下書き・設定・採番履歴は保持しました。`;
  });
  $("resetApp").onclick = () => run(async () => {
    if (!$("resetBackupConfirmed").checked || !$("resetTabsConfirmed").checked) {
      throw new Error("JSONバックアップの保管と、ほかのアプリ用タブを閉じたことを確認し、両方にチェックしてください。");
    }
    const counts = maintenanceCounts();
    if (!confirm(`【取り消せません】\n正式記録${counts.official}件・アプリ入力記録${counts.app}件・下書き・全設定・背景画像・採番履歴を消去します。背景画像はJSONバックアップには含まれません。\nこのアプリ用キャッシュとオフライン登録も消去します。\n最新JSONバックアップを保管済みで、このアプリを完全初期化してよいですか？`)) return;
    $("resetBackupConfirmed").checked = false;
    $("resetTabsConfirmed").checked = false;
    $("maintenanceInfo").textContent = "初期化中です。完了するまで操作せずお待ちください。";
    try {
      await offlineSetup;
      if (offlineSetupError) throw offlineSetupError;
      await maintenance.clearOffline(appScope);
      revision = await S.clear(db, revision);
    } catch (error) {
      $("maintenanceInfo").textContent = "初期化は完了していません。上部のエラーを確認してください。";
      throw new Error(`初期化は完了していません。オフライン登録やキャッシュだけが整理された可能性があります。記録・下書き・設定の消去は完了していません。\n${error.message}`);
    }
    if (viewerReady) {
      try { postViewer({ type: "clear" }); }
      catch (error) { report(new Error(`初期化は完了しましたが、Viewerへ通知できませんでした。Viewerを閉じてください。（${error.message}）`)); }
    }
    finishReset();
  });
  if ("serviceWorker" in navigator && window.isSecureContext) {
    offlineSetup = navigator.serviceWorker.register("./sw.js").catch(error => {
      offlineSetupError = new Error(`オフライン機能の登録失敗：${error.message}`);
      report(offlineSetupError);
    });
  }
})();
