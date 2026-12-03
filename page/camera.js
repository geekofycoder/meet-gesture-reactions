// Runs in Meet's own page (the MAIN world) before Meet's code loads.
//
// 1. Wraps getUserMedia so Meet receives our copy of the camera track instead of the raw one. Frames pass
//    straight through, except while an animation is playing, when the emojis are drawn onto each frame.
//    That is what makes the animation part of the video everyone in the call sees.
// 2. Hands a small copy of a frame to the extension's content script whenever it asks for one. The
//    content script runs the gesture model and tells this script which animation to play.
//
// The two scripts talk over a private MessageChannel set up with one window.postMessage handshake.
(() => {
  "use strict";
  if (window.__gestureReactionsCamera) return;
  Object.defineProperty(window, "__gestureReactionsCamera", { value: true });

  const LOG = "[Gesture Reactions]";
  const FROM_PAGE = "gesture-reactions:page";
  const FROM_CONTENT = "gesture-reactions:content";
  const DETECT_WIDTH = 512;        // detection frames are scaled down to this width
  const DETECT_INTERVAL_MS = 100;  // at most 10 detection frames a second
  const MAX_PARTICLES = 400;

  const supported =
    typeof MediaStreamTrackProcessor === "function" &&
    typeof MediaStreamTrackGenerator === "function" &&
    typeof VideoFrame === "function" &&
    typeof OffscreenCanvas === "function";

  let settings = { enabled: true, animate: true }; // replaced by the content script's copy on connect
  let port = null;
  let wantFrame = false;
  let lastFrameSentAt = 0;
  const pipelines = []; // live camera pipelines, oldest first

  // ---------- connection to the content script ----------

  window.addEventListener("message", (event) => {
    const data = event.data;
    if (event.origin !== location.origin || !data || data.source !== FROM_CONTENT || data.type !== "hello") return;
    const channel = new MessageChannel();
    port?.close();
    port = channel.port1;
    port.onmessage = onContentMessage;
    window.postMessage({ source: FROM_PAGE, type: "port" }, location.origin, [channel.port2]);
    reportCamera();
  });
  // In case the content script started first and its hello was missed.
  window.postMessage({ source: FROM_PAGE, type: "ready" }, location.origin);

  function onContentMessage({ data }) {
    if (data.type === "settings") {
      settings = { enabled: !!data.enabled, animate: !!data.animate };
      if (!settings.animate) particles.length = 0;
    } else if (data.type === "next") {
      wantFrame = true;
    } else if (data.type === "effect") {
      if (settings.enabled && settings.animate) play(data.gesture, data.x, data.y);
    }
  }

  function reportCamera() {
    const live = newestPipeline();
    port?.postMessage({ type: "camera", on: !!live, width: live?.width || 0, height: live?.height || 0 });
  }

  // ---------- getUserMedia wrapper ----------

  const originalGetUserMedia = MediaDevices.prototype.getUserMedia;
  if (supported && originalGetUserMedia) {
    MediaDevices.prototype.getUserMedia = async function getUserMedia(constraints) {
      const stream = await originalGetUserMedia.call(this, constraints);
      if (!settings.enabled) return stream;
      for (const track of stream.getVideoTracks()) {
        try {
          const wrapped = wrapTrack(track);
          stream.removeTrack(track);
          stream.addTrack(wrapped);
        } catch (err) {
          console.warn(LOG, "Couldn't wrap the camera; Meet gets the plain camera instead.", err);
        }
      }
      return stream;
    };
  } else {
    console.warn(LOG, "This browser lacks MediaStreamTrackProcessor; gestures and animations are off.");
  }

  function wrapTrack(source) {
    const processor = new MediaStreamTrackProcessor({ track: source });
    const generator = new MediaStreamTrackGenerator({ kind: "video" });
    const settingsNow = source.getSettings();
    const p = {
      source, generator, alive: true, refs: 0, canvas: null, ctx: null,
      width: settingsNow.width || 0, height: settingsNow.height || 0,
    };
    pipelines.push(p);

    processor.readable
      .pipeThrough(new TransformStream({ transform: (frame, controller) => controller.enqueue(processFrame(p, frame)) }))
      .pipeTo(generator.writable)
      .catch(() => {}) // the track was stopped
      .finally(() => endPipeline(p));
    source.addEventListener("ended", () => endPipeline(p));

    patchTrack(generator, p);
    reportCamera();
    return generator;
  }

  // Meet sees a MediaStreamTrackGenerator. Make it answer like the camera it stands in for, and release the
  // camera when Meet stops it (or every copy of it), so the camera light goes off.
  function patchTrack(track, p) {
    p.refs += 1;
    const nativeStop = track.stop.bind(track);
    const nativeClone = track.clone.bind(track);
    const enabled = Object.getOwnPropertyDescriptor(MediaStreamTrack.prototype, "enabled");
    let stopped = false;
    const define = (name, value) =>
      Object.defineProperty(track, name, { value, configurable: true, writable: true });

    define("getSettings", () => ({ ...p.source.getSettings(), width: p.width, height: p.height }));
    define("getCapabilities", () => p.source.getCapabilities());
    define("getConstraints", () => p.source.getConstraints());
    define("applyConstraints", (c) => p.source.applyConstraints(c));
    Object.defineProperty(track, "label", { get: () => p.source.label, configurable: true });
    // Meet may pause the camera by disabling the track. Pause the real camera too, so no gesture is read
    // while your video is off.
    Object.defineProperty(track, "enabled", {
      configurable: true,
      get: () => enabled.get.call(track),
      set: (value) => {
        enabled.set.call(track, value);
        p.source.enabled = !!value;
        reportCamera();
      },
    });
    define("clone", () => patchTrack(nativeClone(), p));
    define("stop", () => {
      nativeStop();
      if (stopped) return;
      stopped = true;
      p.refs -= 1;
      if (p.refs <= 0) endPipeline(p);
    });
    return track;
  }

  function endPipeline(p) {
    if (!p.alive) return;
    p.alive = false;
    p.source.stop();
    const i = pipelines.indexOf(p);
    if (i >= 0) pipelines.splice(i, 1);
    console.debug(LOG, "Camera released.");
    reportCamera();
  }

  function newestPipeline() {
    for (let i = pipelines.length - 1; i >= 0; i--) {
      if (pipelines[i].alive && pipelines[i].source.enabled) return pipelines[i];
    }
    return null;
  }

  // ---------- per frame ----------

  function processFrame(p, frame) {
    const sizeChanged = p.width !== frame.displayWidth || p.height !== frame.displayHeight;
    p.width = frame.displayWidth;
    p.height = frame.displayHeight;
    if (sizeChanged) reportCamera();
    maybeSendDetectionFrame(p, frame);
    if (!particles.length || !settings.animate) return frame; // nothing to draw: pass the frame through
    return composite(p, frame);
  }

  function maybeSendDetectionFrame(p, frame) {
    if (!port || !wantFrame || !settings.enabled || p !== newestPipeline()) return;
    const now = performance.now();
    if (now - lastFrameSentAt < DETECT_INTERVAL_MS) return;
    wantFrame = false;
    lastFrameSentAt = now;
    const copy = frame.clone();
    const scale = Math.min(1, DETECT_WIDTH / frame.displayWidth);
    createImageBitmap(copy, {
      resizeWidth: Math.round(frame.displayWidth * scale),
      resizeHeight: Math.round(frame.displayHeight * scale),
      resizeQuality: "medium",
    })
      .then((bitmap) => port.postMessage({ type: "frame", bitmap }, [bitmap]))
      .catch(() => { wantFrame = true; })
      .finally(() => copy.close());
  }

  function composite(p, frame) {
    const w = frame.displayWidth;
    const h = frame.displayHeight;
    if (!p.canvas || p.canvas.width !== w || p.canvas.height !== h) {
      p.canvas = new OffscreenCanvas(w, h);
      p.ctx = p.canvas.getContext("2d", { alpha: false });
    }
    try {
      p.ctx.drawImage(frame, 0, 0, w, h);
      drawParticles(p.ctx, w, h, performance.now());
      const out = new VideoFrame(p.canvas, { timestamp: frame.timestamp, alpha: "discard" });
      frame.close();
      return out;
    } catch (err) {
      console.warn(LOG, "Couldn't draw the animation; sending the plain frame.", err);
      particles.length = 0;
      return frame;
    }
  }

  // ---------- animations ----------
  // Every particle is a function of time since it started, so several camera pipelines can draw the same
  // animation without sharing state. Positions arrive as 0–1 fractions of the camera frame.

  const particles = [];
  const EMOJI_FONT = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
  const CONFETTI = ["#f94144", "#f3722c", "#f9c74f", "#90be6d", "#43aa8b", "#4d96ff", "#f72585", "#9b5de5"];
  const HEARTS = ["💖", "❤️", "💕", "💗", "💞"];
  const sprites = new Map();

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const clamp01 = (v) => clamp(v, 0, 1);
  const rand = (a, b) => a + Math.random() * (b - a);
  const easeOutCubic = (t) => 1 - (1 - t) ** 3;
  const easeOutExpo = (t) => (t >= 1 ? 1 : 1 - 2 ** (-10 * t));
  const easeOutBack = (t) => 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2;
  function easeOutBounce(t) {
    const n = 7.5625, d = 2.75;
    if (t < 1 / d) return n * t * t;
    if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
    if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
    return n * (t -= 2.625 / d) * t + 0.984375;
  }

  const RECIPES = {
    thumbs_up: (x, y) => { pop("👍", x, y); rise(["👍"], 7, x, 0.5); },
    thumbs_down: (x) => { drop("👎", x); },
    victory: (x, y) => { pop("✌️", x, y); confetti(70); },
    laugh: (x, y) => { pop("😂", x, y + 0.05); rise(["😂", "🤣", "😂"], 10, x, 0.6); },
    heart_hands: (x, y) => { pop("🫶", x, y); rise(HEARTS, 18, 0.5, 0.95); },
    ok: (x, y) => { pop("👌", x, y); sparkle(x, y, 9); },
    rock: (x, y) => { pop("🤟", x, y); burst("👏", x, y, 9); },
  };

  function play(gesture, x, y) {
    const recipe = RECIPES[gesture];
    if (!recipe) return;
    recipe(Number.isFinite(x) ? clamp01(x) : 0.5, Number.isFinite(y) ? clamp01(y) : 0.5);
    if (particles.length > MAX_PARTICLES) particles.splice(0, particles.length - MAX_PARTICLES);
  }

  function spawn(render, delay = 0) {
    particles.push({ start: performance.now() + delay, render });
  }

  function drawParticles(ctx, w, h, now) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const t = now - particles[i].start;
      if (t < 0) continue;
      ctx.save();
      const alive = particles[i].render(ctx, w, h, t);
      ctx.restore();
      if (!alive) particles.splice(i, 1);
    }
  }

  function sprite(emoji) {
    let c = sprites.get(emoji);
    if (!c) {
      c = new OffscreenCanvas(160, 160);
      const g = c.getContext("2d");
      g.font = `128px ${EMOJI_FONT}`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(emoji, 80, 86);
      sprites.set(emoji, c);
    }
    return c;
  }

  function drawEmoji(ctx, emoji, x, y, size, alpha = 1, rotate = 0) {
    if (alpha <= 0 || size <= 0) return;
    ctx.globalAlpha = Math.min(1, alpha);
    ctx.translate(x, y);
    if (rotate) ctx.rotate(rotate);
    ctx.drawImage(sprite(emoji), -size / 2, -size / 2, size, size);
  }

  // One big emoji springs in above the hand, wobbles, then lifts away.
  function pop(emoji, nx, ny) {
    spawn((ctx, w, h, t) => {
      const D = 1500;
      if (t > D) return false;
      const appear = easeOutBack(clamp01(t / 380));
      const leave = clamp01((t - 1050) / 450);
      const size = 0.3 * h * (0.4 + 0.6 * appear);
      const x = clamp(nx * w, size / 2, w - size / 2);
      const y = clamp(ny * h - 0.12 * h, size / 2, h - size / 2) - easeOutCubic(leave) * 0.1 * h;
      const wobble = Math.sin(t / 90) * 0.14 * (1 - clamp01(t / 650));
      drawEmoji(ctx, emoji, x, y, size, clamp01(t / 120) * (1 - leave), wobble);
      return true;
    });
  }

  // Small emojis float up from the bottom with a gentle sway.
  function rise(list, count, cx, spread) {
    for (let i = 0; i < count; i++) {
      const emoji = list[i % list.length];
      const x0 = clamp01(cx + rand(-spread / 2, spread / 2));
      const size = rand(0.07, 0.12);
      const D = rand(1900, 2700);
      const sway = rand(0.015, 0.035);
      const phase = rand(0, Math.PI * 2);
      const drift = rand(-0.05, 0.05);
      spawn((ctx, w, h, t) => {
        if (t > D) return false;
        const k = t / D;
        const y = h * (1.08 - 0.95 * easeOutCubic(k));
        const x = (x0 + drift * k) * w + Math.sin(phase + t / 260) * sway * w;
        const alpha = clamp01(k / 0.12) * (1 - clamp01((k - 0.7) / 0.3));
        drawEmoji(ctx, emoji, x, y, size * h, alpha, Math.sin(phase + t / 400) * 0.15);
        return true;
      }, i * rand(40, 90));
    }
  }

  // Emojis fly outward from one point and fade.
  function burst(emoji, nx, ny, count) {
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + rand(-0.25, 0.25);
      const reach = rand(0.18, 0.3);
      const size = rand(0.08, 0.11);
      const D = rand(900, 1200);
      spawn((ctx, w, h, t) => {
        if (t > D) return false;
        const k = t / D;
        const e = easeOutExpo(k);
        const x = nx * w + Math.cos(angle) * reach * h * e;
        const y = ny * h + Math.sin(angle) * reach * h * e;
        const scale = 0.6 + 0.4 * easeOutBack(clamp01(k * 3));
        drawEmoji(ctx, emoji, x, y, size * h * scale, 1 - clamp01((k - 0.55) / 0.45));
        return true;
      });
    }
  }

  // Paper confetti shoots up from both bottom corners and falls back down.
  function confetti(count) {
    for (let i = 0; i < count; i++) {
      const left = i % 2 === 0;
      const x0 = left ? 0.03 : 0.97;
      const vx = (left ? 1 : -1) * rand(0.2, 0.75);
      const vy = -rand(1.05, 1.65);
      const g = 1.7;
      const color = CONFETTI[i % CONFETTI.length];
      const size = rand(0.012, 0.022);
      const r0 = rand(0, Math.PI);
      const spin = rand(-8, 8);
      const flip = rand(6, 14);
      const D = rand(2200, 2800);
      spawn((ctx, w, h, t) => {
        if (t > D) return false;
        const s = t / 1000;
        const x = x0 * w + vx * h * s;
        const y = h * (1.02 + vy * s + 0.5 * g * s * s);
        ctx.globalAlpha = 1 - clamp01((t / D - 0.75) / 0.25);
        ctx.translate(x, y);
        ctx.rotate(r0 + spin * s);
        ctx.scale(1, Math.cos(s * flip));
        ctx.fillStyle = color;
        ctx.fillRect((-size * h) / 2, (-size * h * 1.6) / 2, size * h, size * h * 1.6);
        return true;
      }, rand(0, 160));
    }
  }

  // One emoji drops in from the top and bounces to rest.
  function drop(emoji, nx) {
    spawn((ctx, w, h, t) => {
      const D = 1700;
      if (t > D) return false;
      const size = 0.26 * h;
      const x = clamp(nx * w, size / 2, w - size / 2);
      const rest = 0.34 * h;
      const leave = clamp01((t - 1250) / 450);
      const y = -size + (rest + size) * easeOutBounce(clamp01(t / 750)) + leave * 0.05 * h;
      drawEmoji(ctx, emoji, x, y, size, 1 - leave);
      return true;
    });
  }

  // Sparkles twinkle around a point.
  function sparkle(nx, ny, count) {
    for (let i = 0; i < count; i++) {
      const angle = rand(0, Math.PI * 2);
      const radius = rand(0.12, 0.24);
      const size = rand(0.05, 0.085);
      const D = rand(700, 1000);
      spawn((ctx, w, h, t) => {
        if (t > D) return false;
        const k = Math.sin(Math.PI * (t / D));
        const x = nx * w + Math.cos(angle) * radius * h;
        const y = ny * h - 0.12 * h + Math.sin(angle) * radius * h;
        drawEmoji(ctx, "✨", x, y, size * h * (0.5 + 0.5 * k), k);
        return true;
      }, 150 + i * 70);
    }
  }
})();
