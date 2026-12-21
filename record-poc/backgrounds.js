(function (root) {
  "use strict";
  const keys = ["viewer", "entry", "summary", "settings", "header"];

  function create(db, targets, onChange, onError, selectedKeys = keys) {
    const urls = new Map();
    const channel = "BroadcastChannel" in root ? new BroadcastChannel("dac-record-backgrounds-v1") : null;
    const generations = new Map();
    let disposed = false;
    async function refresh(changedKey) {
      if (disposed) return;
      const requested = changedKey === undefined ? selectedKeys : selectedKeys.filter(key => key === changedKey);
      const versions = requested.map(key => {
        const next = (generations.get(key) || 0) + 1;
        generations.set(key, next);
        return next;
      });
      const values = await Promise.all(requested.map(key => RecordStorage.readBackground(db, key)));
      const current = requested.map((key, index) => !disposed && generations.get(key) === versions[index]);
      if (values.some((value, index) => current[index] && value &&
        (!(value.blob instanceof Blob) || typeof value.name !== "string"))) {
        throw new Error("保存済みの背景画像が不正です。");
      }
      for (let i = 0; i < requested.length; i++) {
        if (!current[i]) continue;
        const key = requested[i], value = values[i], target = targets[key];
        const previous = urls.get(key);
        const url = value ? URL.createObjectURL(value.blob) : null;
        if (url) urls.set(key, url);
        else urls.delete(key);
        if (target) {
          if (url) {
            target.style.setProperty("--custom-background", `url("${url}")`);
            target.dataset.customBackground = "true";
          } else {
            target.style.removeProperty("--custom-background");
            delete target.dataset.customBackground;
          }
        }
        onChange(key, value, url);
        if (previous) URL.revokeObjectURL(previous);
      }
    }
    if (channel) channel.onmessage = event => {
      const key = keys.includes(event.data?.key) ? event.data.key : undefined;
      void refresh(key).catch(onError);
    };
    const onVisibility = () => {
      if (!document.hidden) void refresh().catch(onError);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return {
      refresh,
      notify(key) { if (channel) channel.postMessage(key ? { key } : "changed"); },
      dispose() {
        disposed = true;
        if (channel) channel.close();
        document.removeEventListener("visibilitychange", onVisibility);
        for (const [key, url] of urls) {
          if (targets[key]) {
            targets[key].style.removeProperty("--custom-background");
            delete targets[key].dataset.customBackground;
          }
          URL.revokeObjectURL(url);
        }
        urls.clear();
      }
    };
  }
  function validate(file) {
    if (!file.type.startsWith("image/")) return Promise.reject(new Error("画像ファイルを選択してください。"));
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const image = new Image();
      image.onload = () => { URL.revokeObjectURL(url); resolve(); };
      image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("この画像を表示できません。別の画像を選択してください。")); };
      image.src = url;
    });
  }
  root.RecordBackgrounds = { keys, create, validate };
})(globalThis);
