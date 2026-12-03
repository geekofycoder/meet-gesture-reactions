// The extension's side of the Meet tab. It runs in an isolated world: Meet's scripts can't see it, and
// Meet's security policy doesn't apply to it. The detection itself lives in content/core.js (shared with
// the bookmarklet); this file adds what only the extension has: a full network block, settings saved in
// Chrome, and the status the toolbar popup shows.
(() => {
  "use strict";
  const VENDOR = chrome.runtime.getURL("vendor/");
  const EXTENSION_ORIGIN = new URL(VENDOR).origin;

  // ---------- no network from this script ----------
  // MediaPipe 1.x posts usage statistics to odml.pa.googleapis.com every minute. This world only ever
  // needs the extension's own files, so refuse every other address. This affects the extension's
  // scripts only, never Meet's.
  const realFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (input, init) => {
    const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
    if (new URL(url, location.href).origin !== EXTENSION_ORIGIN) {
      return Promise.reject(new TypeError("Blocked by Gesture Reactions: no network access outside the extension."));
    }
    return realFetch(input, init);
  };

  const core = GestureReactionsCore.start({ vendorUrl: VENDOR });

  // ---------- settings (chrome.storage.sync, changed from the popup) ----------

  chrome.storage.sync.get(GESTURE_REACTIONS.defaults).then((stored) => core.update(stored));

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync") return;
    const next = {};
    for (const [key, { newValue }] of Object.entries(changes)) if (key in GESTURE_REACTIONS.defaults) next[key] = newValue;
    core.update(next);
  });

  // ---------- popup status ----------

  chrome.runtime.onMessage.addListener((message, _sender, reply) => {
    if (message?.type === "status") reply(core.status());
  });
})();
