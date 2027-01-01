# Ember Module API Reference

Use this file to build a web application that runs in Ember's Module tab. Use participant-side local rendering as the default for new multiplayer games. This file covers local controls, anonymous multiplayer, invitations, state synchronization, optional screen streaming, input and chat. It assumes no access to the Ember repository.

## Instructions for a coding assistant

Ask what the user wants participants to see and control if it is unclear. Explain the result in the user's language. Deliver runnable files, the folder structure, deployment steps, and a two-device test. Preserve existing single-player behavior when integrating an existing project.

- For an ordinary embedded website, provide an embeddable URL. No SDK is required.
- Ember-managed input is optional. The game selects its input provider independently of Ember networking. Keep the game's own keyboard, gamepad and touch controls available during discovery and whenever Ember input is unavailable or not selected. An iframe can belong to any website. Test a real SDK handshake and input capability before enabling Ember mappings. Never disable input solely because `window.parent !== window` or because the game is disconnected from Ember. Use one mapping provider per physical input source to avoid duplicate actions. This choice does not replace the game-owned on-screen touch controls.
- **Keep mobile on-screen controls game-owned.** A display virtual D-pad, joystick or touch button dispatches logical game actions directly inside the module. It never goes through Ember key mappings, keyboard-code translation or a second Ember-specific virtual pad. Ember mappings cover physical keyboards and physical gamepads, including those attached to a mobile device. Mobile touch controls may coexist with those mappings. Do not set `inputSettings:false` merely because the game offers touch controls.
- **Prefer parent device services.** After connecting to Ember, use `api.capabilities()` and the documented parent APIs for sensors and other device features. An HTTP LAN module can use its HTTPS parent; do not gate these calls on the child’s `window.isSecureContext`. HTTP frame loading and browser permissions must still be allowed. See **Parent-page device services**.
- **Reuse Ember’s chat and fullscreen interface.** Ember already provides a chat button, composer, history overlay and a fullscreen button around the module. When Ember chat is enabled, do not build a second chat panel, duplicate message list or another default chat/fullscreen toolbar inside the game. Implement the chat event/transport integration and publish into Ember’s existing UI. See **Ember-provided interface** below. On PC, recommend **Enter to open the existing Ember chat** as the default; forward Enter from a focused game iframe via `api.chat.open()` rather than creating another chat UI.
- Give every declared action a short, player-facing `descriptor.controls[].label`. Follow **Writing input settings labels** below.
- Default to participant-side local rendering for new multiplayer games, including 3D games. The host maintains authoritative state and each participant loads the game page and renders locally. Create invitations with `open-local`, connect guests with `join`, and implement WebRTC data channels for inputs, snapshots and game events. Use interpolation and input prediction where appropriate. Ember provides signaling, invitations, chat and input settings.
- Propose screen-streaming Remote Play when the user explicitly requests it, when only the host can run the program or assets, or when adapting a host-only emulator or application whose state cannot reasonably be synchronized. Explain host render/encode load, participant bandwidth and video quality before choosing it. Low participant hardware capacity can justify streaming after discussing those tradeoffs. Use `open` and the built-in receiver for this mode.
- Use the SDK and exact message shapes below. Do not invent REST endpoints, require Ember account credentials, or connect directly to a game site's WebSocket. The module has no general access to Ember files, accounts or databases.
- If the user only supplied this Markdown, obtain the matching `remote-play-sdk.js` via the SDK download next to this reference in Ember. If you cannot retrieve it, explain where to place that one file. Never substitute a mock SDK for the integration.

## Choosing the multiplayer mode

| Goal | Default implementation |
| --- | --- |
| New browser game with participating players | Local rendering using `open-local` and `join` |
| 3D game with separate player cameras | Local rendering with host-authoritative state |
| Shared board or turn-based game | Local rendering with synchronized actions and state |
| Explicit request to share the host screen | Screen-streaming Remote Play using `open` |
| Host-only emulator or application | Consider screen streaming and explain its costs |

For local rendering, size each participant's canvas for its own viewport and device capabilities. The 640×360 / 360×640 limits below belong to Ember's streamed-video receiver. Choose local rendering resolution and quality in the game. Distribute assets through the game deployment and exchange game data through the room. Account for download size and participant CPU/GPU capacity.

Use **Local rendering participants** as the implementation path for a new multiplayer project. The **Runnable example** demonstrates the optional streaming mode and must be selected deliberately. Include a participant entry page, late-join state initialization, disconnect cleanup, input settings and chat integration in the local-rendering deliverable.

## Installation and launch

Copy the JavaScript SDK next to `index.html` and import it as an ES module. The file is also served relative to the Ember app base (for example `/pwa/remote-play-sdk.js` on a bundled server). Bundle a local copy with your project. Serve the directory over HTTPS or loopback. Allow the Ember page to embed the module in an iframe and preserve relative asset paths.

1. Open Ember, connect to a Remote Play v1 server for multiplayer and select Modules.
2. Enter the deployed module URL. To construct a direct launch link, use the following pattern with the actual app base and module URL.
3. Create a room from the module. Display the returned invitation for a second device. The launch URL and guest invitation have different purposes.

```js
const launch = new URL("https://ember.example/pwa/");
launch.searchParams.set("module", "https://games.example/demo/");
launch.searchParams.set("server", "https://server.example"); // optional
console.log(launch.href);
```

## SDK methods

`import { connectEmberModule } from "./remote-play-sdk.js"`. Call `await connectEmberModule(timeoutMs = 8000)` once per loaded module page. It establishes a dedicated MessagePort with the parent. A standalone tab has no parent bridge. Keep the game’s own controls active there. In an iframe, attempt the SDK handshake without blocking local play. A timeout or rejection means Ember integration is unavailable in that context.

| Call | Result and purpose |
| --- | --- |
| `api.onEvent(handler)` | Returns an unsubscribe function. Register before describe and open. |
| `api.request("describe", {descriptor})` | Resolves to `{features:{inputSettings:true}}`. Registers local controls and publishes saved mappings. |
| `api.request("open-local", {roomId, descriptor, url})` | Creates a local-rendering room with an absolute participant URL and returns an invitation. Preferred for new games. |
| `api.request("join")` | Joins the local-rendering invitation from its participant page. |
| `api.request("open", {roomId, descriptor})` | Creates a screen-streaming room and returns the host session below. Replaces any existing room. Serialize calls. |
| `api.request("configuration")` | Resolves to `{iceServers}`. An empty list is valid. |
| `api.send(peerId, data)` | Posts a JSON-compatible payload. Returns false if disposed. True means posted to the bridge, without delivery confirmation. Host may use `"*"` for common messages. |
| `api.request("send", {to, data})` | Resolves to the signaling channel's boolean queue result. |
| `await api.input.get()` | Returns `{buttons: string[], axes: string[], config: {keys, pads, axes, padIndex}}` for the host. Equivalent to `api.request("input:get")`. |
| `await api.input.open()` | Opens Ember's host input settings and resolves to true immediately upon opening. Equivalent to `api.request("input:open")`. Listen for `input-settings` to detect closing. |
| `await api.capabilities()` | Returns parent-page context and API availability hints; no room/server required. Equivalent to `api.request("capabilities")`. These are not permission grants or proof of sensor hardware. |
| `await api.sensors.start({orientation:true, motion:true})` | Requests parent-collected tilt and/or acceleration/rotation-rate events. Either flag alone is valid; no room/server required. |
| `await api.sensors.stop()` | Stops both parent sensor streams and dismisses their permission prompt. |
| `await api.qr.svg(content, options?)` | Returns QR SVG markup generated by Ember. No QR package or server connection is needed in the module. Equivalent to `api.request("qr:svg", {content, ...options})`. |
| `await api.toast.show(message, options?)` | Shows or updates this module’s single Ember toast; resolves to true. No caller-supplied ID. |
| `await api.toast.remove()` | Dismisses this module’s toast; resolves to whether one existed. |
| `await api.notify(title, {body}?)` | Uses Ember’s notification pipeline and preferences, including history and toast fallback. No force, ID or tag options. |
| `await api.screen.keepAwake(enabled)` | Sets this module’s keep-screen-awake preference. Returns `{enabled, supported}`; no server or room is required. Equivalent to `api.request("screen:keep-awake", {enabled})`. |
| `await api.vibrate(pattern)` | Requests parent-device vibration: a duration in milliseconds or alternating vibration/pause durations. Returns a boolean. No server or room is required. Equivalent to `api.request("vibrate", {pattern})`. |
| `api.chat.open()` | Opens Ember’s existing shared composer when enabled. Do not create a second input panel. |
| `api.chat.publish(message)` | Displays one record in the host overlay. Forward separately to guests. |
| `api.request("view:navigate", {url})` | Open an absolute HTTP(S) URL in a fresh Ember module frame. Credentials in URLs are rejected. |
| `api.request("view:back")` | Return to the previous module in this navigation stack. |
| `api.request("view:home")` | Return to the initially registered module and clear the stack. |
| `api.request("view:enter-fullscreen")` | Enters fullscreen from a user gesture. |
| `api.request("view:fullscreen")` | Toggles fullscreen from a user gesture. |
| `api.request("view:require-isolation")` | Returns true if Ember is already isolated. Otherwise returns false and requests a same-tab reload unless isolation was already attempted. |
| `api.request("close")` | Leaves the room, retaining the module session and offline controls. |
| `api.dispose()` | Closes the port, clears listeners and rejects pending calls. Use on final unload. |

Requests reject on error or timeout (20 seconds for open, 12 seconds otherwise). Report the error and allow retry. On a failed open, close the partial room before retrying. A timeout alone does not cancel parent work.

### Launching games from a portal

Connect the portal once on load. On a game link click, prevent the default navigation when connected and call `api.request("view:navigate", {url: link.href})`. When the portal runs standalone, keep the ordinary link. Direct iframe navigation to a different origin leaves the original frame source in place and can break both gamepad access and the SDK handshake.

Ember retains the registered portal and server selection. Each destination starts a new SDK session. Save before navigation because the old frame, room and port are destroyed. Do not depend on the old page receiving the response during unload. A request to the current URL or a return without history yields false. Back and home reload the destination from its URL. The stack is in memory.

## Parent-page device services

**Prefer Ember's parent API when a connected Ember module needs a device capability that is restricted in its own iframe.** A module loaded from HTTP on a private network may still use these services when its parent Ember page runs in a secure context. Do not disable Ember services solely because the module's own `window.isSecureContext` is false. Connect first, query the parent, then handle each request's result.

```js
const api = await connectEmberModule();
const capabilities = await api.capabilities();
if (capabilities.sensors.motion) {
  api.onEvent(event => {
    if (event.type === "sensor-motion") updateMotion(event.acceleration, event.rotationRate);
  });
  await api.sensors.start({motion: true});
  // Ember shows its sensor permission button; the player authorizes in the parent.
}
```

`api.capabilities()` returns `{parentSecureContext, sensors:{orientation, motion}, screenWakeLock, vibration, notifications, fullscreen}`. Booleans indicate parent API exposure/context checks, not permission, hardware availability or a guarantee that an operation succeeds. Catch rejection if an older SDK/Ember does not provide this additive API v1 operation. Never treat an unrecognized capability as permission granted.

| Service | Runs in Ember | Module receives |
| --- | --- | --- |
| Tilt and motion | Sensor permission UI and browser event subscriptions | `sensor-status`, `sensor-orientation`, `sensor-motion` via MessagePort |
| Screen wake lock | Shared parent Wake Lock management | `{enabled, supported}` from `api.screen.keepAwake()` |
| Vibration | Parent `navigator.vibrate` | Boolean from `api.vibrate()` |
| Notifications | Ember preferences, history and supported system notifications | Result of `api.notify()`; existing fallback behavior remains |
| Fullscreen | Parent fullscreen target and Ember overlays | Result of `view:enter-fullscreen` / `view:fullscreen` |

No server forwards these device readings. No room, account or Ember-managed input mapping is required for device services. Subscriptions and holds belong to the requesting frame and are cleaned up when it leaves or closes; resume according to each API's lifecycle rules. A game running standalone or inside an unrelated iframe must continue using its own supported device controls/fallbacks when the Ember handshake is unavailable.

**The HTTP iframe must first be allowed to load.** Parent services do not disable mixed-content blocking or grant local-network access. Browser-specific LAN permission may allow an HTTP module, but browser settings and hosting policies still decide this. Neither iframe `allow` nor MessagePort makes the child a secure context. HTTPS-dependent operations still require the parent to be secure; browser permission, visibility, user activation and platform restrictions remain in force. A parent button is provided for sensor authorization; asynchronous API requests do not universally carry a user gesture. This bridge only exposes the documented operations, not arbitrary `navigator` methods, camera/microphone capture, clipboard or arbitrary HTTP proxying. Do not claim unsupported APIs work through Ember.

## Ember-provided interface

The Module tab and local-rendering participant component already provide shared UI outside the game iframe. Choose that UI by default when integrating an Ember module:

| Feature | Provided by Ember | Module responsibility |
| --- | --- | --- |
| Shared chat | Chat button, message composer, send/history controls, received-message overlay and participation notices. Available after successfully opening/joining a room with `descriptor.chat: true`. | Enable chat in the room descriptor, handle `chat-send` and `chat-focus`, validate/relay messages and call `api.chat.publish()` for received records. Do not render the same chat a second time. |
| Fullscreen | A fullscreen toggle around the module, subject to browser support. | Reuse it; a second default fullscreen button is unnecessary. If a game-specific menu must offer the action, delegate to `api.request("view:fullscreen")` or `api.request("view:enter-fullscreen")` from the user action. |

`api.chat.open()` opens Ember's existing composer; it does not request a game-owned chat form. `api.chat.publish(record)` displays a record in the existing Ember overlay; it is not an instruction to create another message list. Chat being provided as UI does **not** mean game chat transport is automatic: implement the relay described in **Chat and names**. Local rendering uses the same UI ownership as screen streaming even though the game renders inside the iframe rather than into a shared video.

When using Ember chat, hide any equivalent standalone-game chat panel and button while that integration is active. Do not instantiate fallback chat merely because room setup is still pending; enable the declared room chat and await `open`, `open-local` or `join`. If intentionally implementing a different, game-owned chat experience, opt out with `descriptor.chat: false` instead of displaying both interfaces. Preserve an appropriate standalone/other-site fallback when the Ember handshake is unavailable; iframe detection alone does not prove Ember is present.

### PC: Enter opens chat by default

Recommend **Enter to open chat** as the default desktop shortcut whenever the room's Ember chat is active. The chat button remains an alternative. Enter inside a focused game iframe does not bubble to Ember's parent window, so the module should handle that key in its own window and call the existing connection's `api.chat.open()`. Ember already handles Enter when focus is in its own page; do not forward synthetic keyboard events to the parent or add a second composer.

- Enable this route only after a successful `open`, `open-local` or `join` with `descriptor.chat: true`. Do not intercept Enter while the room is still connecting or chat is unavailable.
- Handle an unmodified Enter only when no input, textarea, select, editable region or textbox is focused. Ignore IME composition, repeated keydown events and events already handled by another control.
- Consume the handled Enter once with `preventDefault()` and stop further game handling so it cannot also start a game, confirm a menu or trigger another action. Register one handler and remove it when the module is torn down.
- Do not request chat again while opening or while `chat-focus.open` is true. While the composer has focus, leave Enter submission to Ember and suspend local game input. Restore gameplay when `chat-focus` closes; do not immediately reopen the composer on that same key press.

Use Ember’s fullscreen API rather than calling `requestFullscreen()` on only the game canvas or iframe by default: page fullscreen keeps Ember's chat and other overlays in view. Pause/release local game controls while `chat-focus` is open and restore them when it closes. Mobile game-owned virtual controls remain the game's responsibility; they are not replaced by this shared chat/fullscreen toolbar.

## Descriptor and room result

```ts
type RemoteDescriptor = {
  version: 1;
  id: string;                       // stable nonempty app ID for saved bindings
  title: string;
  controls: {id: string; label: string; binding?: string}[]; // at most 32
  layout?: "buttons" | "classic" | "dual-stick"; // streaming receiver pad only; not module touch UI
  inputSettings?: boolean;          // Ember physical keyboard/gamepad mappings
  inputDefaults?: {keys?: Record<string,string>; pads?: Record<string,number>; axes?: Record<string,number>};
  chat?: boolean;
  display?: {
    mode: "fixed" | "adaptive";
    scaling?: "fit" | "integer";
    pixelated?: boolean;
  };
};

type HostRoom = {
  type: "rp:joined";
  roomId: string;                   // exactly 12 lowercase hexadecimal characters
  hostId: string;
  peerId: string;
  role: "host";
  playerNumber: number;             // host is 1
  name?: string;
  descriptor: RemoteDescriptor;
  features: {chat: boolean; inputSettings: boolean};
  context: {version: 1; serverOrigin: string; signalingPath: string};
  rtcConfiguration: {iceServers: RTCIceServer[]};
  joinUrls: string[];
};
```

Use a new random room ID for each room. Show `room.joinUrls[0]` unchanged as a link or encode that exact string into a QR code. Keep credentials out of the descriptor and URL. The descriptor is distributed to participants. The invitation may use a different public address than `context.serverOrigin`.

## Runnable example

**Optional screen-streaming example.** For a new multiplayer game, implement the local-rendering flow described in **Local rendering participants**.

Save this as `index.html` next to `remote-play-sdk.js`. This video-only example shares one scene with all guests. The host can click the canvas or use the current keyboard or gamepad mapping for action A. Guests use their own A mapping. Try changing the host mapping via Controls before inviting anyone.

```html
<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Shared colors</title>
<canvas tabindex="0" width="640" height="360" style="width:100%;max-width:640px;display:block"></canvas>
<button id="controls" disabled>Controls</button>
<span id="hint"></span>
<button id="start" disabled>Invite</button>
<button id="end" disabled>Close room</button>
<input id="invite" readonly aria-label="Guest link" placeholder="Copy guest link">
<output></output>
<script type="module">
import { connectEmberModule } from "./remote-play-sdk.js";
const canvas = document.querySelector("canvas");
const ctx = canvas.getContext("2d");
const controls = document.querySelector("#controls");
const hint = document.querySelector("#hint");
const start = document.querySelector("#start");
const end = document.querySelector("#end");
const invite = document.querySelector("#invite");
const status = document.querySelector("output");
const descriptor = {
  version: 1, id: "shared-colors", title: "Shared colors",
  inputSettings: true,
  controls: [{id: "a", label: "Change color"}],
  display: {mode: "fixed", scaling: "fit", pixelated: false}
};
let hue = 210;
function paint() {
  ctx.fillStyle = "hsl(" + hue + " 65% 38%)";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "white";
  ctx.font = "28px sans-serif";
  ctx.fillText("Press A to change color", 130, 180);
}
function changeColor() { hue = (hue + 55) % 360; paint(); }
canvas.onclick = changeColor;
paint();

let api, room, stream, timer, serial = 0;
const peers = new Map();
const waiting = new Set();
function remove(id) {
  waiting.delete(id);
  const p = peers.get(id);
  peers.delete(id);
  p?.pc.close();
}
function cleanup() {
  for (const id of peers.keys()) remove(id);
  waiting.clear();
  clearInterval(timer);
  stream?.getTracks().forEach(t => t.stop());
  stream = room = undefined;
  invite.value = "";
  end.disabled = true;
}
async function closeRoom() {
  cleanup();
  try { await api.request("close"); }
  catch (err) { status.value = err.message; }
  finally { start.disabled = false; }
}
function add(id) {
  if (!room) { waiting.add(id); return; }
  if (peers.has(id)) return;
  const used = new Set(Array.from(peers.values(), p => p.slot));
  let slot = 1;
  while (used.has(slot)) slot++;
  const pc = new RTCPeerConnection(room.rtcConfiguration);
  const generation = ++serial;
  const p = {pc, generation, slot, ice: [], queue: Promise.resolve()};
  peers.set(id, p);
  const signal = signal => {
    if (peers.get(id) === p) api.send(id, {type:"signal", generation, signal});
  };
  api.send(id, {type:"joined", playerId:slot, generation,
    rtcConfiguration:room.rtcConfiguration});
  pc.onicecandidate = e => {
    if (e.candidate) signal({type:"ice", candidate:e.candidate.toJSON()});
  };
  pc.addTransceiver(stream.getVideoTracks()[0], {direction:"sendonly", streams:[stream]});
  const input = pc.createDataChannel("input", {ordered:false, maxRetransmits:0});
  input.onmessage = e => {
    let m;
    try { m = JSON.parse(e.data); } catch { return; }
    if (peers.get(id) === p && m?.type === "press" && m.button === "a") changeColor();
  };
  p.offer = async () => {
    await pc.setLocalDescription(await pc.createOffer());
    signal({type:"offer", sdp:pc.localDescription.sdp});
  };
  p.fail = err => {
    if (peers.get(id) !== p) return;
    status.value = err.message;
    remove(id);
  };
  p.queue = p.offer().catch(p.fail);
}
// Only "a" is a game decision. Physical controls come from Ember.
let config, settingsOpen = false, chatOpen = false;
let heldPads = new Set();
function localEnabled() {
  return config && !settingsOpen && !chatOpen && document.hasFocus() && !document.hidden;
}
function applyConfig(next) {
  config = next;
  hint.textContent = "A · " + config.keys.a + " / Pad " + config.pads.a;
}
controls.onclick = async () => {
  try { await api.input.open(); }
  catch (err) { status.value = err.message; }
};
window.addEventListener("keydown", e => {
  if (!localEnabled() || e.defaultPrevented || e.isComposing || e.code !== config.keys.a) return;
  if (e.target.closest?.("input, textarea, select, button, [contenteditable]")) return;
  e.preventDefault();
  if (!e.repeat) changeColor();
});
function pollPads() {
  requestAnimationFrame(pollPads);
  if (!config) return;
  let pads;
  try { pads = navigator.getGamepads?.() ?? []; } catch { return; }
  const down = new Set();
  for (const pad of pads) {
    if (!pad || (config.padIndex !== -1 && pad.index !== config.padIndex)) continue;
    if (!pad.buttons[config.pads.a]?.pressed) continue;
    down.add(pad.index);
    if (localEnabled() && !heldPads.has(pad.index)) changeColor();
  }
  heldPads = down;
}
function receive(e) {
  if (e.type === "input-configuration") applyConfig(e.config);
  if (e.type === "input-settings") {
    settingsOpen = e.open;
    if (!settingsOpen) canvas.focus({preventScroll:true});
  }
  if (e.type === "chat-focus") chatOpen = e.open;
  if (e.type === "rp:peer-left") remove(e.peerId);
  if (e.type === "rp:closed") { cleanup(); start.disabled = false; }
  if (e.type === "rp:error") status.value = e.message;
  if (e.type === "configuration" && room) {
    room.rtcConfiguration = e.rtcConfiguration;
    for (const [id,p] of peers) {
      p.queue = p.queue.then(async () => {
        if (peers.get(id) !== p) return;
        p.pc.setConfiguration(e.rtcConfiguration);
        api.send(id, {type:"rtc-settings", rtcConfiguration:e.rtcConfiguration});
        p.pc.restartIce();
        if (p.pc.signalingState === "stable") await p.offer();
      }).catch(p.fail);
    }
  }
  if (e.type !== "rp:data") return;
  const m = e.data;
  if (m?.type === "join") { add(e.from); return; }
  const p = peers.get(e.from);
  if (!p || m?.type !== "signal" || m.generation !== p.generation) return;
  p.queue = p.queue.then(async () => {
    const s = m.signal;
    if (s?.type === "answer") {
      await p.pc.setRemoteDescription({type:"answer", sdp:s.sdp});
      for (const candidate of p.ice.splice(0)) await p.pc.addIceCandidate(candidate);
    } else if (s?.type === "ice" && s.candidate) {
      if (p.pc.remoteDescription) await p.pc.addIceCandidate(s.candidate);
      else p.ice.push(s.candidate);
    }
  }).catch(p.fail);
}
end.onclick = closeRoom;
start.onclick = async () => {
  start.disabled = true;
  status.value = "";
  try {
    const roomId = Array.from(crypto.getRandomValues(new Uint8Array(6)),
      b => b.toString(16).padStart(2, "0")).join("");
    stream = canvas.captureStream(30);
    timer = setInterval(paint, 100); // keep a static lobby visible to late joiners
    room = await api.request("open", {roomId, descriptor});
    invite.value = room.joinUrls[0];
    end.disabled = false;
    for (const id of waiting) add(id);
    waiting.clear();
  } catch (err) { status.value = err.message; await closeRoom(); }
};
try {
  api = await connectEmberModule();
  api.onEvent(receive);
  await api.request("describe", {descriptor});
  const input = await api.input.get();
  if (!input.buttons.includes("a")) throw Error("Action A unavailable");
  applyConfig(input.config);
  controls.disabled = false;
  pollPads();
  start.disabled = false;
} catch (err) { status.value = err.message; }
window.addEventListener("pagehide", e => {
  if (!e.persisted) { cleanup(); api?.dispose(); }
});
</script>
</html>
```

## Event reference

Read `event.type` in the SDK callback. A server event and its nested application message are different layers.

| Event | Fields and handling |
| --- | --- |
| `rp:joined` | Server registration. Use the resolved open result for the full bridge context. |
| `rp:peer-joined` | `peerId`. Wait for the receiver's nested join before offering media. |
| `rp:peer-left` | `peerId`. Release the slot, held controls and peer connection once. |
| `rp:participant-joined`, `rp:participant-left`, `rp:participant-name` | `peerId, role, playerNumber, name?`. Roster updates may include self. Missing name on a profile update clears the old name. |
| `rp:data` | `from` is the sending peer ID. Read `data.type` for the receiver message. |
| `rp:error` | `message` such as `room-exists`, `room-not-found` or `invalid-descriptor`. |
| `rp:closed` | Optional `reason`. Release all room resources even if a departure was already handled. |
| `configuration` | `rtcConfiguration`. Update peers, forward settings and negotiate an ICE restart. |
| `input-configuration` | `config` contains `keys, pads, axes, padIndex`. |
| `input-settings`, `chat-focus` | `open` boolean. Release held local actions and suppress new ones while either overlay is open. |
| `chat-send` | Host text submission with `text` and optional `name`. |

## Receiver and media protocol

1. The receiver sends `{type:"join", viewport?:{width,height,pixelRatio}}`. Use the outer `event.from` to identify the guest. Queue early joins until open resolves. Give each peer a separate RTCPeerConnection and a fresh generation. Keep slot zero for the host.
2. Send `{type:"joined", playerId, generation, rtcConfiguration}` before offering. The receiver labels the slot as P followed by playerId + 1. Server playerNumber is one-based and independent of the game slot.
3. Send `{type:"signal",generation,signal:{type:"offer",sdp}}`. Accept nested `{type:"answer",sdp}` and exchange `{type:"ice",candidate}` under the same envelope. The receiver also sends `to:0` inside its envelope. Reject stale generations. Queue early ICE until remote description is set. Serialize renegotiations and defer an ICE restart received during an outstanding offer until stable.
4. Attach video and optional audio before the offer. For sound, connect the game's master mix to an AudioContext MediaStreamDestination and add its audio track to each connection. Keep local playback connected separately. A canvas captures pixels only. Do not request a guest microphone or camera. Paint the lobby before waiting for readiness.
5. Create an input data channel with `{ordered:false,maxRetransmits:0}`. Parse JSON strings, validate controls, and track held state per peer and source. Expect `{type:"press",button,source}`, `{type:"release",button,source}`, `{type:"releaseAll"}` or `{type:"axis",axis,value,source}`. Clamp axes to [-1,1]. Clear held state on disconnect. Use a separate confirmation mechanism for actions requiring reliable delivery.
6. Signaling metadata arrives as `{type:"remote-control",control:{type,...}}`. Recognize `viewer-ready`, `language {language}`, `viewport {width,height,pixelRatio}` and `pointer {x,y}` normalized to the displayed picture. Readiness requires user entry, a decoded frame, a connected peer and an open data channel. A host may end a guest session with `{type:"room-closed",reason}` or `{type:"error",message}`.

Use `{type:"rtc-settings",rtcConfiguration}` to update receiver ICE. Honor an empty ICE list. Never send media over the signaling socket. Close individual peers on departure and stop shared tracks only when the whole room ends.

## Controls and display

Call `api.input.get()` to discover all supported IDs, including controls the game has not declared. Before `describe`, the local defaults are scoped to the module URL. Call it again after `describe` for the saved game-specific mapping. The following defaults are for reference only. Always render hints and read physical inputs from the latest config.

| Action ID | Default keyboard code | Default gamepad |
| --- | --- | --- |
| `up` | `ArrowUp` | Button 12 |
| `down` | `ArrowDown` | Button 13 |
| `left` | `ArrowLeft` | Button 14 |
| `right` | `ArrowRight` | Button 15 |
| `a` | `KeyZ` | Button 0 |
| `b` | `KeyX` | Button 1 |
| `x` | `KeyC` | Button 2 |
| `y` | `KeyV` | Button 3 |
| `l1` | `KeyQ` | Button 4 |
| `r1` | `KeyE` | Button 5 |
| `l2` | `Digit1` | Button 6 |
| `r2` | `Digit3` | Button 7 |
| `start` | `Space` | Button 9 |
| `select` | `ShiftRight` | Button 8 |
| `l3` | `KeyF` | Button 10 |
| `r3` | `KeyG` | Button 11 |
| `leftX` | — | Axis 0 |
| `leftY` | — | Axis 1 |
| `rightX` | — | Axis 2 |
| `rightY` | — | Axis 3 |

Declare only supported control IDs. Buttons are `up down left right a b x y l1 r1 l2 r2 start select l3 r3`. Axes are `leftX leftY rightX rightY`. Optional `binding` overrides the button string sent by guests. For example, `{id:"a",label:"Jump",binding:"jump"}` emits button `jump` while the local key map still uses `a`.

### Physical devices and on-screen touch controls

Treat physical bindings and the game's display controls as separate input sources:

| Input source | Owner and dispatch path |
| --- | --- |
| Physical keyboard or physical gamepad with Ember mappings selected and available | Read the latest Ember `config.keys`, `config.pads` and `config.axes`, then dispatch logical game actions. Use this path on PC and for physical devices attached to mobile. |
| Mobile on-screen D-pad, virtual joystick or touch button in the module | The module owns the layout, required buttons, hit testing and pointer/touch handling. Dispatch logical game actions directly, independently of Ember mappings. |
| Optional remapping/customization of the game's display controls | Implement and persist it entirely in the module. `api.input.open()` configures physical bindings, not the game's virtual pad. |

For example, touching the game's **Jump** button dispatches the game's jump action directly. It must not synthesize `KeyZ`, look up `config.keys.a`, send the touch back to Ember for remapping, or create a separate “Ember mode” virtual pad. Use the same game-owned touch UI when standalone, embedded in Ember, embedded elsewhere, hosting or participating through local rendering. Networked actions still travel through the game's normal multiplayer data channel; bypassing Ember **input mapping** does not bypass Ember signaling or room membership.

Physical Ember bindings and direct touch actions feed the same game action layer. Deduplicate each input event and track held state per source when necessary so releasing a touch does not cancel a physical key still being held. Release touch actions on pointer cancellation, lost capture, blur and chat/settings focus. Do not hide the game's mobile controls just because the Ember bridge is connected.

The built-in **screen-streaming receiver** is a separate case: it receives a video rather than running the participant's game page, and may provide Ember's receiver-side virtual pad. That receiver facility is not an instruction to add an Ember-specific virtual pad to a module or local-rendering participant page.

### Selecting the input provider

The game owns the choice between its built-in physical bindings and Ember-managed physical mappings. Its on-screen touch controls remain a separate, game-owned path. Choose from the game's supported actions, available devices and the player's preference. Server connectivity, being embedded and input-provider selection are separate states.

1. Start with working built-in input, including the game's mobile controls where supported.
2. Attempt `connectEmberModule()` when embedded. A resolved handshake identifies an Ember bridge. Catch rejection or timeout and keep the current input working.
3. Select Ember input only when the game supports that mapping and the player or game configuration chooses it. Subscribe before `describe`, use a stable descriptor ID, set `inputSettings:true`, and check `features.inputSettings` plus a successful `input.get()` before switching.
4. Switch providers by releasing held local actions and disabling the previous physical-mapping provider's action dispatch. Keep the game-owned touch path available. If discovery fails, retain the built-in provider. If an active Ember provider becomes unavailable, release its held actions and restore built-in input.
5. When all physical bindings are game-managed, publish `inputSettings:false` and route the game's settings button to its own settings. Continue using Ember networking, local rendering, sensors or chat as supported. Handle `chat-focus` even with built-in input so typing does not trigger gameplay.

`window.parent !== window` only detects embedding. Do not use it, a referrer, an Ember URL parameter or server online status as proof that Ember controls are available. The game must also remain playable inside an unrelated iframe. Browser restrictions on gamepads or sensors should lead to supported keyboard/touch controls.

### Games that manage their own input

Set `descriptor.inputSettings = false` in both `describe` and room creation when the game opts out of Ember physical keyboard/gamepad mappings, including games with more actions than Ember supports. Providing a mobile virtual pad alone does not opt out: keep `inputSettings:true` and the physical control descriptors when physical devices should still use Ember bindings. You may declare `controls: []`. Ember hides its input-settings buttons, emits no `input-configuration`, and rejects `input.get()` and `input.open()` while this mode is active. The game implements key configuration, persistence, input handling and touch controls. Chat focus events remain available for releasing held game input.

For local rendering, send the same setting in the host room descriptor so participants inherit it when calling `join`. For screen-streaming receivers this setting disables Ember's virtual pad and mapped key forwarding. Provide a suitable participant input path if selecting screen streaming for such a game. The receiver's general menu remains available for leaving, fullscreen and connection actions.

### Game-specific default mappings

Set optional `descriptor.inputDefaults` before `describe` or room creation. Supply only the actions to override. Keyboard values use `KeyboardEvent.code`, gamepad buttons use zero-based indices 0–31, and axes use indices 0–15.

```js
const descriptor = {
  version: 1,
  id: "my-game",
  title: "My game",
  controls: [
    {id: "a", label: "Jump"},
    {id: "leftX", label: "Move horizontally"}
  ],
  inputDefaults: {
    keys: {a: "Space"},
    pads: {a: 1},
    axes: {leftX: 0}
  }
};
await api.request("describe", {descriptor});
```

Mappings are applied in this order: Ember defaults, game defaults, saved user settings. Both hosts and guests use the room's game defaults. Reset inputs restores the game's defaults, including Ember defaults for omitted entries. Existing saved settings remain effective until the player resets or changes them. Changing a default does not overwrite saved settings. Read the effective mapping using `api.input.get()` and `input-configuration`.

### Writing input settings labels

When Ember input is selected, use **Controls** for the in-game button and **Customize your keyboard and gamepad buttons.** for its hint. Call `api.input.open()` when clicked.

Ember uses `descriptor.title` as the settings heading. Each row shows the uppercase control ID and its `label` alongside the current key and pad assignment. For example, `{id:"a", label:"Jump"}` appears as **A · Jump**. Name the action so the label stays correct after remapping.

| Control ID | Suggested `label` | Settings row |
| --- | --- | --- |
| `left` | Move left | LEFT · Move left |
| `a` | Jump | A · Jump |
| `b` | Attack / Confirm | B · Attack / Confirm |
| `r1` | Hold to aim | R1 · Hold to aim |
| `leftX` | Move horizontally | LEFTX · Move horizontally |
| `leftY` | Move vertically | LEFTY · Move vertically |
| `start` | Pause | START · Pause |

- For a button shared between gameplay and menus, list both roles in that order, as in `Attack / Confirm`. For timing-dependent actions, use `Fire / Charge` and explain **Tap to fire. Hold to charge.** in the game help.
- Screen-streaming guests may see the same text on the built-in receiver’s touch buttons. This does not define the module’s own mobile pad. Keep labels short. Avoid repeating IDs, physical keys or internal names such as `Button A`, `Press KeyZ to jump` or `player_jump`. Supply localized strings from the game. Ember displays them as supplied.
- Declare each used ID once. Undeclared controls appear disabled in settings. Use IDs and optional `binding` values for input logic. Keep `label` for display.

### Applying the current input configuration

The game chooses actions such as jump and pause. When Ember physical mappings are selected, Ember supplies their physical bindings. The game-owned mobile virtual pad calls those actions directly without consulting these bindings. For example, use `event.code === config.keys.a`, `pad.buttons[config.pads.a]?.pressed` and `pad.axes[config.axes.leftX]`. Use `input.axes` for supported axis IDs and `input.config.axes` for physical indices. Gamepad indices are zero-based. Ignore unavailable devices and handle denied Gamepad API access. These calls work offline via the module bridge. They open settings on the host only. Guests change mappings in their own receiver. Process guest logical actions directly without remapping them through the host keyboard.

For host bindings set `inputSettings:true`. Subscribe before describe. Map control IDs to KeyboardEvent.code via config.keys, gamepad buttons via config.pads and axes via config.axes. A padIndex of -1 accepts all pads. Ember saves mappings per descriptor ID. The game applies them to local actions. Release input on blur, visibility changes, settings and chat focus. Leave remote players active. Respect handled keyboard events.

- Fixed mode fits the native video raster with optional integer scaling. Use it for retro games and fixed canvases. No guest viewport is required.
- Adaptive mode is the default. Accept viewport changes and cap the transmitted raster. Ember's receiver budget is 640×360 landscape or 360×640 portrait. Pixelated scaling defaults to true. For different simultaneous guest views, render separate canvases.
- The guest initially sees a preview. On touch devices the entry screen offers Enter game and Leave. Desktop players can review input settings before entering. Enter game starts audio and requests fullscreen. Right-click entry skips fullscreen. Changing Ember tabs preserves the connection but pauses guest audio and releases inputs.

## Local rendering participants

Create a data-only room with `api.request("open-local", {roomId, descriptor, url})`. Supply an absolute HTTP(S) participant page URL. Share the returned `joinUrls[0]`. Ember opens that page in a participant component and appends the selected server and room as URL parameters. The participant renders its own scene. Keep application state authoritative on the host and exchange snapshots and input through WebRTC data channels.

The participant page connects with `connectEmberModule()`, subscribes with `onEvent`, then calls `api.request("join")`. This returns `peerId, hostId, playerNumber, descriptor, rtcConfiguration, context`. The parent owns its anonymous WebSocket and forwards `rp:data` and room lifecycle events. Use `api.send(hostId, data)` for signaling. The host uses the existing `api.send(peerId, data)` and `rp:data` handlers. Define the application's join packet and WebRTC data protocol in the game. Send no video track for local rendering.

`input.get()` and `input.open()` use the room descriptor and saved game mappings. Apply `input-configuration`, `input-settings` and `chat-focus` as documented. Guest chat submission emits `chat-send`. Send it to the host through your data channel, validate and broadcast it, then call `chat.publish()` for received messages. Close peer connections and release held controls on `rp:closed` or page destruction. Calling `close` leaves the room.

A game with a direct WebSocket participant implementation can initially use the appended server/room parameters, but must migrate that connection to `join` to integrate Ember's chat and room controls. Use one anonymous room connection per participant. The participant page must support iframe embedding and implement its own mobile controls. The Ember component exposes settings and leave actions. Screen-streaming invitations are created through `open`.

## Device orientation sensors

In an embedded module, subscribe before `await api.sensors.start({orientation:true})` for tilt, `{motion:true}` for acceleration/rotation, or both flags for both streams. The response is `{status}` and initially reports `prompt` when Ember shows an **Allow device sensors** button. The player clicks this parent-page button to request browser permission. The module stays loaded. No page reload is required.

```js
api.onEvent(event => {
  if (event.type === "sensor-status") {
    // prompt, granted, denied, unsupported, stopped
    showSensorStatus(event.status);
  }
  if (event.type === "sensor-orientation") {
    // beta/gamma describe device tilt in degrees; any axis can be null.
    applyTilt(event.beta, event.gamma, event.screenAngle);
  }
  if (event.type === "sensor-motion") {
    applyMotion(event.acceleration, event.accelerationIncludingGravity, event.rotationRate);
  }
});
await api.sensors.start({orientation: true, motion: true});
// On disabling tilt controls:
await api.sensors.stop();
```

`granted` means permission was accepted or no permission prompt was required. If no usable sample arrives within five seconds, Ember reports `unsupported`. Orientation events include `alpha, beta, gamma, absolute, screenAngle, timestamp` (parent performance clock in milliseconds) at up to 30Hz. Values are delivered only to the requesting module's MessagePort. Use a secure context, check capabilities and keep touch/pad controls available. Absolute compass heading is not requested. With `motion:true`, `sensor-motion` includes `acceleration` and `accelerationIncludingGravity` (`x,y,z`, m/s²), `rotationRate` (`alpha,beta,gamma`, degrees/second), `interval` (browser-reported milliseconds), `screenAngle` and `timestamp`. Missing axes are null. Each requested stream is limited independently to 30Hz. Motion-only requests do not subscribe to orientation, and vice versa.

Both the module iframe and local-rendering participant iframe delegate `accelerometer` and `gyroscope` permissions. A game may therefore request browser-supported acceleration/motion APIs directly; use the parent API above for HTTP children that cannot access sensors themselves. HTTPS and browser permission/user-gesture requirements still apply, and a restrictive upstream Permissions-Policy cannot be overridden by the iframe. See [MDN Sensor APIs](https://developer.mozilla.org/en-US/docs/Web/API/Sensor_APIs).

Collection stops when the app switches away from Modules, the document is hidden, the module leaves its room, or the frame is replaced/destroyed. Explicitly request start again when the player resumes tilt control. Permissions already granted by the browser may be reused, while Ember still requires its own allow button. Repeated starts with the same flags reuse the existing request. Changing flags replaces the subscription and asks for authorization again. At least one of `orientation`/`motion` must be true; other options are rejected. Calibration and sensitivity belong to the game.

## Vibration

Use the parent bridge for haptic feedback instead of relying on `navigator.vibrate` inside a cross-origin iframe. This works independently of Ember controller bindings and server/room connections.

```js
const accepted = await api.vibrate([40, 50, 80]); // vibrate, pause, vibrate (ms)
// accepted is request acceptance, not proof of physical vibration.
await api.vibrate(0); // cancel this module's current request; [] also cancels
```

A pattern is an integer duration or an array of up to 32 integer durations, each 0–1000 ms, with at most 5000 ms total including pauses. Invalid requests reject. A browser that lacks or refuses vibration returns `false`; catch errors when running against older Ember versions. Use the updated downloadable SDK or the low-level `vibrate` request. Do not rely on vibration as the only feedback.

Only the visible, active module can start vibration. Switching away, hiding the page, closing the session, replacing the iframe or disposing the module cancels its request. The browser still requires prior user interaction and may ignore vibration because of device support or system settings; Ember does not bypass those requirements. See [MDN Navigator.vibrate](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/vibrate).

## Keeping the screen awake

Use the game’s own **Keep screen awake** setting to request this optional behavior through Ember. It works for both a normal module and a local-rendering participant. No server, room or `describe` call is needed.

```js
// Called when the player enables the game's keep-screen-awake setting:
const state = await api.screen.keepAwake(true);
if (!state.supported) {
  console.info("Screen Wake Lock is unavailable in this environment");
}
// Called when the player turns the setting off:
await api.screen.keepAwake(false);
```

`enabled` stores the module’s requested preference; `supported` reports whether Ember is in a secure context and exposes the Wake Lock API. Neither field guarantees that the operating system granted or retained the lock. The browser can deny/release it because of battery-saving or permission policies. Use HTTPS or a trusted loopback origin such as localhost. Ordinary LAN HTTP is not made secure by iframe permissions. Do not block gameplay if the feature is unavailable.

Ember uses its existing shared screen-lock manager. Repeated enabling adds only one hold for that module. While another Ember tab is selected, the module’s hold is released; returning to the same loaded module restores its enabled preference. Browser-tab hiding releases the underlying lock and visibility restoration attempts to reacquire it. Disabling releases only the module’s hold: fullscreen, picture-in-picture or an ongoing channel copy may still keep the display awake. Module removal/navigation, a replacement handshake, `api.dispose()` and parent page unload clear the preference and release its hold. Merely leaving a multiplayer room does not clear the module setting.

The module and local-rendering participant iframes also delegate `screen-wake-lock` in their `allow` attributes. A game may call native `navigator.wakeLock.request("screen")` directly where its own secure context and inherited Permissions Policy permit it, but then it must manage that sentinel and its lifecycle itself. Prefer the Ember API inside Ember and do not acquire both a native iframe lock and an Ember-managed hold for the same setting. An enclosing HTTP `Permissions-Policy` that disallows the feature still applies; `allow` cannot override it. See the [Screen Wake Lock API](https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API) and [screen-wake-lock permission policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Permissions-Policy/screen-wake-lock).

The low-level request accepts only `{enabled: true}` or `{enabled: false}`. Use the updated downloadable SDK for `api.screen.keepAwake`, catch errors on older Ember versions, and keep standalone/other-iframe behavior under the game’s own control.

## Toasts and notifications

Use Ember's existing UI instead of adding another toast package. These operations need only the connected module bridge, not a server, room, `describe` or enabled input settings.

```js
await api.toast.show("Saving…", {lifetime: 0, progress: 10});
await api.toast.show("Saving…", {lifetime: 0, progress: 75});
await api.toast.show("Saved", {lifetime: 4000});
// To dismiss the current module toast explicitly:
await api.toast.remove();

await api.notify("Export complete", {body: "Your file is ready."});
```

Ember allocates one internal notice ID per module connection. Calls update that module's existing slot; the module cannot choose IDs, manipulate another module's notices or address Ember's own notices. `notify` uses the same internal tag, so its in-app fallback replaces this module's current toast. Native notifications and history follow the existing Ember notification behavior. Closing/removing the module, replacing its bridge or calling `api.dispose()` clears its active notices; existing notification history follows Ember's history policy. Merely leaving a multiplayer room does not close the module bridge.

| Toast option | Meaning |
| --- | --- |
| `lifetime` | Milliseconds, integer 0–2147483647. Omit for Ember's automatic 3–8 second duration. Zero keeps the toast until dismissed, updated or the module closes. Supply zero on each ongoing progress update. |
| `progress` | Finite number 0–100. |
| `alert` | Boolean; uses Ember's alert color when true. This does not force display or override notification preferences. |

Toast messages are plain text of 1–1000 characters. `toast.show` resolves to true; it does not return an ID. `toast.remove` takes no ID and returns false if the module has no current toast.

`notify` accepts a nonempty plain-text title of at most 200 characters and an optional `body` of at most 1000 characters. It calls Ember's normal `notify` function without `force`, respecting in-app notification preferences, application focus and browser permission handling. It may therefore display a toast rather than an OS notification. A true result means the notification pipeline completed, not that an OS notification was necessarily visible. It never grants the module direct notification permissions or control of app settings.

Do not pass `force`, `id`, `tag`, `requireInteraction`, `renotify`, icons, images, actions, callbacks, arbitrary CSS colors or navigation payloads; they are not exposed and unsupported options are rejected. Invalid text/options reject the request. The low-level requests are `toast:show` with `{message, lifetime?, progress?, alert?}`, `toast:remove` without parameters, and `notify` with `{title, body?}`. Use the updated downloadable SDK and catch failures or provide an in-game fallback when running outside Ember or against an older version.

## QR generation

Use Ember's existing QR generator rather than installing `qrcode-svg` or another QR package in a module-targeted app. This feature uses the module MessagePort and works without a registered server, room, `describe` call or enabled input settings. It encodes the supplied text locally in Ember and returns an SVG string; it does not upload content, fetch the encoded URL, create a room or open an invitation panel.

```js
import { connectEmberModule } from "./remote-play-sdk.js";
const api = await connectEmberModule();

async function showQr(content, container) {
  const svg = await api.qr.svg(content, {size: 256, padding: 4, ecl: "M"});
  const imageUrl = URL.createObjectURL(new Blob([svg], {type: "image/svg+xml"}));
  const image = document.createElement("img");
  image.alt = "QR code";
  image.src = imageUrl;
  container.append(image);
  return () => { image.remove(); URL.revokeObjectURL(imageUrl); };
}

const removeQr = await showQr("https://example.com/", document.body);
window.addEventListener("pagehide", removeQr, {once: true});
// Also call removeQr when closing or replacing this QR in your UI.
```

For a room invitation, encode the exact returned `room.joinUrls[0]` instead of inventing a URL. The module owns the image, panel, copy/download controls and their cleanup. Use SVG as an image or create a data URL; the result is SVG markup, not a ready-made URL. The SDK must be connected to an Ember parent. When standalone, embedded elsewhere, using an older Ember version, or if QR generation fails, keep the application usable and display the text/link instead. QR generation should not be a prerequisite for joining through a copied link. Catch request failures in the application.

| Option | Default | Accepted values |
| --- | --- | --- |
| `size` | `256` | Integer 32–4096; square SVG width/height in pixels. |
| `padding` | `4` | Integer 0–32; quiet-zone width in QR modules. Keep sufficient padding and contrast for scanning. |
| `ecl` | `"M"` | `"L"`, `"M"`, `"Q"` or `"H"`. |
| `color` | `"#000000"` | Hexadecimal `#RGB`, `#RGBA`, `#RRGGBB`, `#RRGGBBAA`, or `"transparent"`. |
| `background` | `"#ffffff"` | Same color syntax. CSS variables, CSS functions and arbitrary SVG options are not accepted. |

`content` must be a nonempty string of at most 2953 UTF-8 bytes. The QR capacity can be lower depending on error correction and text; oversized content is rejected. Invalid options reject the request rather than being forwarded to the generator. This is additive to API v1; use the updated downloadable SDK for `api.qr.svg` or call the low-level `qr:svg` operation.

## Chat and names

Set `descriptor.chat = true` in the room descriptor. After room creation/join, Ember provides the chat button, composer, history and message overlay for both local rendering and screen streaming. Reuse this UI instead of rendering a second chat interface. Use `api.chat.open()` to open the existing composer. The host receives local `chat-send` events and guest `rp:data` messages containing `{type:"chat",text,name?}`. Validate and rate-limit submissions. Derive the sender slot from the connection. Publish exactly once to the host and relay to guests.

```js
async function publishChat(api, slot, text, name) {
  if (typeof text !== "string" || !text.trim()) return;
  const record = {from: slot, text: text.trim().slice(0, 1000),
    timestamp: new Date().toISOString(), ...(name ? {name} : {})};
  await api.chat.publish(record);
  api.send("*", {type:"chat", ...record});
}
```

The low-level requests are `chat:open` and `chat:publish` with `{message:record}`. Use a nonnegative safe integer for the sender slot (`Number.isSafeInteger(from)`), 1–1000 characters of text and an ISO timestamp. Sender slots are not limited to 16 or 32 participants. Names are optional display labels, never identities. Ember already handles participation notices and profile changes. Avoid duplicate join and departure messages. Keep the same slot for a given participant throughout its connection.

## Server selection and limits

The parent checks an explicit module server first, then online non-draft registered servers in order, the local runtime and the parent origin. Discovery uses `GET /api/remote-play` and expects `{"version":1,"signalingPath":"/remote-play"}`. Ember opens a dedicated anonymous WebSocket at that path. ICE settings are separate from discovery. Server changes do not migrate an open room.

The invitation uses Ember's configured page base, the server's advertised external address when configured and LAN discovery where applicable. Check the guest can reach both the page and server. Use HTTPS for remote deployments. Loopback addresses on a phone point to the phone itself.

The server recommends starting with **up to 16 connections per room including the host**. This is a recommendation, not an enforced participant limit: additional guests are admitted without a fixed headcount ceiling. Do not impose a 16-, 32- or 64-player cap just because a game uses Ember. A game may define its own player count when required by its rules.

For a self-hosted deployment, increase the test group gradually (for example 16, 32, then 64), observe input/state latency, CPU/GPU and memory use, and upload/download bandwidth, and choose a suitable operating size for that game and network. Local rendering and screen streaming have different costs; larger groups are available for experimentation, not a performance guarantee.

Independent transport protections remain: up to 128 rooms, 64 KiB per JSON packet and 240 messages per socket per five seconds. Slow sockets may be disconnected when their send buffer exceeds 1 MiB. Join within ten seconds. Host departure destroys the room. A returning guest has a new peer ID. Treat all IDs as temporary. Guests communicate through the host.

## Optional shared memory

For SharedArrayBuffer applications, verify `crossOriginIsolated` before starting WASM. Use HTTPS or loopback. The Ember top-level query `emberIsolation=1` requests isolation. A compatible module can use `emberIsolation=required` on its own URL. For a static host, a module service worker can supply compatible headers before calling `view:require-isolation`. Save work first. The same tab reloads with the module URL and selected server. Do not retry automatically.

The optional module query `emberIsolation=credentialless` uses ephemeral storage. Avoid it for persistent saves. Guests receiving only streamed video need no shared memory.

## Verification and troubleshooting

- Test offline controls before opening a room. Verify built-in controls in a standalone tab and inside an unrelated iframe. Verify both providers inside Ember, including a failed handshake and a disconnected server. If the bridge times out, check iframe embedding, asset paths and compatible SDK versions.
- Verify that Ember integration shows only one chat interface and uses Ember’s fullscreen control. Test Enter from a focused game iframe, composer open/close, focus release, message publication and the standalone fallback. Enter in a game text field or during IME composition must not open chat; a handled Enter must not also trigger gameplay. Do not count a missing in-game chat panel as a defect when Ember is providing it.
- Test invite creation, late join and simultaneous guests. If discovery fails, verify the selected server's version endpoint from the parent browser. Avoid guessing a server from the module origin.
- If guests join but see no video, inspect offer and answer order, generation, ICE state, outgoing video frames and the guest's first decoded frame. Confirm a lobby is being painted and the input channel is open before waiting for viewer-ready.
- Test a held input during chat, tab changes, departure and reconnect. Verify that all controls release, the room can close and reopen, and no duplicate notices appear.
- Test the same mobile virtual pad standalone, inside Ember and in a local-rendering guest. Changing an Ember keyboard/gamepad mapping must not change its touch actions, labels or layout. Confirm that no extra Ember-specific virtual pad appears, and that a mobile-connected physical gamepad still uses the selected physical bindings.
- Test portrait and landscape on real devices. If audio is silent, check the audio sender, the host AudioContext and the guest's entry gesture.

For Ember maintainers, the canonical SDK source is `src/lib/services/remote-play-sdk.ts`. The bridge lives in `src/lib/services/remote-play-bridge.ts`, the receiver in `src/lib/services/remote-receiver.ts`, and the room service in `server/remote-play.ts`. Run `npm run build:remote-play` to generate the SDK, compile the server and copy the client into `server/build`. Run `node index.js` from the server directory. Rebuild packaged executables separately. Run `npm run test:remote-play` for the protocol tests.
