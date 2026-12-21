const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "record-poc", "backgrounds.js"), "utf8");

function setup(values = {}) {
  const reads = [], revoked = [];
  let nextUrl = 0;
  const context = vm.createContext({
    Blob,
    URL: {
      createObjectURL: () => `blob:test-${++nextUrl}`,
      revokeObjectURL: url => revoked.push(url)
    },
    document: { addEventListener() {}, removeEventListener() {} },
    RecordStorage: { readBackground: async (_db, key) => { reads.push(key); return values[key]; } }
  });
  vm.runInContext(source, context);
  return { api: context.RecordBackgrounds, reads, revoked };
}

test("Viewer reads only its own image and restores the default when removed", async () => {
  const values = { viewer: { name: "test.png", blob: new Blob(["image"]) } };
  const { api, reads, revoked } = setup(values);
  const properties = new Map();
  const target = { dataset: {}, style: {
    setProperty: (key, value) => properties.set(key, value),
    removeProperty: key => properties.delete(key)
  } };
  const controller = api.create({}, { viewer: target }, () => {}, assert.fail, ["viewer"]);
  await controller.refresh();
  assert.deepEqual(reads, ["viewer"]);
  assert.equal(target.dataset.customBackground, "true");
  assert.equal(properties.get("--custom-background"), 'url("blob:test-1")');
  delete values.viewer;
  await controller.refresh();
  assert.equal(target.dataset.customBackground, undefined);
  assert.equal(properties.has("--custom-background"), false);
  assert.deepEqual(revoked, ["blob:test-1"]);
  controller.dispose();
});

test("invalid saved image does not replace the previously displayed image", async () => {
  const values = { viewer: { name: "test.png", blob: new Blob(["image"]) } };
  const { api } = setup(values);
  const properties = new Map();
  const target = { dataset: {}, style: {
    setProperty: (key, value) => properties.set(key, value),
    removeProperty: key => properties.delete(key)
  } };
  const controller = api.create({}, { viewer: target }, () => {}, assert.fail, ["viewer"]);
  await controller.refresh();
  values.viewer = { name: "broken.png", blob: "not a blob" };
  await assert.rejects(controller.refresh(), /背景画像が不正/);
  assert.equal(properties.get("--custom-background"), 'url("blob:test-1")');
  controller.dispose();
});

test("thumbnail URLs are available without a local background target and are revoked on replacement or removal", async () => {
  const values = { viewer: { name: "first.png", blob: new Blob(["first"]) } };
  const { api, revoked } = setup(values);
  const changes = [];
  const controller = api.create({}, {}, (_key, value, url) => changes.push([value?.name, url]), assert.fail, ["viewer"]);
  await controller.refresh();
  values.viewer = { name: "second.png", blob: new Blob(["second"]) };
  await controller.refresh();
  delete values.viewer;
  await controller.refresh();
  assert.deepEqual(changes, [["first.png", "blob:test-1"], ["second.png", "blob:test-2"], [undefined, null]]);
  assert.deepEqual(revoked, ["blob:test-1", "blob:test-2"]);
  values.viewer = { name: "third.png", blob: new Blob(["third"]) };
  await controller.refresh();
  controller.dispose();
  assert.deepEqual(revoked, ["blob:test-1", "blob:test-2", "blob:test-3"]);
});

test("updating one image reads and replaces only that image", async () => {
  const values = Object.fromEntries(["viewer", "entry", "summary", "settings", "header"]
    .map(key => [key, { name: `${key}.png`, blob: new Blob([key]) }]));
  const { api, reads, revoked } = setup(values);
  const changes = [];
  const controller = api.create({}, {}, key => changes.push(key), assert.fail);
  await controller.refresh();
  reads.length = 0;
  changes.length = 0;
  values.entry = { name: "new.png", blob: new Blob(["new"]) };
  await controller.refresh("entry");
  assert.deepEqual(reads, ["entry"]);
  assert.deepEqual(changes, ["entry"]);
  assert.deepEqual(revoked, ["blob:test-2"]);
  await controller.refresh("unknown");
  assert.deepEqual(reads, ["entry"]);
  controller.dispose();
});

test("overlapping refreshes preserve other images and never overwrite a newer image", async () => {
  const requests = [];
  const context = vm.createContext({
    Blob,
    URL: { createObjectURL: blob => `blob:${blob.label}`, revokeObjectURL() {} },
    document: { addEventListener() {}, removeEventListener() {} },
    RecordStorage: { readBackground: (_db, key) => new Promise(resolve => requests.push({ key, resolve })) }
  });
  vm.runInContext(source, context);
  const changes = [];
  const controller = context.RecordBackgrounds.create({}, {}, (key, value) => changes.push([key, value?.name]), assert.fail, ["viewer", "entry"]);
  const all = controller.refresh();
  const update = controller.refresh("viewer");
  const image = name => ({ name, blob: new Blob([name]) });
  requests[2].resolve(image("new"));
  await update;
  requests[0].resolve(image("old"));
  requests[1].resolve(image("entry"));
  await all;
  assert.deepEqual(changes, [["viewer", "new"], ["entry", "entry"]]);
  controller.dispose();
});

test("notifications refresh only the changed image and accept legacy and reset notifications", async () => {
  const reads = [], messages = [];
  let channel;
  const context = vm.createContext({
    Blob,
    URL: { createObjectURL() {}, revokeObjectURL() {} },
    document: { addEventListener() {}, removeEventListener() {} },
    RecordStorage: { readBackground: async (_db, key) => { reads.push(key); } },
    BroadcastChannel: class {
      constructor() { channel = this; }
      postMessage(value) { messages.push(value); }
      close() {}
    }
  });
  vm.runInContext(source, context);
  const controller = context.RecordBackgrounds.create({}, {}, () => {}, assert.fail, ["viewer"]);
  controller.notify("entry");
  assert.equal(messages[0].key, "entry");
  channel.onmessage({ data: { key: "entry" } });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(reads, []);
  channel.onmessage({ data: { key: "viewer" } });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(reads, ["viewer"]);
  channel.onmessage({ data: "changed" });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(reads, ["viewer", "viewer"]);
  controller.dispose();
});
