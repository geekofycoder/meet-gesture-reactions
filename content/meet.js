// Finds and clicks Meet's own reaction buttons.
//
// Meet's markup changes often and its labels are translated, so buttons are matched by the emoji itself
// first: each reaction button carries its emoji as aria-label (for example aria-label="👍") or data-emoji.
// The button that opens the reaction bar has no emoji, so it is found by label or icon name as a fallback.
var MeetReactions = (() => {
  const DEFAULT_SET = ["💖", "👍", "🎉", "👏", "😂", "😮", "😢", "🤔", "👎"];
  const norm = (s) => (s || "").replace(/️/g, "").replace(/[\u{1F3FB}-\u{1F3FF}]/gu, "").trim();
  const DEFAULT = new Set(DEFAULT_SET.map(norm));
  const TOGGLE_LABEL = /reaction|reacci|réaction|reaç|reazion|reaktion/i;
  const TOGGLE_ICONS = new Set(["add_reaction", "mood", "sentiment_satisfied", "emoji_emotions"]);
  const LEAVE_LABEL = /leave call|salir de la llamada|sair da chamada|quitter l'appel|anruf verlassen|abbandona la chiamata/i;
  const LEAVE_ICONS = new Set(["call_end"]);

  const allButtons = () => document.querySelectorAll('button, [role="button"]');
  const iconNames = (el) => Array.from(el.querySelectorAll("i, span"), (n) => n.textContent.trim());

  function visible(el) {
    if (!el.isConnected) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
  }

  function emojiOf(button) {
    return (
      norm(button.getAttribute("aria-label")) ||
      norm(button.getAttribute("data-emoji")) ||
      norm(button.querySelector("[data-emoji]")?.getAttribute("data-emoji")) ||
      norm(button.querySelector("img[alt]")?.getAttribute("alt"))
    );
  }

  function reactionButtons() {
    const found = [];
    for (const el of allButtons()) {
      const emoji = emojiOf(el);
      if (DEFAULT.has(emoji) && visible(el)) found.push({ el, emoji });
    }
    return found;
  }

  // The emoji's button inside the reaction bar. A lone "👍" elsewhere (chat, captions) doesn't count: the
  // bar is recognised as a container holding most of the default set.
  function findInBar(emoji) {
    const want = norm(emoji);
    const all = reactionButtons();
    for (const { el, emoji: e } of all) {
      if (e !== want) continue;
      let node = el.parentElement;
      for (let depth = 0; node && depth < 6; depth++, node = node.parentElement) {
        if (all.filter((b) => node.contains(b.el)).length >= 5) return el;
      }
    }
    return null;
  }

  // The control-bar button that shows or hides the reaction bar. If several match, take the lowest on
  // screen, which is Meet's bottom control bar.
  function findToggle() {
    const matches = [];
    for (const el of allButtons()) {
      if (!visible(el) || DEFAULT.has(emojiOf(el))) continue;
      const label = el.getAttribute("aria-label") || el.getAttribute("data-tooltip") || "";
      if (TOGGLE_LABEL.test(label) || iconNames(el).some((n) => TOGGLE_ICONS.has(n))) matches.push(el);
    }
    matches.sort((a, b) => b.getBoundingClientRect().top - a.getBoundingClientRect().top);
    return matches[0] || null;
  }

  // True once you have joined (the red "Leave call" button exists). Before that, in the waiting room,
  // there is no reaction bar, so gestures only animate the preview.
  function inCall() {
    for (const el of allButtons()) {
      if (LEAVE_LABEL.test(el.getAttribute("aria-label") || "")) return true;
      if (iconNames(el).some((n) => LEAVE_ICONS.has(n))) return true;
    }
    return false;
  }

  // The same event sequence a real mouse click produces, so Meet's handlers fire whichever event they use.
  function press(el) {
    const r = el.getBoundingClientRect();
    const base = { bubbles: true, cancelable: true, composed: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 };
    const pointer = { ...base, pointerId: 1, pointerType: "mouse", isPrimary: true };
    el.dispatchEvent(new PointerEvent("pointerdown", { ...pointer, buttons: 1 }));
    el.dispatchEvent(new MouseEvent("mousedown", { ...base, buttons: 1 }));
    el.dispatchEvent(new PointerEvent("pointerup", { ...pointer, buttons: 0 }));
    el.dispatchEvent(new MouseEvent("mouseup", { ...base, buttons: 0 }));
    el.click();
  }

  function waitFor(find, ms) {
    return new Promise((resolve) => {
      const t0 = performance.now();
      const tick = () => {
        const found = find();
        if (found || performance.now() - t0 > ms) resolve(found || null);
        else setTimeout(tick, 60);
      };
      tick();
    });
  }

  // Click the emoji in Meet's reaction bar, opening the bar first if it is closed (and closing it again).
  // Resolves to { ok: true } or { ok: false, reason: "no-toggle" | "no-button" }.
  async function send(emoji) {
    let target = findInBar(emoji);
    let opened = null;
    if (!target) {
      opened = findToggle();
      if (!opened) return { ok: false, reason: "no-toggle" };
      press(opened);
      target = await waitFor(() => findInBar(emoji), 1500);
      if (!target) return { ok: false, reason: "no-button" };
    }
    press(target);
    if (opened) setTimeout(() => { if (findInBar(emoji)) press(opened); }, 700);
    return { ok: true };
  }

  // ---------- controls: microphone and raise hand ----------
  // Matched by Meet's data-is-muted attribute, then by label (several languages), then by icon name. When several
  // buttons match, the lowest on screen wins: that's the control bar, not a device picker or a menu.

  const MIC_TOGGLE_LABEL = /(turn (on|off)|activar|desactivar|ativar|desativar|activer|désactiver|einschalten|ausschalten).*micro/i;
  const MIC_ICONS = new Set(["mic", "mic_off", "mic_none"]);
  const HAND_RAISE_LABEL = /raise hand|levantar la mano|levantar a mão|lever la main|hand heben|alza la mano/i;
  const HAND_LOWER_LABEL = /lower hand|bajar la mano|baixar a mão|baisser la main|hand senken|abbassa la mano/i;
  const HAND_ICONS = new Set(["back_hand", "front_hand", "pan_tool"]);

  const lowest = (list) => list.sort((a, b) => b.getBoundingClientRect().top - a.getBoundingClientRect().top)[0] || null;
  const labelOf = (el) => el.getAttribute("aria-label") || el.getAttribute("data-tooltip") || "";

  function findMicButton() {
    const buttons = Array.from(allButtons()).filter(visible);
    const flagged = buttons.filter((el) => el.hasAttribute("data-is-muted") && /micro|mic/i.test(labelOf(el) + " " + iconNames(el).join(" ")));
    if (flagged.length) return lowest(flagged);
    return lowest(buttons.filter((el) => MIC_TOGGLE_LABEL.test(labelOf(el)) || iconNames(el).some((n) => MIC_ICONS.has(n))));
  }

  // true = muted, false = live, null = can't tell.
  function micMuted(button) {
    const flag = button.getAttribute("data-is-muted");
    if (flag === "true" || flag === "false") return flag === "true";
    const label = labelOf(button);
    if (/turn on|activar|ativar|activer|einschalten/i.test(label)) return true;
    if (/turn off|desactivar|desativar|désactiver|ausschalten/i.test(label)) return false;
    const icons = iconNames(button);
    if (icons.includes("mic_off")) return true;
    if (icons.includes("mic")) return false;
    return null;
  }

  // Resolves to { ok, muted } where muted is the state after the press (null if unknown).
  async function toggleMic() {
    const button = findMicButton();
    if (!button) return { ok: false };
    const before = micMuted(button);
    press(button);
    const changed = await waitFor(() => {
      const now = findMicButton();
      const state = now && micMuted(now);
      return before !== null && state !== null && state !== before ? { muted: state } : null;
    }, 800);
    return { ok: true, muted: changed ? changed.muted : before === null ? null : !before };
  }

  function findHandButton() {
    return lowest(Array.from(allButtons()).filter((el) => visible(el) &&
      (HAND_RAISE_LABEL.test(labelOf(el)) || HAND_LOWER_LABEL.test(labelOf(el)) || iconNames(el).some((n) => HAND_ICONS.has(n)))));
  }

  // Only ever raises. Meet can also raise your hand by itself when it sees one, so a toggle could lower it again.
  async function raiseHand() {
    const button = findHandButton();
    if (!button) return { ok: false };
    if (button.getAttribute("aria-pressed") === "true" || HAND_LOWER_LABEL.test(labelOf(button))) return { ok: true, already: true };
    press(button);
    return { ok: true, already: false };
  }

  return { send, inCall, toggleMic, raiseHand };
})();
