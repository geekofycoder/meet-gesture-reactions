// Turns MediaPipe's hand and face results into the gesture ids in shared/gestures.js, and decides when a gesture
// fires. Pure logic: no DOM, no Meet, no camera.
//
// Hands: MediaPipe recognises Thumb_Up, Thumb_Down, Victory, ILoveYou (🤟, used here as "rock on"), Open_Palm,
// Closed_Fist and Pointing_Up on its own. "Perfect" (👌) and heart hands are worked out here from the 21
// landmarks of each hand: 0 is the wrist, 4 the thumb tip, 8 the index tip, 12 the middle tip, 16 the ring tip,
// 20 the pinky tip, and 5, 9, 13, 17 the knuckles.
//
// Face: MediaPipe's face model scores expressions ("blendshapes") from 0 to 1. A laugh is a wide smile with the
// upper lip raised, which is when teeth show. A closed-mouth smile, or a mouth open from talking, doesn't count.
var GestureLogic = (() => {
  const CANNED = { Thumb_Up: "thumbs_up", Thumb_Down: "thumbs_down", Victory: "victory", ILoveYou: "rock" };
  const MIN_SCORE = 0.6;
  const DEFAULT_HOLD_MS = 500;   // a pose must be held this long before it fires (per gesture: holdMs)
  const DEFAULT_REPEAT_MS = 3000; // the same gesture can't fire again sooner than this (per gesture: repeatMs)
  const GRACE_MS = 250;          // a brief flicker of another result doesn't restart the hold
  const GAP_MS = 1500;           // any two gestures are at least this far apart
  const SMILE_MIN = 0.6;         // mouthSmileLeft/Right
  const TEETH_MIN = 0.3;         // mouthUpperUpLeft/Right: the upper lip lifts off the teeth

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

  // ✊ A fist only counts when it's raised to face height, as in a deliberate gesture. A fist resting on the desk,
  // around a mug or under the chin while listening is lower, and toggling the microphone by accident is bad.
  function fistRaised(h, face) {
    return face ? h.center.y < face.bottom : h.center.y < 0.6;
  }

  // ✋ A raised hand is an open palm at eye level or higher.
  function palmRaised(h, face) {
    return face ? h.center.y < face.centerY : h.center.y < 0.45;
  }

  function hands(result, aspect) {
    return (result.landmarks || []).map((lm, i) => {
      const top = result.gestures?.[i]?.[0];
      return { p: toPoints(lm, aspect), center: palmCenter(lm), gesture: top?.categoryName || "None", score: top?.score || 0 };
    });
  }

  // The hand pose shown in one frame, or null. x and y are where to play the animation (fractions of the frame).
  // face is faceBox() of the same moment, or null; it's used to tell a raised hand from a resting one.
  function classify(result, aspect, face = null) {
    const hs = hands(result, aspect);
    if (hs.length >= 2) {
      const [a, b] = hs;
      if (isHeartHands(a.p, b.p)) return { id: "heart_hands", x: (a.center.x + b.center.x) / 2, y: (a.center.y + b.center.y) / 2 };
    }
    let best = null;
    const consider = (id, h) => { if (!best || h.score > best.score) best = { id, score: h.score, ...h.center }; };
    for (const h of hs) {
      if (h.score < MIN_SCORE) continue;
      if (CANNED[h.gesture]) consider(CANNED[h.gesture], h);
      else if (h.gesture === "Closed_Fist" && fistRaised(h, face)) consider("fist", h);
      else if (h.gesture === "Open_Palm" && palmRaised(h, face)) consider("raise_hand", h);
    }
    if (best) return { id: best.id, x: best.x, y: best.y };
    for (const h of hs) if (isOk(h.p)) return { id: "ok", ...h.center };
    return null;
  }

  // The face's bounds as fractions of the frame, or null when no face is found.
  function faceBox(faceResult) {
    const lm = faceResult?.faceLandmarks?.[0];
    if (!lm || !lm.length) return null;
    let top = 1, bottom = 0, left = 1, right = 0;
    for (const p of lm) {
      if (p.y < top) top = p.y;
      if (p.y > bottom) bottom = p.y;
      if (p.x < left) left = p.x;
      if (p.x > right) right = p.x;
    }
    return { top, bottom, centerX: (left + right) / 2, centerY: (top + bottom) / 2, height: bottom - top };
  }

  // 😁 A wide smile with the upper lip raised (teeth showing), or null.
  function classifyFace(faceResult) {
    const shapes = faceResult?.faceBlendshapes?.[0]?.categories;
    const box = faceBox(faceResult);
    if (!shapes || !box) return null;
    const score = Object.fromEntries(shapes.map((c) => [c.categoryName, c.score]));
    const smile = ((score.mouthSmileLeft || 0) + (score.mouthSmileRight || 0)) / 2;
    const teeth = ((score.mouthUpperUpLeft || 0) + (score.mouthUpperUpRight || 0)) / 2;
    return smile >= SMILE_MIN && teeth >= TEETH_MIN ? { id: "laugh", x: box.centerX, y: box.centerY } : null;
  }

  // Decides when a pose has been held long enough to fire, and keeps one gesture from firing repeatedly.
  // gestures: the table from shared/gestures.js, for each gesture's holdMs and repeatMs.
  class Trigger {
    constructor(gestures = []) {
      this.rules = new Map(gestures.map((g) => [g.id, g]));
      this.lastFired = new Map();
      this.lastAny = -Infinity;
      this.reset();
    }

    reset() { this.id = null; this.since = 0; this.seen = 0; this.done = false; }

    // Call once per detection frame with the frame's pose. Returns the pose to fire now, or null.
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
      const holdMs = this.rules.get(id)?.holdMs ?? DEFAULT_HOLD_MS;
      if (this.done || now - this.since < holdMs) return null;
      if (!this.allow(id, now)) return null;
      this.done = true; // fires once per hold; lower the hand (or stop smiling) to use it again
      return candidate;
    }

    allow(id, now) {
      const repeatMs = this.rules.get(id)?.repeatMs ?? DEFAULT_REPEAT_MS;
      if (now - this.lastAny < GAP_MS || now - (this.lastFired.get(id) ?? -Infinity) < repeatMs) return false;
      this.lastAny = now;
      this.lastFired.set(id, now);
      return true;
    }
  }

  return { classify, classifyFace, faceBox, Trigger };
})();
