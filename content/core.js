// The part of Gesture Reactions shared by the extension and the bookmarklet.
//
// page/camera.js sends a small camera frame whenever this code asks for one. This code runs MediaPipe's
// gesture model on it, and when a gesture has been held long enough it:
//   - tells camera.js which animation to draw into your video, and
//   - clicks the matching emoji in Meet's reaction bar.
//
// The extension runs it in an isolated world (content/content.js); the bookmarklet runs it in Meet's own
// page (bookmarklet/main.js). Each one passes in where MediaPipe's files are and the saved settings.
var GestureReactionsCore = (() => {
  "use strict";
  const LOG = "[Gesture Reactions]";
  const FROM_PAGE = "gesture-reactions:page";
  const FROM_CONTENT = "gesture-reactions:content";
  // While no hand is in view, check about 5 times a second instead of 10, to leave Meet's page thread
  // alone. A gesture has to be held for half a second, so nothing is missed.
  const IDLE_DELAY_MS = 130;

  // vendorUrl: address of the vendor/ folder, ending in "/". settings: saved switch values.
  // importModule: how to load MediaPipe's JavaScript modules (the bookmarklet needs its own way; see main.js).
  // Returns { update(settings), status() }.
  function start({ vendorUrl, settings: initial = {}, importModule = (url) => import(url) }) {
    const BY_ID = new Map(GESTURE_REACTIONS.gestures.map((g) => [g.id, g]));
    const settings = { ...GESTURE_REACTIONS.defaults, ...initial };
    const state = { cameraOn: false, model: "idle", modelError: "", last: null, problem: null };
    const trigger = new GestureLogic.Trigger();
    let port = null;
    let recognizer = null;
    let delegate = "GPU";
    let loading = null;
    let factory = null;
    let lastTimestamp = 0;
    let handsInView = false;
    let toastedReady = false;

    // ---------- connection to page/camera.js ----------

    window.addEventListener("message", (event) => {
      const data = event.data;
      if (event.origin !== location.origin || !data || data.source !== FROM_PAGE) return;
      if (data.type === "ready") hello();
      else if (data.type === "port" && event.ports[0]) connect(event.ports[0]);
    });
    hello();

    function hello() {
      window.postMessage({ source: FROM_CONTENT, type: "hello" }, location.origin);
    }

    function connect(newPort) {
      port?.close();
      port = newPort;
      port.onmessage = ({ data }) => {
        if (data.type === "camera") onCamera(data.on);
        else if (data.type === "frame") onFrame(data.bitmap);
      };
      pushSettings();
    }

    function pushSettings() {
      port?.postMessage({ type: "settings", enabled: settings.enabled, animate: settings.animate });
    }

    function onCamera(on) {
      state.cameraOn = on;
      trigger.reset();
      if (on && settings.enabled) startDetection();
    }

    // ---------- model ----------

    async function startDetection() {
      const ok = await loadModel();
      if (ok) port?.postMessage({ type: "next" });
    }

    function loadModel() {
      if (recognizer) return Promise.resolve(true);
      if (!loading) {
        state.model = "loading";
        loading = createRecognizer()
          .then((r) => {
            recognizer = r;
            state.model = "ready";
            if (!toastedReady) {
              toastedReady = true;
              toast("Gesture reactions are on. Hold 👍 ✌️ 🤟 👌 for half a second.");
            }
            return true;
          })
          .catch((err) => {
            console.error(LOG, "The gesture model didn't load.", err);
            state.model = "error";
            state.modelError = String(err?.message || err);
            toast("Gesture reactions couldn't start: the gesture model didn't load. Reload the tab to try again.");
            return false;
          })
          .finally(() => { loading = null; });
      }
      return loading;
    }

    // MediaPipe normally loads its WebAssembly glue by adding a <script> tag, which Meet's security policy
    // blocks (and which, in the extension, would land in the wrong world). Import the glue here instead,
    // and give MediaPipe an empty loader path so it uses this copy.
    async function createRecognizer() {
      if (!factory) factory = (await importModule(vendorUrl + "mediapipe/vision_wasm_module_internal.js")).default;
      const { GestureRecognizer } = await importModule(vendorUrl + "mediapipe/vision_bundle.mjs");
      const fileset = { wasmLoaderPath: "", wasmBinaryPath: vendorUrl + "mediapipe/vision_wasm_module_internal.wasm" };
      const options = (d) => ({
        baseOptions: { modelAssetPath: vendorUrl + "models/gesture_recognizer.task", delegate: d },
        runningMode: "VIDEO",
        numHands: 2,
        minHandDetectionConfidence: 0.5, // MediaPipe's defaults; the hold and score checks filter false hands
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
      for (const d of delegate === "GPU" ? ["GPU", "CPU"] : ["CPU"]) {
        globalThis.ModuleFactory = factory; // MediaPipe clears it after each use
        try {
          const r = await GestureRecognizer.createFromOptions(fileset, options(d));
          delegate = d;
          console.info(LOG, `Gesture model ready (${d}).`);
          return r;
        } catch (err) {
          if (d === "CPU") throw err;
          console.warn(LOG, "GPU gesture model failed; trying CPU.", err);
        }
      }
      throw new Error("No delegate worked.");
    }

    // ---------- detection ----------

    function onFrame(bitmap) {
      handsInView = false;
      try {
        if (!recognizer || !settings.enabled) return;
        const now = performance.now();
        lastTimestamp = Math.max(lastTimestamp + 1, now); // MediaPipe needs strictly increasing timestamps
        let result;
        try {
          result = recognizer.recognizeForVideo(bitmap, lastTimestamp);
        } catch (err) {
          console.warn(LOG, "Gesture detection failed on a frame.", err);
          if (delegate === "GPU") { // e.g. the GPU context was lost: fall back to CPU for the rest of the call
            delegate = "CPU";
            recognizer.close();
            recognizer = null;
            startDetection();
          }
          return;
        }
        handsInView = result.landmarks.length > 0;
        const fired = trigger.pose(GestureLogic.classify(result, bitmap.width / bitmap.height), now);
        if (fired) onGesture(fired);
      } finally {
        bitmap.close();
        setTimeout(requestFrame, handsInView ? 0 : IDLE_DELAY_MS);
      }
    }

    function requestFrame() {
      if (recognizer && settings.enabled) port?.postMessage({ type: "next" });
    }

    async function onGesture({ id, x, y }) {
      const gesture = BY_ID.get(id);
      if (!gesture) return;
      state.last = { id, at: Date.now() };
      console.info(LOG, `${gesture.emoji} ${gesture.name}`);
      if (settings.animate) port?.postMessage({ type: "effect", gesture: id, x, y });
      if (!settings.sendReactions || !gesture.meet || !MeetReactions.inCall()) return;
      const result = await MeetReactions.send(gesture.meet);
      if (result.ok) return;
      const text = result.reason === "no-toggle"
        ? `Saw ${gesture.emoji}, but couldn't find Meet's reaction button. Check that reactions are on for this call.`
        : `Saw ${gesture.emoji}, but couldn't find ${gesture.meet} in Meet's reaction bar.`;
      state.problem = { text, at: Date.now() };
      console.warn(LOG, text);
      toast(text, true);
    }

    // ---------- on-page notice ----------
    // A small message at the top of the Meet window, in a shadow root so Meet's styles don't touch it.

    let toastBox = null;
    let toastTimer = 0;
    let lastProblemToast = 0;

    function toast(text, isProblem = false) {
      if (!document.body) return;
      if (isProblem) {
        if (Date.now() - lastProblemToast < 20000) return; // don't nag on every gesture
        lastProblemToast = Date.now();
      }
      if (!toastBox) {
        const host = document.createElement("div");
        host.id = "gesture-reactions-notice";
        const root = host.attachShadow({ mode: "open" });
        const style = document.createElement("style");
        style.textContent = `
          .box { position: fixed; top: 16px; left: 50%; z-index: 2147483647; max-width: min(520px, calc(100vw - 32px));
            padding: 10px 16px; border-radius: 8px; background: #202124; color: #e8eaed;
            font: 14px/1.45 "Google Sans", Roboto, system-ui, sans-serif; box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
            pointer-events: none; opacity: 0; transform: translate(-50%, -8px);
            transition: opacity 200ms ease-out, transform 300ms cubic-bezier(0.16, 1, 0.3, 1); }
          .box.show { opacity: 1; transform: translate(-50%, 0); }
          @media (prefers-reduced-motion: reduce) { .box { transition: opacity 200ms ease-out; transform: translate(-50%, 0); } }`;
        toastBox = document.createElement("div");
        toastBox.className = "box";
        toastBox.setAttribute("role", "status");
        root.append(style, toastBox);
        document.body.append(host);
      }
      toastBox.textContent = text;
      requestAnimationFrame(() => toastBox.classList.add("show"));
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toastBox.classList.remove("show"), 5000);
    }

    // ---------- for the host ----------

    return {
      update(next) {
        Object.assign(settings, next);
        pushSettings();
        trigger.reset();
        if (settings.enabled && state.cameraOn) startDetection();
      },
      status() {
        return { ...state, enabled: settings.enabled, inCall: MeetReactions.inCall() };
      },
    };
  }

  return { start };
})();
