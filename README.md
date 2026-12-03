# Gesture Reactions for Meet

A Chrome extension for Google Meet. Hold a hand gesture in front of your camera for half a second and:

1. it clicks the matching reaction in Meet's reaction bar, so everyone sees Meet's own floating emoji, and
2. it plays an emoji animation inside your camera video, which everyone in the call sees too.

Gesture detection runs on your computer with Google's MediaPipe gesture model, which is bundled in the
extension. No API key, no server, nothing uploaded.

**Can't turn on developer mode (for example on an office laptop)?** Use the bookmark version instead:
open **[geekofycoder.github.io/meet-gesture-reactions](https://geekofycoder.github.io/meet-gesture-reactions/)** and drag
the button to your bookmarks bar. See [Bookmark version](#bookmark-version) below.

<img src="docs/popup.png" alt="The extension's popup: an on/off switch, Send Meet reaction and Animate my video switches, and the gesture table" width="340">

## Install (about a minute)

The extension isn't in the Chrome Web Store, so you add it from a zip:

1. Download **`meet-gesture-reactions-v0.3.0.zip`** from the
   [latest release](https://github.com/geekofycoder/meet-gesture-reactions/releases/latest).
2. Unzip it. You get a folder called `meet-gesture-reactions`. Keep it somewhere permanent, like Documents:
   Chrome loads the extension from this folder every time it starts.
3. In Chrome, open `chrome://extensions`.
4. Turn on **Developer mode** (switch at the top right).
5. Click **Load unpacked** and select the `meet-gesture-reactions` folder (the one with `manifest.json` inside).
6. Pin it: click the puzzle icon in the toolbar, then the pin next to **Gesture Reactions for Meet**.
7. Reload any Meet tab that was already open.

Works in Chrome, and in Edge, Brave or Arc (their extension pages have the same **Load unpacked** button).

### Update to a new version

Download the new zip, replace the old `meet-gesture-reactions` folder with the new one, then click the reload
arrow on the extension in `chrome://extensions` and reload your Meet tab. Your settings are kept.

### Remove

Click **Remove** on the extension in `chrome://extensions`, then delete the folder.

## Use

1. Join a Meet call with your camera on. A note at the top of the window says
   "Gesture reactions are on" once the gesture model has loaded (a second or two).
2. Hold a gesture from the tables below: about half a second for reactions, a second for Meet controls.
3. The emoji animation plays in your video, and the reaction goes out in Meet.
4. Lower your hand before repeating a gesture. The same gesture can fire once every 3 seconds.

Before you join (in Meet's waiting room), gestures only animate your preview, so you can practise there.

**Reactions** (hold about half a second; the smile about a second):

| Gesture | Sends in Meet | Animation in your video |
|---|---|---|
| 👍 Thumbs up | 👍 | A big 👍 springs up over your hand, small ones float up |
| 👎 Thumbs down | 👎 | A 👎 drops in from the top and bounces |
| ✌️ Victory | 🎉 | ✌️ plus confetti from both corners |
| 🫶 Heart hands (thumbs together below, index fingers together above) | 💖 | Hearts float up |
| 👌 Perfect (thumb and index touching, other fingers straight) | Nothing (Meet's bar has no 👌) | 👌 with sparkles |
| 🤟 Rock on (thumb, index and pinky out; middle and ring fingers down) | 👏 | 🤟 plus 👏 bursting outward |
| 😁 Big smile with teeth showing | 😂 | 😂 and 🤣 float up |

The smile needs a wide smile with the upper lip raised, so a closed-mouth smile or talking doesn't count. It
can fire at most once every 10 seconds.

**Meet controls** (hold for a full second):

| Gesture | Does |
|---|---|
| ✊ Fist raised to face height | Mutes or unmutes your microphone. A note at the top of Meet says which, every time. |
| ✋ One open hand raised to eye level or higher | Raises your hand in Meet. It never lowers it, because Meet can also raise your hand by itself. |

A fist lower than your chin (resting on the desk, around a mug) is ignored.

The toolbar popup has four switches: on/off, **Send Meet reaction**, **Animate my video** and **Meet controls**. It
also shows whether the Meet tab is connected, whether the camera is on, and the last gesture seen.

## Bookmark version

For computers where extensions or developer mode are blocked. It's the same detection and animations,
started from a bookmark instead of installed.

1. Open [geekofycoder.github.io/meet-gesture-reactions](https://geekofycoder.github.io/meet-gesture-reactions/) and
   drag the **Gesture Reactions** button to your bookmarks bar (once).
2. In each meeting, click the bookmark. A small panel appears at the top left of Meet, with the same switches
   as the extension's popup. Drag its title bar to move it anywhere (or focus it and use the arrow keys); it
   remembers the spot. Click the title bar to collapse it.
3. Turn your camera off and on once with Meet's camera button. The bookmark starts after Meet has already
   opened the camera, so this lets it see the camera.
4. Hold a gesture for half a second.

If you added the bookmark before 3 December 2026, delete it and drag the button again: Meet blocks the
first version's way of loading.

Differences from the extension:

- Click the bookmark again after every page reload or new meeting.
- The code and the 27 MB of models download from GitHub Pages (the browser caches them after the first time), so
  the office network has to allow `geekofycoder.github.io`. Meet only runs scripts from Google's servers, so the
  bookmark downloads its code as text and runs it from a local `blob:` address. Detection still runs on your
  computer.
- The code runs inside Meet's own page, so only MediaPipe's statistics address (`odml.pa.googleapis.com`) is
  blocked, rather than all network access as in the extension.
- Settings are saved in the browser's storage for meet.google.com.

If IT disabled developer mode on purpose, check with them before using the bookmark: it runs this code inside
Meet, the same as an extension would.

## How it works

```
camera ─▶ page/camera.js (runs inside Meet's page)
            ├─ every frame ─▶ Meet  (emojis drawn on the frame while an animation plays)
            └─ up to 10 small frames a second ─▶ content/content.js (extension's own sandbox)
                                               ├─ MediaPipe gesture model ─▶ gesture held 0.5 s?
                                               ├─ "play 👍 animation" ─▶ page/camera.js
                                               └─ clicks 👍 in Meet's reaction bar
```

- `page/camera.js` wraps the browser's camera call (`getUserMedia`) before Meet's code loads. Meet then gets
  the extension's copy of your camera track. Frames pass straight through unless an animation is playing.
- `content/core.js` runs the model (in the extension's isolated world, or in Meet's page for the bookmarklet). Meet's security policy blocks the
  way MediaPipe normally loads itself, so the extension loads MediaPipe's WebAssembly directly.
- `content/meet.js` finds Meet's reaction buttons by their emoji (`aria-label="👍"`), which doesn't change
  with Meet's language. If the reaction bar is closed, it opens it, clicks, and closes it again.
- `content/gestures.js` turns the models' output into gestures. The hand model recognises 👍 👎 ✌️ 🤟 ✊ ✋ by
  itself; 👌 and 🫶 are worked out from the positions of the finger joints. The face model scores expressions
  (smile, upper lip raised), which is how 😁 is detected. It runs on every other frame to keep the load down.
- `content/meet.js` also presses Meet's microphone and raise-hand buttons for the controls.

## Privacy

- Video frames are processed in the browser tab and never leave your computer except as your normal Meet video.
- The face model only measures expressions (how much you smile); no face image or measurement is stored or sent.
- MediaPipe 1.x normally sends usage statistics (timings, not images) to `odml.pa.googleapis.com` once a
  minute, using `fetch`. The extension replaces `fetch` inside its own scripts (never Meet's) with a version
  that only reaches the extension's bundled files, so those statistics are never sent. MediaPipe loads its
  model and code through the same `fetch`, which is how this was checked.
- The extension can only run on `meet.google.com`. It stores just the three switch settings.

## If something goes wrong

- **Popup says "Reload this Meet tab"**: the tab was open before the extension was installed. Reload it.
- **Popup says "Waiting for your camera" while your camera is on**: the camera was turned on while the
  extension was off. Turn the camera off and on in Meet.
- **"Couldn't find Meet's reaction button"**: reactions may be turned off for this call by the host or your
  admin, or Meet has changed its layout. Open the reaction bar yourself (smiley button) and leave it open.
- **Gestures fire by accident**: turn off **Send Meet reaction** and keep only the animations, or turn the
  extension off from the popup.
- **Two animations at once on a Mac**: macOS has its own gesture reactions (Control Center → Video Effects →
  Reactions). Turn one of them off.
- Meet's background blur and virtual backgrounds work on top of this video, so they may blur or hide
  emojis drawn over the background area.

## Limits

- Chrome and Chromium-based browsers on desktop only (it needs MediaStreamTrackProcessor). Not Firefox,
  Safari or the Meet mobile app.
- Tested against a local copy of Meet's reaction bar under Meet's real security headers, not in a live
  Meet call. Meet's markup changes without notice, so the reaction click is the part most likely to need a fix.

## Files

| Path | What it is |
|---|---|
| `manifest.json` | Extension manifest (Manifest V3) |
| `page/camera.js` | Camera wrapper and animations; runs inside Meet's page |
| `content/core.js` | Loads the model, runs detection, sends reactions, on-page notices (shared with the bookmarklet) |
| `content/content.js` | Extension only: network block, Chrome settings, popup status |
| `content/gestures.js` | Gesture rules, the half-second hold and the repeat limits |
| `content/meet.js` | Finds and clicks Meet's reaction buttons |
| `shared/gestures.js` | The gesture table, shared by the popup and the content scripts |
| `popup/` | The toolbar popup |
| `vendor/` | MediaPipe 1.2.3 (Apache 2.0) and the hand-gesture and face models (about 27 MB) |
| `index.html` | The bookmarklet install page (served by GitHub Pages) |
| `bookmarklet/main.js` | Bookmarklet only: the in-Meet panel, settings, start-up |
| `bookmarklet/gesture-reactions.js` | The bundle the bookmark loads (built, don't edit) |
| `scripts/build-bookmarklet.sh` | Rebuilds the bookmarklet bundle |
| `scripts/package.sh` | Builds the release zip in `dist/` |
| `scripts/update-vendor.sh` | Re-downloads MediaPipe and the model |

## Making a release

1. Raise `version` in `manifest.json`.
2. Run `scripts/build-bookmarklet.sh` and commit the rebuilt bundle. GitHub Pages serves it from `main`, so
   bookmark users get it within about 10 minutes of the push.
3. Run `scripts/package.sh`. It writes `dist/meet-gesture-reactions-v<version>.zip`.
4. Create a GitHub release tagged `v<version>` and attach that zip.

## License

MIT, see [`LICENSE`](LICENSE). The bundled MediaPipe files are Google's, under Apache 2.0; see
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
