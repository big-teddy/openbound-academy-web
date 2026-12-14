const apiUrl = "https://www.youtube.com/iframe_api";
const embedOrigin = "https://www.youtube-nocookie.com";
const channel = "openbound-offline-youtube-v1";

// This function runs as a classic script at the intercepted YouTube API URL.
// It implements only the real application's iframe API boundary, not app state.
function installProviderApi(iframeOrigin, mediaIds, protocol) {
  const host = globalThis.window;

  class Player {
    constructor(frame, { events }) {
      // The provider script survives client-side transitions. Bind each
      // instance to its own allowlisted frame, not the first page's video.
      const url = new URL(frame.src);
      const mediaId = mediaIds.find(id => url.origin === iframeOrigin && url.pathname === "/embed/" + id);
      if (!mediaId) throw new Error("Unexpected frame in offline YouTube fixture");
      let seconds = 0, state = -1, ready = false, disposed = false;
      const levels = new Set([-1, 0, 1, 2, 3, 5]);
      const send = (type, fields = {}) => {
        frame.contentWindow?.postMessage({ protocol, mediaId, type, ...fields }, iframeOrigin);
      };
      const receive = (event) => {
        if (disposed || event.origin !== iframeOrigin || event.source !== frame.contentWindow) return;
        const message = event.data;
        if (message?.protocol !== protocol || message.mediaId !== mediaId) return;
        if (message.type === "hello") {
          send("handshake");
          return;
        }
        if (message.type === "ready") {
          if (!ready) {
            ready = true;
            // The real bridge assigns the returned Player before it handles ready.
            queueMicrotask(() => { if (!disposed) events.onReady(); });
          }
          return;
        }
        if (!ready || !["clock", "state"].includes(message.type) ||
          !Number.isFinite(message.seconds) || message.seconds < 0) return;
        seconds = message.seconds;
        if (message.type === "state" && levels.has(message.state)) {
          state = message.state;
          events.onStateChange({ data: state });
        }
      };
      host.addEventListener("message", receive);

      this.getCurrentTime = () => seconds;
      this.getPlayerState = () => state;
      this.cueVideoById = ({ videoId, startSeconds }) => {
        if (videoId !== mediaId) throw new Error("Unexpected media in offline YouTube fixture");
        seconds = startSeconds;
        state = 5;
        send("cue", { seconds });
      };
      this.seekTo = (position) => {
        seconds = position;
        send("seek", { seconds });
      };
      this.playVideo = () => send("play");
      this.destroy = () => {
        disposed = true;
        host.removeEventListener("message", receive);
      };
    }
  }

  host.YT = { Player };
  queueMicrotask(() => { host.onYouTubeIframeAPIReady?.(); });
}

// The iframe's media clock is intentionally manual: lifecycle/seek regressions
// should not depend on real-time rounding, media assets, or a remote provider.
function installFrame(appOrigin, mediaId, protocol) {
  const host = globalThis.window;
  const page = host.document;
  let seconds = 0, state = -1, connected = false;
  const stateNames = { "-1": "unstarted", 1: "playing", 2: "paused", 5: "cued" };
  const send = (type) => host.parent.postMessage({ protocol, mediaId, type, seconds, state }, appOrigin);
  const button = (id) => page.getElementById(id);
  const render = () => {
    button("state").textContent = stateNames[state];
    button("seconds").textContent = String(seconds);
    button("play").disabled = !connected || state === 1;
    for (const id of ["pause", "move-38", "move-43", "rewind"]) button(id).disabled = !connected || state !== 1;
  };
  const changeState = (next) => {
    state = next;
    render();
    send("state");
  };
  const play = () => {
    if (!connected || state === 1) return;
    button("play-start").textContent = String(seconds);
    changeState(1);
  };
  const seek = (position) => {
    seconds = position;
    render();
    send("clock");
  };
  host.addEventListener("message", (event) => {
    if (event.origin !== appOrigin || event.source !== host.parent) return;
    const message = event.data;
    if (message?.protocol !== protocol || message.mediaId !== mediaId) return;
    if (message.type === "handshake") {
      connected = true;
      host.clearInterval(hello);
      render();
      send("ready");
    } else if (message.type === "cue" && Number.isFinite(message.seconds) && message.seconds >= 0) {
      seconds = message.seconds;
      changeState(5);
    } else if (message.type === "seek" && Number.isFinite(message.seconds) && message.seconds >= 0) {
      seek(message.seconds);
    } else if (message.type === "play") {
      play();
    }
  });
  button("play").addEventListener("click", play);
  button("pause").addEventListener("click", () => { if (state === 1) changeState(2); });
  button("move-38").addEventListener("click", () => seek(38));
  button("move-43").addEventListener("click", () => seek(43));
  button("rewind").addEventListener("click", () => seek(Math.max(0, seconds - 10)));
  render();
  // The app may load the API script before or after the cross-origin iframe.
  // Have the known frame introduce itself rather than probing about:blank.
  const hello = host.setInterval(() => send("hello"), 50);
  send("hello");
}

const invocation = (fn, ...args) => `(${fn.toString()})(${args.map((arg) => JSON.stringify(arg)).join(",")});`;

/** Register fixture traffic for an isolated, service-worker-blocked browser context. */
export async function installOfflineYoutube(context, origin, videoId) {
  const app = new URL(origin);
  if (!["http:", "https:"].includes(app.protocol) || !["127.0.0.1", "localhost", "[::1]"].includes(app.hostname) ||
    app.username || app.password || app.pathname !== "/" || app.search || app.hash) {
    throw new Error("Offline YouTube fixture requires an exact loopback origin");
  }
  const mediaIds = Array.isArray(videoId) ? [...videoId] : [videoId];
  if (!mediaIds.length || mediaIds.some(id => typeof id !== "string" || !/^[A-Za-z0-9_-]{11}$/u.test(id))) {
    throw new Error("Invalid fixture video ID");
  }

  const counts = { apiServed: 0, embedsServed: 0, remoteBlocked: 0 };
  const playerScript = invocation(installProviderApi, embedOrigin, mediaIds, channel);
  const bodyFor = (id) => `<!doctype html><html lang="en"><meta charset="utf-8"><title>Offline media test fixture</title>
    <main>
      <h1>Offline media test fixture</h1>
      <p>Playback state: <output id="state" data-testid="offline-youtube-state">unstarted</output></p>
      <p>Position: <output id="seconds" data-testid="offline-youtube-seconds">0</output> seconds</p>
      <p>Last play started at: <output id="play-start" data-testid="offline-youtube-play-start"></output></p>
      <button id="play" disabled>Play</button> <button id="pause" disabled>Pause</button>
      <button id="move-38" disabled>Move to 38 seconds</button>
      <button id="move-43" disabled>Move to 43 seconds</button>
      <button id="rewind" disabled>Rewind 10 seconds</button>
    </main>
    <script>${invocation(installFrame, app.origin, id, channel)}</script></html>`;

  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === app.origin) return route.continue();
    if (request.method() === "GET" && request.resourceType() === "script" && url.href === apiUrl) {
      counts.apiServed++;
      return route.fulfill({ status: 200, contentType: "application/javascript; charset=utf-8", body: playerScript });
    }
    const id = mediaIds.find(id => url.pathname === `/embed/${id}`);
    if (id && request.method() === "GET" && request.resourceType() === "document" && url.origin === embedOrigin) {
      counts.embedsServed++;
      return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: bodyFor(id) });
    }
    counts.remoteBlocked++;
    return route.abort("blockedbyclient");
  });
  return counts;
}
