const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Ensure browser globals are mocked for Node.js test environment
globalThis.window = {
  addEventListener: () => {},
  removeEventListener: () => {}
};
globalThis.document = {
  readyState: 'loading',
  getElementById: () => null,
  querySelectorAll: () => [],
  addEventListener: () => {}
};
globalThis.history = {
  replaceState: () => {},
  pushState: () => {}
};
globalThis.localStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
  clear: () => {}
};
globalThis.indexedDB = {
  open: () => ({
    onupgradeneeded: null,
    onsuccess: null,
    onerror: null
  })
};

const ViewerUtils = require('../0100_utils.js');
const ViewerDomain = require('../0200_domain.js');
const ViewerPersistence = require('../0300_persistence.js');
const ViewerData = require('../0400_data.js');
const ViewerMatching = require('../0500_matching.js');
const ViewerUI = require('../0600_ui.js');
const ViewerApp = require('../0700_app.js');
const ViewerMain = require('../0800_main.js');

test('Main exports init and bootstrap lifecycle methods', () => {
  assert.equal(typeof ViewerMain.init, 'function');
  assert.equal(typeof ViewerMain.bootstrap, 'function');
});

test('bootstrap can be executed and prevents double execution', async () => {
  let initCallCount = 0;
  const originalInit = ViewerApp.init;
  const originalGlobalInit = globalThis.init;
  ViewerApp.init = () => {
    initCallCount++;
  };
  globalThis.init = ViewerApp.init;

  // Reset flag for test
  globalThis.__viewerInitialized = false;

  await ViewerMain.bootstrap();
  assert.equal(globalThis.__viewerInitialized, true);

  // Calling bootstrap again should be a no-op
  await ViewerMain.bootstrap();
  assert.equal(initCallCount, 1, 'bootstrap should only initialize once');

  // Restore
  ViewerApp.init = originalInit;
  globalThis.init = originalGlobalInit;
});

test('bootstrap gates matching until ready and reports initialization failure', async () => {
  for (const fail of [false, true]) {
    let finish;
    const messages = [];
    let stopped = false;
    const button = {};
    const context = vm.createContext({
      console,
      document: {
        readyState: 'loading',
        addEventListener() {},
        getElementById: id => id === 'matchingBtn' ? button : null
      },
      history: { replaceState() {}, pushState() {} },
      ViewerApp: {
        STATE: { SUMMARY: 'summary' },
        ensureReloadViewerTime() {},
        stopProgress: () => { stopped = true; },
        init: () => new Promise((resolve, reject) => {
          finish = () => fail ? reject(new Error('invalid config')) : resolve();
        })
      },
      ViewerUI: { logError: message => messages.push(message) }
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '0800_main.js'), 'utf8'), context);
    const initialization = context.ViewerMain.bootstrap();
    assert.equal(button.disabled, true);
    finish();
    await initialization;
    assert.equal(button.disabled, fail);
    assert.equal(stopped, fail);
    assert.equal(messages.length, fail ? 1 : 0);
    if (fail) assert.match(messages[0], /invalid config/);
  }
});

test('CLEAR updates the search state and the renamed send button keeps the memo action', async () => {
  const state = {};
  let clearClick, sent, inserted, notifications = 0, focused = false;
  const input = {
    value: '桜吹雪夜空夢',
    addEventListener(type, handler) { if (type === 'input') this.oninput = handler; },
    dispatchEvent() { this.oninput({ target: this }); },
    focus() { focused = true; }
  };
  const clear = {
    addEventListener(type, handler) { if (type === 'click') clearClick = handler; },
    insertAdjacentElement(_where, element) { inserted = element; }
  };
  const context = vm.createContext({
    console, Event: class { constructor(type) { this.type = type; } },
    localStorage: { getItem: () => null, setItem() {} },
    document: {
      readyState: 'loading', addEventListener() {},
      getElementById: id => ({ searchInput: input, searchClear: clear }[id] || null),
      createElement: () => ({ setAttribute(name, value) { this[name] = value; } })
    },
    history: { replaceState() {}, pushState() {} },
    notifyRecordToolbar: () => { notifications++; },
    ViewerApp: {
      STATE: { SUMMARY: 'summary' }, State: state,
      isCurrentView: () => false,
      handlePlayerAction: (...args) => { sent = args; },
      ensureReloadViewerTime() {}, init: async () => {}
    },
    ViewerUI: {}
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '0800_main.js'), 'utf8'), context);
  await context.ViewerMain.bootstrap();
  assert.equal(inserted.textContent, 'データ送信');
  assert.equal(inserted['aria-label'], 'データ送信');
  inserted.onclick('event');
  assert.deepEqual(sent, ['event', '桜吹雪夜空夢', '', '', 'memo']);
  clearClick();
  assert.equal(input.value, '');
  assert.equal(state.searchText, '');
  assert.equal(notifications, 1);
  assert.equal(focused, true);
});

async function createAutoUpdateMain(storage, errors = [], warnings = []) {
  let change;
  const checkbox = {
    checked: true,
    addEventListener: (type, handler) => { if (type === 'change') change = handler; }
  };
  const state = {};
  const context = vm.createContext({
    console, localStorage: storage,
    document: {
      readyState: 'loading',
      addEventListener() {},
      getElementById: id => id === 'autoUpdateCheckbox' ? checkbox : null
    },
    history: { replaceState() {}, pushState() {} },
    ViewerApp: {
      STATE: { SUMMARY: 'summary' }, State: state,
      setAutoUpdateEnabled: enabled => { state.autoUpdateEnabled = enabled; },
      ensureReloadViewerTime() {}, init: async () => {}
    },
    ViewerUI: {
      logError: message => errors.push(message),
      logWarn: message => warnings.push(message)
    }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '0800_main.js'), 'utf8'), context);
  await context.ViewerMain.bootstrap();
  return { checkbox, state, change: checked => { checkbox.checked = checked; change(); } };
}

test('Auto-update defaults ON and retains OFF and ON settings across startup', async () => {
  const values = {};
  const storage = {
    getItem: key => values[key] ?? null,
    setItem: (key, value) => { values[key] = value; }
  };
  const first = await createAutoUpdateMain(storage);
  assert.equal(first.checkbox.checked, true);
  assert.equal(first.state.autoUpdateEnabled, true);
  first.change(false);
  assert.equal(first.state.autoUpdateEnabled, false);
  const second = await createAutoUpdateMain(storage);
  assert.equal(second.checkbox.checked, false);
  assert.equal(second.state.autoUpdateEnabled, false);
  second.change(true);
  const third = await createAutoUpdateMain(storage);
  assert.equal(third.checkbox.checked, true);
  assert.equal(third.state.autoUpdateEnabled, true);
});

test('Auto-update reports storage errors and keeps the selected session setting', async () => {
  const errors = [];
  const storage = {
    getItem: () => { throw new Error('read blocked'); },
    setItem: () => { throw new Error('write blocked'); }
  };
  const control = await createAutoUpdateMain(storage, errors);
  assert.equal(control.checkbox.checked, true);
  assert.match(errors[0], /読み込めません.*read blocked/);
  control.change(false);
  assert.equal(control.state.autoUpdateEnabled, false);
  assert.match(errors[1], /保存できません.*write blocked/);
});

test('Reload control remains in the matching row and checkbox changes do not reload', async () => {
  let reloads = 0;
  let onChange;
  const row = {
    children: [],
    classList: { add() {} },
    appendChild(element) {
      this.children = this.children.filter(child => child !== element);
      this.children.push(element);
      element.parentElement = this;
    }
  };
  const reloadControl = { id: 'reloadControl', parentElement: row };
  const reloadBtn = { id: 'reloadBtn', parentElement: reloadControl, classList: { remove() {} }, style: {} };
  const matchingBtn = {
    id: 'matchingBtn', parentElement: row,
    insertAdjacentElement: (_position, element) => row.appendChild(element)
  };
  row.children = [reloadControl, matchingBtn];
  const checkbox = { checked: true, addEventListener: (_type, handler) => { onChange = handler; } };
  const elements = {
    reloadControl, reloadBtn, matchingBtn, autoUpdateCheckbox: checkbox,
    searchInput: { addEventListener() {} }, unmatchedMemoBtn: {}
  };
  const state = {};
  const context = vm.createContext({
    console, localStorage: { getItem: () => null, setItem() {} },
    document: {
      readyState: 'loading', addEventListener() {},
      getElementById: id => elements[id] || null,
      createElement: () => ({ setAttribute() {}, addEventListener() {} })
    },
    history: { replaceState() {}, pushState() {} },
    ViewerApp: {
      STATE: { SUMMARY: 'summary' }, State: state,
      setAutoUpdateEnabled: enabled => { state.autoUpdateEnabled = enabled; },
      reloadLatestDataPreferPrefetch: async () => { reloads++; },
      ensureReloadViewerTime() {}, init: async () => {}
    },
    ViewerUI: {}
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '0800_main.js'), 'utf8'), context);
  await context.ViewerMain.bootstrap();
  assert.deepEqual(row.children.map(element => element.id), ['reloadControl', 'matchingBtn', 'matchingOffsetSelect']);
  checkbox.checked = false;
  onChange();
  assert.equal(state.autoUpdateEnabled, false);
  assert.equal(reloads, 0);
  await reloadBtn.onclick();
  assert.equal(reloads, 1);
});
