// The gesture list, shared by the popup and the Meet content scripts so they never disagree.
// `meet` is the emoji clicked in Meet's reaction bar; null means the gesture only animates your video.
// Meet's default bar is 💖 👍 🎉 👏 😂 😮 😢 🤔 👎, so every `meet` value must be one of those.
var GESTURE_REACTIONS = Object.freeze({
  defaults: Object.freeze({ enabled: true, sendReactions: true, animate: true }),
  gestures: Object.freeze([
    { id: "thumbs_up", emoji: "👍", name: "Thumbs up", meet: "👍" },
    { id: "thumbs_down", emoji: "👎", name: "Thumbs down", meet: "👎" },
    { id: "victory", emoji: "✌️", name: "Victory", meet: "🎉" },
    { id: "hands_up", emoji: "🙌", name: "Both hands up", meet: "🎉" },
    { id: "heart_hands", emoji: "🫶", name: "Heart hands", meet: "💖" },
    { id: "ok", emoji: "👌", name: "Perfect", meet: null },
    { id: "rock", emoji: "🤟", name: "Rock on", meet: "👏" },
  ]),
});
