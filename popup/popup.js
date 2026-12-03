// Popup: on/off switches (saved in chrome.storage.sync, picked up live by the Meet tab) and a status line
// that asks the active Meet tab what it is doing, once a second while the popup is open.

const { defaults, gestures } = GESTURE_REACTIONS;
const $ = (id) => document.getElementById(id);
const switches = { enabled: $("enabled"), sendReactions: $("sendReactions"), animate: $("animate"), controls: $("controls") };
const rows = new Map();

// Two groups: reactions (held half a second) and Meet controls (held a second).
function renderGestures() {
  const groups = [
    ["Reactions · hold ½ second", "Sends in Meet", gestures.filter((g) => g.kind === "reaction")],
    ["Meet controls · hold 1 second", "Does", gestures.filter((g) => g.kind === "control")],
  ];
  for (const [title, column, list] of groups) {
    const head = document.createElement("tr");
    head.className = "group";
    head.append(
      Object.assign(document.createElement("th"), { scope: "col", textContent: title }),
      Object.assign(document.createElement("th"), { scope: "col", textContent: column }),
    );
    $("gesture-rows").append(head);
    for (const g of list) {
      const tr = document.createElement("tr");
      const name = document.createElement("td");
      const wrap = document.createElement("span");
      wrap.className = "g";
      const emoji = Object.assign(document.createElement("span"), { className: "emoji", textContent: g.emoji });
      emoji.setAttribute("aria-hidden", "true");
      wrap.append(emoji, document.createTextNode(g.name));
      name.append(wrap);
      const result = document.createElement("td");
      if (g.kind === "control") {
        result.className = "none";
        result.textContent = g.label;
      } else if (g.meet) {
        result.className = "meet";
        result.textContent = g.meet;
      } else {
        result.className = "none";
        result.textContent = "Animation only";
      }
      tr.append(name, result);
      $("gesture-rows").append(tr);
      rows.set(g.id, tr);
    }
  }
}

async function loadSettings() {
  const stored = await chrome.storage.sync.get(defaults);
  for (const [key, el] of Object.entries(switches)) el.checked = !!stored[key];
  syncDisabled();
}

function syncDisabled() {
  const on = switches.enabled.checked;
  switches.sendReactions.disabled = !on;
  switches.animate.disabled = !on;
  switches.controls.disabled = !on;
  $("options").setAttribute("aria-disabled", String(!on));
}

for (const [key, el] of Object.entries(switches)) {
  el.addEventListener("change", async () => {
    await chrome.storage.sync.set({ [key]: el.checked });
    syncDisabled();
    refresh();
  });
}

function setStatus(state, text, hint = "", hintKind = "warn") {
  $("status").dataset.state = state;
  $("status-text").textContent = text;
  $("hint").hidden = !hint;
  $("hint").textContent = hint;
  $("hint").dataset.kind = hintKind;
}

function ago(ms) {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? `${s} s ago` : `${Math.round(s / 60)} min ago`;
}

async function refresh() {
  if (!switches.enabled.checked) {
    setStatus("idle", "Off");
    return;
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let st = null;
  try {
    st = tab ? await chrome.tabs.sendMessage(tab.id, { type: "status" }) : null;
  } catch {
    st = null; // no content script in this tab
  }

  if (!st) {
    const onMeet = tab?.url?.startsWith("https://meet.google.com/");
    if (onMeet) setStatus("warn", "Not connected to this tab", "Reload this Meet tab to start. Tabs opened before the extension was installed need one reload.");
    else setStatus("idle", "Open a Google Meet tab");
    return;
  }

  for (const [id, tr] of rows) tr.classList.toggle("just-fired", !!st.last && st.last.id === id && Date.now() - st.last.at < 3000);
  const problem = st.problem && Date.now() - st.problem.at < 60000 ? st.problem.text : "";

  if (st.model === "error") {
    setStatus("error", "Gesture model didn't load", `${st.modelError} Reload the Meet tab to try again.`, "error");
  } else if (!st.cameraOn) {
    setStatus("idle", "Waiting for your camera", "Turn your camera on in Meet. If it's already on, turn it off and on once.", "info");
  } else if (st.model !== "ready") {
    setStatus("busy", "Loading gesture model…");
  } else {
    const last = st.last && gestures.find((g) => g.id === st.last.id);
    const text = last ? `Watching · last ${last.emoji} ${ago(Date.now() - st.last.at)}` : "Watching for gestures";
    const hint = problem || (st.inCall ? "" : "Reactions are sent once you join the call. Until then, gestures only animate your preview.");
    setStatus("live", text, hint, problem ? "error" : "info");
  }
}

renderGestures();
loadSettings().then(refresh);
setInterval(refresh, 1000);
