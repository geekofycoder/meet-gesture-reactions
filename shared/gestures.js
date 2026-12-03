// The gesture list, shared by the popup, the bookmarklet panel and the detection code so they never disagree.
//
// kind "reaction": `meet` is the emoji clicked in Meet's reaction bar (null = animation only). Meet's default
//   bar is 💖 👍 🎉 👏 😂 😮 😢 🤔 👎, so every `meet` value must be one of those.
// kind "control": `action` is the Meet button it presses ("mic" or "hand"); `label` describes it for people.
// holdMs: how long the pose must be held (default 500). repeatMs: how soon it may fire again (default 3000).
var GESTURE_REACTIONS = Object.freeze({
  defaults: Object.freeze({ enabled: true, sendReactions: true, animate: true, controls: true }),
  gestures: Object.freeze([
    { id: "thumbs_up", kind: "reaction", emoji: "👍", name: "Thumbs up", meet: "👍" },
    { id: "thumbs_down", kind: "reaction", emoji: "👎", name: "Thumbs down", meet: "👎" },
    { id: "victory", kind: "reaction", emoji: "✌️", name: "Victory", meet: "🎉" },
    { id: "heart_hands", kind: "reaction", emoji: "🫶", name: "Heart hands", meet: "💖" },
    { id: "ok", kind: "reaction", emoji: "👌", name: "Perfect", meet: null },
    { id: "rock", kind: "reaction", emoji: "🤟", name: "Rock on", meet: "👏" },
    { id: "laugh", kind: "reaction", emoji: "😁", name: "Big smile, teeth showing", meet: "😂", holdMs: 800, repeatMs: 10000 },
    { id: "fist", kind: "control", emoji: "✊", name: "Fist at face height", action: "mic", label: "Mute / unmute", holdMs: 1000 },
    { id: "raise_hand", kind: "control", emoji: "✋", name: "Raised open hand", action: "hand", label: "Raise hand", holdMs: 1000 },
  ]),
});
