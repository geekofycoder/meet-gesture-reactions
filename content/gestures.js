// Turns MediaPipe's hand results into the gesture ids in shared/gestures.js, and decides when a gesture
// fires. Pure logic: no DOM, no Meet, no camera.
//
// MediaPipe recognises Thumb_Up, Thumb_Down, Victory, ILoveYou (🤟, used here as "rock on"), Open_Palm,
// Closed_Fist and Pointing_Up on its own. "Perfect" (👌), heart hands and both hands up are worked out here
// from the 21 landmarks of each hand: 0 is the wrist, 4 the thumb tip, 8 the index tip, 12 the middle tip,
// 16 the ring tip, 20 the pinky tip, and 5, 9, 13, 17 the knuckles.
var GestureLogic = (() => {
  const CANNED = { Thumb_Up: "thumbs_up", Thumb_Down: "thumbs_down", Victory: "victory", ILoveYou: "rock" };
  const MIN_SCORE = 0.6;
  const HOLD_MS = 500;     // a pose must be held this long before it fires
  const GRACE_MS = 250;    // a brief flicker of another result doesn't restart the hold
  const REPEAT_MS = 3000;  // the same gesture can't fire again sooner than this
  const GAP_MS = 1500;     // any two gestures are at least this far apart

  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  // Landmarks are fractions of the image's width and height. Scale x by the aspect ratio so distances are true.
  const toPoints = (landmarks, aspect) => landmarks.map((p) => ({ x: p.x * aspect, y: p.y }));
  const handSize = (p) => dist(p[0], p[9]) || 1e-6; // wrist to the middle knuckle
  const extended = (p, tip, joint) => dist(p[tip], p[0]) > dist(p[joint], p[0]) * 1.1;
  function palmCenter(p) {
    const ids = [0, 5, 9, 13, 17];
    return { x: ids.reduce((s, i) => s + p[i].x, 0) / ids.length, y: ids.reduce((s, i) => s + p[i].y, 0) / ids.length };
  }

  // 👌 Thumb and index tips touch; the other three fingers are straight.
  function isOk(p) {
    return dist(p[4], p[8]) < 0.35 * handSize(p) && extended(p, 12, 10) && extended(p, 16, 14) && extended(p, 20, 18);
  }

  // 🫶 Both thumb tips touch at the bottom and both index tips touch above them.
  function isHeartHands(a, b) {
    const s = (handSize(a) + handSize(b)) / 2;
    const indexAboveThumbs = (a[8].y + b[8].y) / 2 < (a[4].y + b[4].y) / 2 - 0.25 * s;
    return dist(a[4], b[4]) < 0.7 * s && dist(a[8], b[8]) < 0.7 * s && indexAboveThumbs;
  }

  function hands(result, aspect) {
    return (result.landmarks || []).map((lm, i) => {
      const top = result.gestures?.[i]?.[0];
      return { p: toPoints(lm, aspect), center: palmCenter(lm), gesture: top?.categoryName || "None", score: top?.score || 0 };
    });
  }

  // The pose being shown in one frame, or null. x and y are where to play the animation (fractions of the frame).
  function classify(result, aspect) {
    const hs = hands(result, aspect);
    if (hs.length >= 2) {
      const [a, b] = hs;
      const mid = { x: (a.center.x + b.center.x) / 2, y: (a.center.y + b.center.y) / 2 };
      if (isHeartHands(a.p, b.p)) return { id: "heart_hands", ...mid };
      const raised = (h) => h.gesture === "Open_Palm" && h.score >= 0.5 && h.center.y < 0.45;
      if (raised(a) && raised(b)) return { id: "hands_up", ...mid };
    }
    let best = null;
    for (const h of hs) {
      const id = CANNED[h.gesture];
      if (id && h.score >= MIN_SCORE && (!best || h.score > best.score)) best = { id, score: h.score, ...h.center };
    }
    if (best) return { id: best.id, x: best.x, y: best.y };
    for (const h of hs) if (isOk(h.p)) return { id: "ok", ...h.center };
    return null;
  }

  // Decides when a pose has been held long enough to fire, and keeps one gesture from firing repeatedly.
  class Trigger {
    constructor() { this.lastFired = new Map(); this.lastAny = -Infinity; this.reset(); }
    reset() { this.id = null; this.since = 0; this.seen = 0; this.done = false; }

    // Call once per detection frame with classify()'s result. Returns the pose to fire now, or null.
    pose(candidate, now) {
      const id = candidate?.id ?? null;
      if (id !== this.id) {
        if (this.id && now - this.seen < GRACE_MS) return null;
        this.id = id;
        this.since = now;
        this.seen = now;
        this.done = false;
        return null;
      }
      if (!id) return null;
      this.seen = now;
      if (this.done || now - this.since < HOLD_MS) return null;
      if (!this.allow(id, now)) return null;
      this.done = true; // fires once per hold; lower the hand to use it again
      return candidate;
    }

    allow(id, now) {
      if (now - this.lastAny < GAP_MS || now - (this.lastFired.get(id) ?? -Infinity) < REPEAT_MS) return false;
      this.lastAny = now;
      this.lastFired.set(id, now);
      return true;
    }
  }

  return { classify, Trigger };
})();
