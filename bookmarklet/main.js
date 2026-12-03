// Bookmarklet version. The bookmark adds bookmarklet/gesture-reactions.js to the Meet page; that file is this
// one bundled with the extension's shared code (see scripts/build-bookmarklet.sh). It runs in Meet's own page.
//
// It starts the same camera wrapper (page/camera.js) and detection (content/core.js) as the extension, and
// shows a small panel in Meet in place of the extension's toolbar popup. Settings are saved in this
// browser's storage for meet.google.com.
var GestureReactionsBookmarklet = (() => {
  "use strict";
  const SETTINGS_KEY = "gesture-reactions:settings";
  const OPEN_KEY = "gesture-reactions:panel-open";
  const POSITION_KEY = "gesture-reactions:panel-position";
  let base = "";
  let panel = null;

  // Called first, before any other bundled code runs. Returns false if this tab already has Gesture Reactions.
  function claim() {
    if (window.__gestureReactions) {
      window.__gestureReactions.show();
      return false;
    }
    if (window.__gestureReactionsCamera) {
      alert("The Gesture Reactions extension is already running in this tab, so the bookmark isn't needed. To use the bookmark instead, turn the extension off in chrome://extensions and reload Meet.");
      return false;
    }
    // The bookmark runs this file from a blob: address (see index.html), so it passes the site's address along.
    base = document.currentScript?.dataset.base || new URL("../", document.currentScript?.src || location.href).href;
    Object.defineProperty(window, "__gestureReactions", { value: Object.freeze({ show: () => panel?.setOpen(true) }) });
    return true;
  }

  function start() {
    blockMediaPipeStats();
    const settings = { ...GESTURE_REACTIONS.defaults, ...read(SETTINGS_KEY, {}) };
    const core = GestureReactionsCore.start({ vendorUrl: base + "vendor/", settings, importModule: importViaBlob });
    panel = createPanel(core, settings);
  }

  // Meet only runs scripts from Google's own servers or from blob: and data: addresses, but it doesn't limit
  // downloads. So MediaPipe's modules are downloaded as text and run from a blob: address. (The .wasm file and
  // the model are plain downloads, which Meet allows as they are.)
  async function importViaBlob(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Couldn't download ${url} (HTTP ${response.status})`);
    const blobUrl = URL.createObjectURL(new Blob([await response.text()], { type: "text/javascript" }));
    try {
      return await import(blobUrl);
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  }

  // MediaPipe 1.x posts usage statistics (timings, not images) to odml.pa.googleapis.com every minute. This
  // code shares Meet's page, so only that one address is refused; every other request passes through untouched.
  function blockMediaPipeStats() {
    const realFetch = window.fetch;
    window.fetch = function fetch(input, init) {
      try {
        const url = typeof input === "string" ? input : input?.url ?? String(input);
        if (new URL(url, location.href).hostname === "odml.pa.googleapis.com") {
          return Promise.reject(new TypeError("Blocked by Gesture Reactions"));
        }
      } catch {
        // not a URL we can read: let the real fetch decide
      }
      return realFetch.apply(this, arguments);
    };
  }

  function read(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch {
      return fallback;
    }
  }

  function write(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // storage blocked: the setting lasts until the page reloads
    }
  }

  // ---------- panel ----------

  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === "class") node.className = v;
      else if (k === "text") node.textContent = v;
      else if (k.startsWith("aria-") || k === "role" || k === "type" || k === "href" || k === "target" || k === "rel" || k === "title") node.setAttribute(k, v);
      else node[k] = v;
    }
    node.append(...children);
    return node;
  }

  function logo() {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    for (const d of ["M10.5 5 12 11l6 1.5-6 1.5-1.5 6L9 14l-6-1.5L9 11z", "M18 2.5l.75 2.25L21 5.5l-2.25.75L18 8.5l-.75-2.25L15 5.5l2.25-.75z"]) {
      const path = document.createElementNS(ns, "path");
      path.setAttribute("d", d);
      svg.append(path);
    }
    return svg;
  }

  function createPanel(core, settings) {
    const host = el("div", { id: "gesture-reactions-panel" });
    const root = host.attachShadow({ mode: "open" });
    const style = el("style", { text: PANEL_CSS });

    const statusText = el("span", { class: "status-text", text: "Starting…" });
    const status = el("span", { class: "status", "aria-live": "polite" }, [el("span", { class: "dot", "aria-hidden": "true" }), statusText]);
    const head = el("button", { class: "head", type: "button", "aria-expanded": "true", title: "Drag to move. Click to show or hide." }, [
      el("span", { class: "logo" }, [logo()]),
      el("span", { class: "titles" }, [el("span", { class: "title", text: "Gesture Reactions" }), status]),
      el("span", { class: "chevron", "aria-hidden": "true" }),
    ]);

    const hint = el("p", { class: "hint", hidden: true });
    const switches = {};
    const rows = [
      ["enabled", "On", ""],
      ["sendReactions", "Send Meet reaction", "Clicks the matching emoji in Meet"],
      ["animate", "Animate my video", "Everyone in the call sees it"],
      ["controls", "Meet controls", "Fist mutes or unmutes, raised hand raises it"],
    ].map(([key, label, sub]) => {
      const input = el("input", { type: "checkbox", class: "switch", role: "switch", checked: !!settings[key] });
      switches[key] = input;
      input.addEventListener("change", () => {
        settings[key] = input.checked;
        write(SETTINGS_KEY, { enabled: settings.enabled, sendReactions: settings.sendReactions, animate: settings.animate, controls: settings.controls });
        core.update({ [key]: input.checked });
        sync();
        refresh();
      });
      const text = el("span", { class: "row-text" }, [el("strong", { text: label }), ...(sub ? [el("small", { text: sub })] : [])]);
      return el("label", { class: "row" }, [text, input]);
    });

    const legendItem = (g) =>
      el("li", { title: g.name }, [
        el("span", { class: "g", text: g.emoji }),
        el("span", { class: "arrow", text: "→", "aria-hidden": "true" }),
        el("span", { class: g.kind === "control" ? "m text" : g.meet ? "m" : "m none", text: g.kind === "control" ? g.label : g.meet || "✨" }),
        el("span", { class: "sr", text: `${g.name}: ${g.kind === "control" ? g.label : g.meet ? "sends " + g.meet : "animation only"}` }),
      ]);
    const legend = el("ul", { class: "legend", "aria-label": "Reactions" }, GESTURE_REACTIONS.gestures.filter((g) => g.kind === "reaction").map(legendItem));
    const controlsLegend = el("ul", { class: "legend wide", "aria-label": "Meet controls" }, GESTURE_REACTIONS.gestures.filter((g) => g.kind === "control").map(legendItem));

    const help = el("a", { class: "help", href: base, target: "_blank", rel: "noopener", text: "Help" });
    const body = el("div", { class: "body" }, [
      hint,
      el("div", { class: "rows" }, rows),
      el("p", { class: "label", text: "Reactions · hold ½ second" }),
      legend,
      el("p", { class: "label", text: "Meet controls · hold 1 second" }),
      controlsLegend,
      el("p", { class: "foot" }, [el("span", { text: "Drag the title bar to move this panel." }), help]),
    ]);
    const card = el("section", { class: "panel", "aria-label": "Gesture Reactions" }, [head, body]);
    root.append(style, card);
    (document.body || document.documentElement).append(host);

    function setOpen(open) {
      card.classList.toggle("closed", !open);
      head.setAttribute("aria-expanded", String(open));
      write(OPEN_KEY, open);
      keepInView();
    }

    // ---- moving the panel: drag the title bar (or use the arrow keys on it). The spot is remembered. ----
    const MARGIN = 8;
    function place(x, y, save = false) {
      const maxX = Math.max(MARGIN, window.innerWidth - card.offsetWidth - MARGIN);
      const maxY = Math.max(MARGIN, window.innerHeight - card.offsetHeight - MARGIN);
      const left = Math.round(Math.min(Math.max(x, MARGIN), maxX));
      const top = Math.round(Math.min(Math.max(y, MARGIN), maxY));
      card.style.left = left + "px";
      card.style.top = top + "px";
      if (save) write(POSITION_KEY, { x: left, y: top });
    }
    // offsetLeft/offsetTop are the panel's layout position, unaffected by its entrance animation.
    function keepInView() {
      place(card.offsetLeft, card.offsetTop);
    }

    let drag = null;
    let dragged = false; // a press that moved the panel isn't also a click
    head.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      drag = { id: e.pointerId, dx: e.clientX - card.offsetLeft, dy: e.clientY - card.offsetTop, x0: e.clientX, y0: e.clientY };
      dragged = false;
    });
    head.addEventListener("pointermove", (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      if (!dragged) {
        if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 4) return; // still a click
        dragged = true;
        head.setPointerCapture(e.pointerId);
        card.classList.add("dragging");
      }
      place(e.clientX - drag.dx, e.clientY - drag.dy);
    });
    const endDrag = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      drag = null;
      card.classList.remove("dragging");
      if (dragged) place(card.offsetLeft, card.offsetTop, true);
    };
    head.addEventListener("pointerup", endDrag);
    head.addEventListener("pointercancel", endDrag);
    head.addEventListener("click", (e) => {
      if (dragged) { dragged = false; e.preventDefault(); return; }
      setOpen(card.classList.contains("closed"));
    });
    head.addEventListener("keydown", (e) => {
      const step = e.shiftKey ? 60 : 16;
      const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (!move) return;
      e.preventDefault();
      place(card.offsetLeft + move[0], card.offsetTop + move[1], true);
    });
    window.addEventListener("resize", keepInView);
    // The panel grows when a hint appears or it's expanded; pull it back into view if that pushes it off-screen.
    new ResizeObserver(() => keepInView()).observe(card);

    setOpen(read(OPEN_KEY, true));
    const saved = read(POSITION_KEY, null);
    if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) place(saved.x, saved.y);

    function sync() {
      switches.sendReactions.disabled = !settings.enabled;
      switches.animate.disabled = !settings.enabled;
      switches.controls.disabled = !settings.enabled;
    }

    function setStatus(state, text, hintText = "", kind = "info") {
      card.dataset.state = state;
      statusText.textContent = text;
      hint.hidden = !hintText;
      hint.textContent = hintText;
      hint.dataset.kind = kind;
    }

    function refresh() {
      const st = core.status();
      if (!settings.enabled) return setStatus("idle", "Off");
      if (st.model === "error") return setStatus("error", "Model didn't load", `${st.modelError} Reload the page to try again.`, "error");
      if (!st.cameraOn) return setStatus("warn", "Waiting for your camera", "Turn your camera on in Meet. If it's already on, turn it off and on once.", "warn");
      if (st.model !== "ready") return setStatus("busy", "Loading gesture model…", "The first time takes a few seconds (about 27 MB).");
      const last = st.last && GESTURE_REACTIONS.gestures.find((g) => g.id === st.last.id);
      const ago = last ? Math.max(1, Math.round((Date.now() - st.last.at) / 1000)) : 0;
      const text = last ? `Watching · last ${last.emoji} ${ago < 60 ? ago + " s" : Math.round(ago / 60) + " min"} ago` : "Watching for gestures";
      const problem = st.problem && Date.now() - st.problem.at < 60000 ? st.problem.text : "";
      setStatus("live", text, problem || (st.inCall ? "" : "Reactions are sent once you join the call."), problem ? "error" : "info");
    }

    sync();
    refresh();
    setInterval(refresh, 1000);
    return { setOpen };
  }

  const PANEL_CSS = `
    :host { all: initial; }
    .panel {
      --surface: #1f1e25; --surface-2: #2a2932; --ink: #ecebf2; --muted: #aba7b9; --line: #3a3843;
      --accent: #a594ff; --accent-ink: #17132e; --ok: #6fd3a0; --warn: #f2c467; --danger: #ff9b8f; --track: #4a4656;
      position: fixed; top: 16px; left: 16px; z-index: 2147483646; width: 272px;
      color: var(--ink); background: var(--surface); border: 1px solid var(--line); border-radius: 12px;
      box-shadow: 0 8px 28px rgba(0, 0, 0, 0.45), 0 1px 3px rgba(0, 0, 0, 0.4);
      font: 13px/1.45 "Google Sans", Roboto, system-ui, sans-serif; text-align: left;
      animation: enter 260ms cubic-bezier(0.16, 1, 0.3, 1);
    }
    .panel.closed { width: auto; max-width: 272px; }
    .panel.closed .body { display: none; }
    @keyframes enter { from { opacity: 0; transform: translateY(-6px); } }
    * { box-sizing: border-box; }
    ::selection { background: #3d3666; }
    :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

    .head { all: unset; box-sizing: border-box; display: flex; align-items: center; gap: 10px; width: 100%;
      padding: 10px 12px; border-radius: 12px; cursor: grab; touch-action: none; user-select: none; }
    .panel.dragging { box-shadow: 0 16px 40px rgba(0, 0, 0, 0.55), 0 2px 6px rgba(0, 0, 0, 0.4); }
    .panel.dragging .head { cursor: grabbing; }
    .head:hover { background: var(--surface-2); }
    .head:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
    .logo { flex: none; display: grid; place-items: center; width: 28px; height: 28px; border-radius: 8px; background: #5b45d6; }
    .logo svg { width: 18px; height: 18px; fill: #fff; }
    .titles { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .title { font-weight: 600; font-size: 13.5px; }
    .status { display: flex; align-items: center; gap: 6px; color: var(--muted); font-size: 12px; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .status-text { overflow: hidden; text-overflow: ellipsis; }
    .dot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: #8d889c; }
    .panel[data-state="live"] .status { color: var(--ok); }
    .panel[data-state="live"] .dot { background: var(--ok); animation: breathe 1.8s ease-in-out infinite; }
    .panel[data-state="busy"] .dot, .panel[data-state="warn"] .dot { background: var(--warn); }
    .panel[data-state="warn"] .status { color: var(--warn); }
    .panel[data-state="error"] .status { color: var(--danger); }
    .panel[data-state="error"] .dot { background: var(--danger); }
    @keyframes breathe { 50% { opacity: 0.35; } }
    .chevron { flex: none; width: 8px; height: 8px; margin: 0 4px 4px 0; border: solid var(--muted); border-width: 0 2px 2px 0;
      transform: rotate(45deg); transition: transform 200ms cubic-bezier(0.16, 1, 0.3, 1); }
    .head[aria-expanded="true"] .chevron { transform: translateY(3px) rotate(-135deg); }

    .body { padding: 0 12px 12px; }
    .hint { margin: 0 0 10px; padding: 8px 10px; border-radius: 8px; background: var(--surface-2); color: var(--muted); font-size: 12px; }
    .hint[data-kind="warn"] { background: #3a3020; color: var(--warn); }
    .hint[data-kind="error"] { background: #3d2423; color: var(--danger); }
    .rows { border: 1px solid var(--line); border-radius: 10px; }
    .row { display: flex; align-items: center; gap: 12px; padding: 8px 10px; cursor: pointer; }
    .row + .row { border-top: 1px solid var(--line); }
    .row-text { flex: 1; display: flex; flex-direction: column; }
    .row-text strong { font-weight: 600; }
    .row-text small { color: var(--muted); font-size: 11.5px; }
    .row:has(.switch:disabled) { cursor: not-allowed; }
    .row:has(.switch:disabled) .row-text { opacity: 0.55; }

    .switch { appearance: none; flex: none; position: relative; width: 34px; height: 20px; margin: 0; border-radius: 999px;
      background: var(--track); cursor: pointer; transition: background-color 160ms ease-out; }
    .switch::before { content: ""; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%;
      background: #fff; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.3); transition: transform 200ms cubic-bezier(0.16, 1, 0.3, 1); }
    .switch:checked { background: var(--accent); }
    .switch:checked::before { transform: translateX(14px); }
    .switch:disabled { cursor: not-allowed; opacity: 0.45; }
    .switch:focus-visible { outline-offset: 3px; border-radius: 999px; }

    .label { margin: 14px 0 6px; color: var(--muted); font-size: 11.5px; font-weight: 600; }
    .legend { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(2, 1fr); gap: 4px; }
    .legend li { display: flex; align-items: center; gap: 6px; padding: 4px 8px; border-radius: 6px; background: var(--surface-2); font-size: 15px; line-height: 1.2; }
    .arrow { color: var(--muted); font-size: 11px; }
    .m.none { opacity: 0.8; }
    .legend.wide { grid-template-columns: 1fr; }
    .m.text { font-size: 12px; color: var(--ink); }
    .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    .foot { display: flex; justify-content: space-between; margin: 12px 0 0; color: var(--muted); font-size: 11.5px; }
    .help { color: var(--accent); text-underline-offset: 2px; }

    @media (prefers-reduced-motion: reduce) {
      .panel, .dot, .switch, .switch::before, .chevron { animation: none !important; transition: none !important; }
    }`;

  return { claim, start };
})();
