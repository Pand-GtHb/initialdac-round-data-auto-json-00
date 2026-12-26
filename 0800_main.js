(function (root, factory) {
  if (typeof define === "function" && define.amd) {
    define(["./0700_app.js", "./0600_ui.js"], factory);
  } else if (typeof module === "object" && module.exports) {
    module.exports = factory(
      require("./0700_app.js"),
      require("./0600_ui.js")
    );
  } else {
    root.ViewerMain = factory(
      root.ViewerApp,
      root.ViewerUI
    );
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (
  ViewerApp,
  ViewerUI
) {
  "use strict";

  const App = ViewerApp || (typeof globalThis !== "undefined" ? globalThis.ViewerApp : {});
  const UI = ViewerUI || (typeof globalThis !== "undefined" ? globalThis.ViewerUI : {});
  const AUTO_UPDATE_STORAGE_KEY = "initialdac_viewer_auto_update_v1";

  const {
    State = (typeof globalThis !== "undefined" ? globalThis.State : {}),
    STATE = (typeof globalThis !== "undefined" ? globalThis.STATE : {}),
    isCurrentView = (typeof globalThis !== "undefined" ? globalThis.isCurrentView : () => false),
    applyMatchingFilter = (typeof globalThis !== "undefined" ? globalThis.applyMatchingFilter : () => {}),
    applyFilterAndRefreshSummary = (typeof globalThis !== "undefined" ? globalThis.applyFilterAndRefreshSummary : () => {}),
    exportTodayViewerLogsAsJSON = (typeof globalThis !== "undefined" ? globalThis.exportTodayViewerLogsAsJSON : () => {}),
    reloadLatestDataPreferPrefetch = (typeof globalThis !== "undefined" ? globalThis.reloadLatestDataPreferPrefetch : async () => {}),
    stopProgress = (typeof globalThis !== "undefined" ? globalThis.stopProgress : () => {}),
    exportSummaryCSV = (typeof globalThis !== "undefined" ? globalThis.exportSummaryCSV : () => {}),
    exportAllCSV = (typeof globalThis !== "undefined" ? globalThis.exportAllCSV : () => {}),
    showMatchingCandidates = (typeof globalThis !== "undefined" ? globalThis.showMatchingCandidates : () => {}),
    ensureReloadViewerTime = (typeof globalThis !== "undefined" ? globalThis.ensureReloadViewerTime : () => {})
  } = App;

  const {
    renderSummary = (typeof globalThis !== "undefined" ? globalThis.renderSummary : () => {}),
    renderDetailTable = (typeof globalThis !== "undefined" ? globalThis.renderDetailTable : () => {}),
    renderAreaDetailTable = (typeof globalThis !== "undefined" ? globalThis.renderAreaDetailTable : () => {}),
    logWarn = (typeof globalThis !== "undefined" ? globalThis.logWarn : console.warn),
    logError = (typeof globalThis !== "undefined" ? globalThis.logError : console.error)
  } = UI;

/* =========================================================
 [15100] Entry Point:DOMContentLoaded【DOM】（旧 [4100]）
========================================================= */
async function bootstrap() {
    if (globalThis.__viewerInitialized) return;
    globalThis.__viewerInitialized = true;

    /* =====================================
     * 履歴初期化
     * ===================================== */

    history.replaceState(
      { page: STATE.SUMMARY, summaryMode: "rank" },
      "",
      ""
    );

    history.pushState(
      { page: STATE.SUMMARY, summaryMode: "rank" },
      "",
      ""
    );

    /* =====================================
     * 要素取得
     * ===================================== */

    const reloadBtn =
      document.getElementById(
        "reloadBtn"
      );

    const reloadControl =
      document.getElementById(
        "reloadControl"
      );

    const filterBtn =
      document.getElementById(
        "filterBtn"
      );

    const rangeSelect =
      document.getElementById(
        "rangeSelect"
      );

    const summaryCsvBtn =
      document.getElementById(
        "summaryCsvBtn"
      );

    const allCsvBtn =
      document.getElementById(
        "allCsvBtn"
      );

    const matchingBtn =
      document.getElementById(
        "matchingBtn"
      );

    const matchingBackBtn =
      document.getElementById(
        "matchingBackBtn"
      );

    const searchInput =
      document.getElementById(
        "searchInput"
      );
    const searchClear = document.getElementById("searchClear");

    if (searchInput && searchClear) {
      searchClear.addEventListener("click", () => {
        searchInput.value = "";
        searchInput.dispatchEvent(new Event("input", { bubbles: true }));
        searchInput.focus();
      });
    }

    if (searchInput && !document.getElementById("unmatchedMemoBtn")) {
      const button = document.createElement("button");
      button.id = "unmatchedMemoBtn";
      button.type = "button";
      button.textContent = "データ送信";
      button.setAttribute("aria-label", "データ送信");
      button.title = "検索文字を未確定の対戦相手メモとして保存";
      button.onclick = event => App.handlePlayerAction(event, searchInput.value, "", "", "memo");
      button.oncontextmenu = event => App.showPlayerActionMenu(event, searchInput.value, "", "", "memo");
      button.onpointerdown = event => App.startPlayerActionPress(event, searchInput.value, "", "", "memo");
      button.onpointerup = () => App.cancelPlayerActionPress();
      button.onpointercancel = () => App.cancelPlayerActionPress();
      button.onpointermove = event => App.movePlayerActionPress(event);
      (searchClear || searchInput).insertAdjacentElement("afterend", button);
    }

    const analysisLogBtn =
      document.getElementById(
        "analysisLogBtn"
      );

    /* =====================================
     * Analysis Log Export
     * ===================================== */

    if (analysisLogBtn) {

      if (
        typeof exportTodayViewerLogsAsJSON ===
        "function"
      ) {

        analysisLogBtn.onclick =
          exportTodayViewerLogsAsJSON;

      } else {

        analysisLogBtn.disabled =
          true;

      }

      }

    /* =====================================
     * Reload
     * ===================================== */

    const autoUpdateCheckbox = document.getElementById("autoUpdateCheckbox");
    if (autoUpdateCheckbox) {
      let enabled = true;
      try {
        const saved = globalThis.localStorage.getItem(AUTO_UPDATE_STORAGE_KEY);
        if (saved === "false") {
          enabled = false;
        } else if (saved !== null && saved !== "true") {
          logWarn("自動更新の保存設定が不正なため、ONで起動します");
        }
      } catch (error) {
        logError(`自動更新の設定を読み込めません。ONで起動します：${error.message}`);
      }
      App.setAutoUpdateEnabled(enabled);
      autoUpdateCheckbox.checked = enabled;
      autoUpdateCheckbox.addEventListener("change", () => {
        App.setAutoUpdateEnabled(autoUpdateCheckbox.checked);
        try {
          globalThis.localStorage.setItem(AUTO_UPDATE_STORAGE_KEY, String(autoUpdateCheckbox.checked));
        } catch (error) {
          logError(`自動更新の設定を保存できません。この画面でのみ有効です：${error.message}`);
        }
      });
    }

    if (reloadBtn) {

      reloadBtn.classList.remove(
        "update-alert"
      );

      reloadBtn.style.cssText =
        "";

      reloadBtn.onclick =
        async () => {

          await reloadLatestDataPreferPrefetch();

        };

    }

    /* =====================================
     * Filter
     * ===================================== */

    if (filterBtn) {

      filterBtn.onclick =
        applyFilterAndRefreshSummary;

    }

    if (rangeSelect) {

      rangeSelect.addEventListener(
        "change",
        applyFilterAndRefreshSummary
      );

    }

    /* =====================================
     * CSV Export
     * ===================================== */

    if (summaryCsvBtn) {

      summaryCsvBtn.onclick =
        exportSummaryCSV;

    }

    if (allCsvBtn) {

      allCsvBtn.onclick =
        exportAllCSV;

    }

    /* =====================================
     * Search
     * ===================================== */

    if (searchInput) {

      searchInput.addEventListener(
        "input",
        (e) => {

          State.searchText =
            e.target.value;

          if (
            isCurrentView(
              STATE.SUMMARY
            )
          ) {
            renderSummary();

          } else if (
            isCurrentView(
              STATE.DETAIL
            )
          ) {
            if (State.currentDetailType === "area") {
              const areaNo = Number(State.currentDetailKey);
              if (!Number.isNaN(areaNo)) {
                renderAreaDetailTable(areaNo);
              }
            } else {
              renderDetailTable();
            }

          } else if (
            isCurrentView(
              STATE.MATCHING
            )
          ) {

            applyMatchingFilter(
              State.searchText
            );

          }
          globalThis.notifyRecordToolbar?.();

        }
      );

    }

    /* =====================================
     * Matching Open
     * ===================================== */

    if (
      matchingBtn &&
      searchInput
    ) {
      const matchingOffsetSelect =
        document.createElement(
          "select"
        );

      matchingOffsetSelect.id =
        "matchingOffsetSelect";

      matchingOffsetSelect.className =
        "matching-offset-select";

      matchingOffsetSelect.setAttribute(
        "aria-label",
        "MATCHINGの予測時刻"
      );

      matchingOffsetSelect.innerHTML = `
        <option value="0">NOW</option>
        <option value="5">5秒後</option>
        <option value="10">10秒後</option>
        <option value="15">15秒後</option>
      `;

      matchingBtn.insertAdjacentElement(
        "afterend",
        matchingOffsetSelect
      );

      const primaryRow =
        matchingBtn.parentElement;

      if (
        primaryRow &&
        reloadControl?.parentElement === primaryRow
      ) {
        primaryRow.appendChild(reloadControl);
        primaryRow.appendChild(matchingBtn);
        primaryRow.appendChild(matchingOffsetSelect);

        primaryRow.classList.add(
          "matching-primary-row"
        );
      }

      matchingOffsetSelect.addEventListener(
        "change",
        e => {
          State.matchingOffsetSec =
            Number(e.target.value) || 0;
        }
      );

      matchingBtn.onclick =
        () => {

          State.searchText = "";

          searchInput.value = "";
          globalThis.notifyRecordToolbar?.();

          showMatchingCandidates({
            push: true,
            mode: "matching",
            offsetSec:
              State.matchingOffsetSec,
            saveEvent: true
          });

        };

    }

    /* =====================================
     * Matching Back
     * ===================================== */

    ensureReloadViewerTime();

    if (
      matchingBackBtn &&
      searchInput
    ) {

      matchingBackBtn.onclick =
        () => {

          State.searchText = "";

          searchInput.value = "";
          globalThis.notifyRecordToolbar?.();

          backToSummaryFromMatching(
            true
          );

        };

    }

    /* =====================================
     * My Rank
     * ===================================== */

    const myRankSelect =
      document.getElementById(
        "myRankSelect"
      );

    if (myRankSelect) {

      syncMyRankSelection(
        myRankSelect.value
      );

      myRankSelect.addEventListener(
        "change",
        (e) => {

          const selectedMyRank =
            syncMyRankSelection(
              e.target.value
            );
          globalThis.notifyRecordToolbar?.();

          log(
            `自分ランク変更：${selectedMyRank}` +
            `（候補生成はMATCHINGボタン押下時に反映されます）`
          );

          /*
           * 自ランク変更時点では候補の
           * 即時再生成は行わない。
           * 候補生成・ログ保存は
           * MATCHINGボタン押下時のみ実行する。
           * 表示は「候補0件」時と同じ見た目にするため、
           * 候補リストを空にして通常描画に任せる。
           */
          if (
            isCurrentView(
              STATE.MATCHING
            )
          ) {

            State.matchingList = [];
            State.matchingFilteredPopulationCount = 0;
            State.matchingCooldownExcludedCandidates = [];
            State.matchingCooldownHeld = [];

            renderMatchingHeader();
            renderMatchingTable();

          }

        }
      );

    }

    /* =====================================
     * Initialize
     * ===================================== */

    if (matchingBtn) matchingBtn.disabled = true;
    try {
      await App.init();
      if (matchingBtn) matchingBtn.disabled = false;
    } catch (error) {
      stopProgress();
      logError(`初期化を中断しました：${error.message}。設定・通信状態を確認して再読み込みしてください。`);
    }
  }


  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", bootstrap);
    } else {
      bootstrap();
    }
  }

  const ViewerMain = {
    init: typeof init === "function" ? init : App.init,
    bootstrap
  };

  if (typeof globalThis !== "undefined") {
    globalThis.ViewerMain = ViewerMain;
  }

  return ViewerMain;
});
