(function () {
  "use strict";

  const app = window.ViewerApp;
  const state = app.State;
  const frame = document.getElementById("waveFrame");
  const panel = document.getElementById("wavePanel");
  const status = document.getElementById("waveBridgeStatus");
  let visible = false, intersecting = false, resizeObserver = null;
  let appliedRecords = null, appliedCandidates = null, appliedOverrides = null, appliedGenerated = null, appliedRevision = null;
  let appliedContext = null, appliedMessage = null, appliedPhase = null;
  let blockedScores = null, targets = new Map(), targetContext = null, serial = 0;

  function identity(player) {
    const name = typeof player?.name === "string" ? player.name.normalize("NFKC").trim() : "";
    const shop = typeof player?.shopname === "string" ? player.shopname.normalize("NFKC").trim() : "";
    return name && shop ? JSON.stringify([name, shop]) : null;
  }

  function candidateLists() {
    const population = state.matchingScoredAll;
    const counts = new Map();
    for (const player of population) {
      const key = identity(player);
      if (key) counts.set(key, (counts.get(key) || 0) + 1);
    }
    const nextTargets = new Map();
    const describe = (player, value, index) => {
      const key = identity(player), token = String(++serial);
      nextTargets.set(token, player);
      return { token, identity: key, unique: !!key && counts.get(key) === 1,
        name: player.name, shop: player.shopname,
        area: app.getAreaDisplayName(player.__recordOnly ? player.__homeArea ?? "" : player.area),
        pink: app.isCopiedPlayer(player),
        starCnt: player.starCnt, pridePoint: player.pridePoint,
        onlineBattleRankId: player.onlineBattleRankId, rank: index + 1,
        value: Number.isFinite(value) ? value : null };
    };
    const score = window.ViewerMatching.getCandidateSelectionScore;
    const byScore = population.map(player => ({ player, value: score(player) }))
      .filter(item => Number.isFinite(item.value) && item.value > 0)
      .sort((a, b) => b.value - a.value).slice(0, 10)
      .map(({ player, value }, index) => describe(player, value, index));
    const predicted = state.matchingList.map((player, index) => describe(player, score(player), index));
    targets = nextTargets;
    targetContext = state.matchingContext;
    return { byScore, predicted };
  }

  function phaseDataset() {
    const generated = app.parseDateJST(state.generatedAt)?.getTime();
    if (!Number.isFinite(generated)) throw new Error("データ生成時刻が不正です。");
    const records = app.recordPopulation().map(player => {
      const update = app.parseDateJST(player?.updateDate)?.getTime();
      if (!Number.isFinite(update) || (!player.__recordOnly &&
          (update < generated - 120 * 60 * 1000 || update > generated))) return player;
      const timing = app.getCandidateTimingLog(player, Date.now());
      return { ...player, wavePhase: { anchorAtMs: timing.phaseAnchorAtMs, cycleSec: timing.cycleSec,
        anchorType: timing.phaseAnchorType, pink: app.isCopiedPlayer(player) } };
    });
    return { generatedAt: state.generatedAt, records,
      phaseInfo: { yellow: app.calcYellowCycle(), pink: app.calcPinkCycle() } };
  }

  function sync() {
    if (!visible || !intersecting || document.hidden) return;
    try {
      const graph = frame.contentWindow;
      if (typeof graph?.acceptViewerSnapshot !== "function") return;
      const ready = !!state.generatedAt && Array.isArray(state.all) && !!state.scoringConfig;
      if (!ready) {
        status.hidden = false;
        status.textContent = "Viewerのデータまたは設定の読み込みを待っています。";
        return;
      }
      let dataset = null;
      const phaseSignature = JSON.stringify([state.phaseAdjust, state.scoringConfig.phase, state.pinkTargets]);
      if (state.all !== appliedRecords || state.recordCandidates !== appliedCandidates ||
          state.recordOverrideKeys !== appliedOverrides || state.generatedAt !== appliedGenerated) {
        dataset = phaseDataset();
        blockedScores = state.matchingScoredAll;
        appliedContext = null;
      } else if (phaseSignature !== appliedPhase || graph.waveRevision !== appliedRevision) {
        dataset = phaseDataset();
        if (phaseSignature !== appliedPhase) {
          blockedScores = state.matchingScoredAll;
          appliedContext = null;
        }
      }
      const context = state.matchingContext;
      let message, scores = null;
      if (state.currentView !== app.STATE.MATCHING || context?.mode !== "preview") {
        message = "MONITORが動作していません。WAVINGで開始してください。";
      } else if (state.monitorTimer === null) {
        message = "MONITORが停止中のため、候補を表示しません。";
      } else if (state.matchingScoredAll === blockedScores || !Array.isArray(state.matchingScoredAll) ||
                 !Array.isArray(state.matchingList)) {
        message = "現在のデータ・設定での次のMONITOR評価を待っています。";
      } else if (!Number.isFinite(context.clickedAtMs) || !Number.isFinite(context.evaluationTimeMs) ||
                 Date.now() - context.clickedAtMs > 25000 || Date.now() < context.clickedAtMs - 5000) {
        message = "MONITORの評価が古いため、候補を表示しません。";
      } else {
        message = `連携中：Viewer評価 ${new Date(context.evaluationTimeMs).toLocaleTimeString("ja-JP")}（${context.offsetSec || 0}秒オフセット）`;
      }
      if (dataset || context !== appliedContext || message !== appliedMessage) {
        if (message.startsWith("連携中：")) {
          scores = { generatedAt: state.generatedAt, evaluatedAt: context.clickedAtMs,
            evaluationTimeMs: context.evaluationTimeMs, ...candidateLists() };
        } else {
          targets.clear();
          targetContext = null;
        }
        if (graph.acceptViewerSnapshot({ dataset, scores, message })) {
          if (dataset) {
            appliedRecords = state.all;
            appliedCandidates = state.recordCandidates;
            appliedOverrides = state.recordOverrideKeys;
            appliedGenerated = state.generatedAt;
            appliedRevision = graph.waveRevision;
            appliedPhase = phaseSignature;
          }
          appliedContext = context;
          appliedMessage = message;
        }
      }
      status.hidden = message.startsWith("連携中：");
      status.textContent = message;
    } catch (error) {
      targets.clear();
      targetContext = null;
      status.hidden = false;
      status.textContent = `MATCHING WAVE連携エラー：${error.message}`;
      console.error("MATCHING WAVE連携エラー", error);
      try {
        frame.contentWindow?.acceptViewerSnapshot?.({ dataset: null, scores: null, message: status.textContent });
      } catch (clearError) {
        console.error("MATCHING WAVEの古い候補を消去できません", clearError);
      }
    }
  }

  window.matchingWaveSelect = token => {
    const context = state.matchingContext;
    const player = targets.get(token);
    if (!visible || !intersecting || document.hidden || !player || targetContext !== context ||
        state.all !== appliedRecords || state.recordCandidates !== appliedCandidates ||
        state.recordOverrideKeys !== appliedOverrides || state.generatedAt !== appliedGenerated ||
        JSON.stringify([state.phaseAdjust, state.scoringConfig.phase, state.pinkTargets]) !== appliedPhase ||
        state.currentView !== app.STATE.MATCHING || context?.mode !== "preview" ||
        state.monitorTimer === null || state.matchingScoredAll === blockedScores ||
        Date.now() - context.clickedAtMs > 25000 || Date.now() < context.clickedAtMs - 5000) {
      throw new Error("候補が更新されたかMONITORが停止しています。最新の候補を選んでください。");
    }
    if (!app.sendWaveCandidate(player)) throw new Error("Recorderに接続されていません。Viewerのログを確認してください。");
  };

  function updateVisibility() {
    const graph = frame.contentWindow;
    if (typeof graph?.setWaveVisible === "function") {
      graph.setWaveVisible(visible && intersecting && !document.hidden);
      if (visible && intersecting && !document.hidden) sync();
    }
  }

  function selectWave(enabled) {
    visible = enabled;
    panel.hidden = !enabled;
    document.body.classList.toggle("wave-active", enabled);
    if (enabled && !frame.hasAttribute("src")) frame.src = "./matching-wave.html?source=viewer&v=MW001";
    updateVisibility();
  }
  window.setMatchingWaveDisplay = mode => selectWave(mode === "wave");
  window.setMatchingWaveTheme = theme => {
    if (theme !== "light" && theme !== "dark") throw new Error("MWのテーマが不正です。");
    document.documentElement.dataset.waveTheme = theme;
    frame.contentWindow?.setWaveTheme?.(theme);
  };
  window.matchingWaveStart = () => {
    if (!visible || !intersecting || document.hidden) throw new Error("MWが表示されていません。");
    if (!state.generatedAt || !Array.isArray(state.all) || !state.scoringConfig) {
      throw new Error("Viewerのデータまたは設定の読み込みを待っています。");
    }
    sync();
    if (state.currentView !== app.STATE.MATCHING || state.matchingContext?.mode !== "preview" ||
        state.monitorTimer === null) {
      state.previewOffsetSec = 0;
      app.showMatchingCandidates({ mode: "preview", offsetSec: 0, push: false });
    }
    sync();
  };

  frame.addEventListener("load", () => {
    if (resizeObserver) resizeObserver.disconnect();
    appliedRecords = null;
    appliedCandidates = null;
    appliedOverrides = null;
    appliedGenerated = null;
    appliedRevision = null;
    appliedContext = null;
    appliedMessage = null;
    appliedPhase = null;
    const body = frame.contentDocument.body;
    resizeObserver = new ResizeObserver(() => {
      frame.style.height = `${Math.ceil(body.getBoundingClientRect().height) + 2}px`;
    });
    resizeObserver.observe(body);
    window.setMatchingWaveTheme(window.recordTheme || "light");
    updateVisibility();
  });
  new IntersectionObserver(entries => {
    intersecting = entries[0].isIntersecting;
    updateVisibility();
  }).observe(frame);
  document.addEventListener("visibilitychange", updateVisibility);
  document.addEventListener("change", event => {
    if (panel.contains(event.target)) return;
    blockedScores = state.matchingScoredAll;
    appliedContext = null;
    targets.clear();
  }, true);
  setInterval(sync, 1000);
})();
