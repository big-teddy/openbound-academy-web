import assert from "node:assert/strict";
import test from "node:test";
import { connectYouTubePlayer } from "../src/lib/learning/youtube-player-connection.ts";

for (const seconds of [0, 2, 37]) {
  test(`a note entry at ${seconds}s cues the untouched video without playing or saving its clock`, async (t) => {
    const fixture = await setup(t, { getResumePosition: () => 91, getEntryNoteSeconds: () => seconds });
    fixture.setPlayerState(seconds === 0 ? -1 : seconds === 2 ? 2 : 3);
    fixture.events.onReady();
    assert.deepEqual(fixture.cues, [{ videoId: "qa-video", startSeconds: seconds }]);
    assert.deepEqual(fixture.seeks, []);
    assert.deepEqual(fixture.plays, []);
    assert.equal(fixture.connection.getCurrentTime(), null);
    assert.equal(fixture.connection.prepareResume(91), false);
  });
}

async function setup(t, overrides = {}) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const states = [];
  const seeks = [];
  const cues = [];
  const plays = [];
  let playerState = 2;
  let events;
  let destroyed = 0;
  let mediaErrors = 0;
  let created = 0;
  const connection = connectYouTubePlayer({
    videoId: "qa-video",
    loadApi: () => Promise.resolve(),
    createPlayer: (handlers) => {
      created += 1;
      events = handlers;
      return {
        destroy: () => { destroyed += 1; },
        getCurrentTime: () => 42,
        getPlayerState: () => playerState,
        cueVideoById: (request) => { cues.push(request); playerState = 5; },
        seekTo: (seconds, allowSeekAhead) => seeks.push([seconds, allowSeekAhead]),
        playVideo: () => plays.push(true),
      };
    },
    getResumePosition: () => 0,
    onConnectionChange: (state) => states.push(state),
    onMediaError: () => { mediaErrors += 1; },
    ...overrides,
  });
  t.after(() => connection.dispose());
  await Promise.resolve();
  await Promise.resolve();
  return { connection, states, seeks, cues, plays, events, setPlayerState: (state) => { playerState = state; }, destroyed: () => destroyed, mediaErrors: () => mediaErrors, created: () => created };
}

test("a loaded SDK without player readiness offers recovery after 12 seconds", async (t) => {
  const fixture = await setup(t);
  assert.equal(fixture.created(), 1);
  t.mock.timers.tick(11_999);
  assert.deepEqual(fixture.states, []);
  t.mock.timers.tick(1);
  assert.deepEqual(fixture.states, ["unavailable"]);
  assert.equal(fixture.mediaErrors(), 0);
  assert.equal(fixture.destroyed(), 0, "native playback must remain mounted");
});

test("readiness gates timestamps and resume preparation, including invalid values", async (t) => {
  const fixture = await setup(t);
  assert.equal(fixture.connection.getCurrentTime(), null);
  assert.equal(fixture.connection.prepareResume(20), false);
  fixture.events.onReady();
  assert.equal(fixture.connection.getCurrentTime(), 42);
  assert.equal(fixture.connection.prepareResume(20), true);
  for (const seconds of [-1, 0, 4, NaN, Infinity]) assert.equal(fixture.connection.prepareResume(seconds), false);
  assert.deepEqual(fixture.seeks, [[20, true]]);
  t.mock.timers.tick(12_000);
  assert.deepEqual(fixture.states, ["ready"]);
});

test("a late ready event recovers from the connection warning", async (t) => {
  const fixture = await setup(t);
  t.mock.timers.tick(12_000);
  fixture.events.onReady();
  assert.deepEqual(fixture.states, ["unavailable", "ready"]);
  assert.equal(fixture.connection.getCurrentTime(), 42);
});

test("ready uses the latest resume position, not the initial asynchronous snapshot", async (t) => {
  let position = 0;
  const fixture = await setup(t, { getResumePosition: () => position });
  position = 95;
  fixture.events.onReady();
  assert.deepEqual(fixture.seeks, [[95, true]]);
});

for (const state of [-1, 0, 5]) {
  test(`automatic resume in state ${state} prepares playback without playing or saving a position`, async (t) => {
    const checkpoints = [];
    const fixture = await setup(t, { getResumePosition: () => 51, onPositionCheckpoint: (seconds) => checkpoints.push(seconds) });
    fixture.setPlayerState(state);
    fixture.events.onReady();
    assert.deepEqual(fixture.cues, [{ videoId: "qa-video", startSeconds: 51 }]);
    assert.deepEqual(fixture.seeks, []);
    assert.deepEqual(fixture.plays, []);
    assert.equal(fixture.connection.getCurrentTime(), null);
    assert.equal(fixture.connection.probeHealth(), null);
    fixture.events.onStateChange({ data: 2 });
    assert.deepEqual(checkpoints, []);
    fixture.events.onStateChange({ data: 1 });
    fixture.events.onStateChange({ data: 2 });
    assert.deepEqual(checkpoints, [42]);
  });
}

test("while YouTube is buffering or its state is unknown, automatic resume does not guess whether to seek or cue", async (t) => {
  const fixture = await setup(t, { getResumePosition: () => 51 });
  fixture.setPlayerState(3);
  fixture.events.onReady();
  fixture.setPlayerState(NaN);
  assert.equal(fixture.connection.prepareResume(51), false);
  assert.deepEqual(fixture.cues, []);
  assert.deepEqual(fixture.seeks, []);
  assert.deepEqual(fixture.plays, []);
});

test("a new playing run is signalled once and buffering does not rebase its checkpoint", async (t) => {
  const changes = [];
  const fixture = await setup(t, {
    getResumePosition: () => 37,
    onPlaybackRunStart: () => changes.push("start"),
    onPositionCheckpoint: () => changes.push("checkpoint"),
  });
  fixture.setPlayerState(-1);
  fixture.events.onReady();
  fixture.events.onStateChange({ data: 5 });
  fixture.events.onStateChange({ data: 3 });
  assert.deepEqual(changes, [], "automatic cue and buffering are not user playback");
  fixture.events.onStateChange({ data: 1 });
  fixture.events.onStateChange({ data: 3 });
  fixture.events.onStateChange({ data: 1 });
  assert.deepEqual(changes, ["start"], "no rebase when the same playing run buffers");
  fixture.events.onStateChange({ data: 2 });
  fixture.events.onStateChange({ data: 1 });
  assert.deepEqual(changes, ["start", "checkpoint", "start"]);
  fixture.events.onStateChange({ data: 0 });
  fixture.events.onStateChange({ data: 1 });
  assert.deepEqual(changes, ["start", "checkpoint", "start", "start"]);
  fixture.connection.dispose();
  fixture.events.onStateChange({ data: 2 });
  fixture.events.onStateChange({ data: 1 });
  assert.deepEqual(changes, ["start", "checkpoint", "start", "start"]);
});

test("API failures preserve native playback without declaring a media error", async (t) => {
  const fixture = await setup(t, { loadApi: () => Promise.reject(new Error("offline")) });
  assert.deepEqual(fixture.states, ["unavailable"]);
  assert.equal(fixture.mediaErrors(), 0);
  assert.equal(fixture.created(), 0);
  t.mock.timers.tick(12_000);
  assert.deepEqual(fixture.states, ["unavailable"]);
});

test("confirmed media errors stop readiness and do not become timeout warnings", async (t) => {
  const fixture = await setup(t);
  fixture.events.onReady();
  fixture.events.onError();
  fixture.events.onReady();
  t.mock.timers.tick(12_000);
  assert.equal(fixture.mediaErrors(), 1);
  assert.deepEqual(fixture.states, ["ready"]);
  assert.equal(fixture.connection.getCurrentTime(), null);
  assert.equal(fixture.connection.prepareResume(20), false);
});

test("disposed players ignore late callbacks and are destroyed only once", async (t) => {
  const fixture = await setup(t);
  fixture.connection.dispose();
  fixture.events.onReady();
  fixture.events.onError();
  fixture.connection.dispose();
  t.mock.timers.tick(12_000);
  assert.equal(fixture.destroyed(), 1);
  assert.deepEqual(fixture.states, []);
  assert.equal(fixture.mediaErrors(), 0);
  assert.equal(fixture.connection.getCurrentTime(), null);
});

test("a throwing YouTube destroy cannot interrupt caller cleanup or revive the connection", async (t) => {
  let events;
  let destroyCalls = 0;
  const checkpoints = [];
  const playback = [];
  const fixture = await setup(t, {
    createPlayer(handlers) {
      events = handlers;
      return {
        destroy() {
          destroyCalls += 1;
          if (destroyCalls === 1) fixture.connection.dispose();
          events.onReady();
          throw new Error("synthetic iframe teardown failure");
        },
        getCurrentTime: () => 42,
        seekTo() {},
        playVideo() {},
      };
    },
    onPositionCheckpoint: (seconds) => checkpoints.push(seconds),
    onPlaybackStateChange: (state) => playback.push(state),
  });
  let callerConnection = fixture.connection;
  assert.doesNotThrow(() => {
    fixture.connection.dispose();
    if (callerConnection === fixture.connection) callerConnection = null;
  });
  assert.equal(callerConnection, null, "the caller's next cleanup step still runs");

  events.onReady();
  for (const data of [0, 1, 2]) events.onStateChange({ data });
  events.onError();
  t.mock.timers.tick(12_000);
  fixture.connection.dispose();

  assert.equal(destroyCalls, 1, "reentrant and repeated disposal must not destroy again");
  assert.deepEqual(fixture.states, []);
  assert.deepEqual(checkpoints, []);
  assert.deepEqual(playback, []);
  assert.equal(fixture.mediaErrors(), 0);
  assert.equal(fixture.connection.getCurrentTime(), null);
  assert.equal(fixture.connection.probeHealth(), null);
  assert.equal(fixture.connection.prepareResume(20), false);
  assert.equal(fixture.connection.replay(), false);
});

test("leaving before the API arrives cannot create an orphan player", async (t) => {
  let resolveApi;
  const api = new Promise((resolve) => { resolveApi = resolve; });
  const fixture = await setup(t, { loadApi: () => api });
  fixture.connection.dispose();
  resolveApi();
  await Promise.resolve();
  assert.equal(fixture.created(), 0);
  assert.deepEqual(fixture.states, []);
});

test("pause checkpoints use the ready player's real clock and never infer completion", async (t) => {
  const checkpoints = [];
  const fixture = await setup(t, { onPositionCheckpoint: seconds => checkpoints.push(seconds) });
  fixture.events.onStateChange({ data: 2 });
  assert.deepEqual(checkpoints, [], "unready players cannot fabricate a position");
  fixture.events.onReady();
  for (const data of [-1, 0, 1, 3, 5]) fixture.events.onStateChange({ data });
  assert.deepEqual(checkpoints, []);
  fixture.events.onStateChange({ data: 2 });
  assert.deepEqual(checkpoints, [42]);
  fixture.connection.dispose();
  fixture.events.onStateChange({ data: 2 });
  assert.deepEqual(checkpoints, [42], "late pause events cannot write after disposal");
});

test("only a ready current player can report the end and restart of playback", async (t) => {
  const playback = [];
  const fixture = await setup(t, { onPlaybackStateChange: (state) => playback.push(state) });
  fixture.events.onStateChange({ data: 0 });
  assert.deepEqual(playback, []);
  fixture.events.onReady();
  fixture.events.onStateChange({ data: 0 });
  fixture.events.onStateChange({ data: 3 });
  fixture.events.onStateChange({ data: 1 });
  assert.deepEqual(playback, ["ended", "playing"]);
  fixture.connection.dispose();
  fixture.events.onStateChange({ data: 0 });
  assert.deepEqual(playback, ["ended", "playing"]);
});

test("explicit YouTube replay uses the existing ready player without a checkpoint or remount", async (t) => {
  let events;
  const calls = [];
  const fixture = await setup(t, {
    createPlayer: (handlers) => {
      events = handlers;
      return {
        destroy() { calls.push("destroy"); },
        getCurrentTime: () => 240,
        seekTo(seconds, allowSeekAhead) { calls.push(["seek", seconds, allowSeekAhead]); },
        playVideo() { calls.push("play"); },
      };
    },
    onPositionCheckpoint: () => calls.push("checkpoint"),
  });
  assert.equal(fixture.connection.replay?.(), false);
  events.onReady();
  events.onStateChange({ data: 0 });
  assert.deepEqual(calls, [], "An ended event never requests replay");
  assert.equal(fixture.connection.replay?.(), true);
  assert.deepEqual(calls, [["seek", 0, true], "play"]);
  fixture.connection.dispose();
  assert.equal(fixture.connection.replay?.(), false);
  assert.deepEqual(calls, [["seek", 0, true], "play", "destroy"]);
});

test("invalid and failed media clocks do not create pause checkpoints", async (t) => {
  const checkpoints = [];
  let events;
  const fixture = await setup(t, {
    createPlayer: handlers => {
      events = handlers;
      return { destroy() {}, getCurrentTime: () => NaN, seekTo() {} };
    },
    onPositionCheckpoint: seconds => checkpoints.push(seconds),
  });
  events.onReady();
  events.onStateChange({ data: 2 });
  events.onError();
  events.onStateChange({ data: 2 });
  assert.deepEqual(checkpoints, []);
  fixture.connection.dispose();
});

for (const clock of [NaN, Infinity, -1, "throw"]) {
  test(`a resume probe exposes an unreadable ready clock (${clock}) without replacing the player`, async (t) => {
    let value = 42;
    let events;
    let destroyed = 0;
    const fixture = await setup(t, { createPlayer(handlers) {
      events = handlers;
      return { destroy() { destroyed += 1; }, getCurrentTime() {
        if (value === "throw") throw new Error("suspended frame");
        return value;
      }, seekTo() {} };
    } });
    events.onReady(); value = clock;
    assert.equal(fixture.connection.probeHealth(), null);
    assert.deepEqual(fixture.states, ["ready", "unavailable"]);
    assert.equal(fixture.connection.getCurrentTime(), null);
    assert.equal(destroyed, 0, "The native iframe stays intact until the learner retries");
    assert.equal(fixture.mediaErrors(), 0);
  });
}

test("paused and unchanged real clocks stay healthy and probing never seeks or infers completion", async (t) => {
  const fixture = await setup(t);
  fixture.events.onReady();
  for (let index = 0; index < 5; index += 1) assert.equal(fixture.connection.probeHealth(), 42);
  assert.deepEqual(fixture.states, ["ready"]);
  assert.deepEqual(fixture.seeks, []);
  assert.equal(fixture.created(), 1);
});

test("a resumed connection can recover readiness on a real clock without replaying its initial seek", async (t) => {
  let value = 90;
  let events;
  const seeks = [];
  const fixture = await setup(t, { createPlayer(handlers) {
    events = handlers;
    return { destroy() {}, getCurrentTime: () => value, getPlayerState: () => 2, seekTo: seconds => seeks.push(seconds) };
  }, getResumePosition: () => 25 });
  events.onReady(); value = NaN;
  assert.equal(fixture.connection.probeHealth(), null);
  value = 120;
  assert.equal(fixture.connection.probeHealth(), 120);
  assert.deepEqual(fixture.states, ["ready", "unavailable", "ready"]);
  assert.deepEqual(seeks, [25]);
  assert.equal(fixture.connection.getCurrentTime(), 120);
});

test("probes never manufacture readiness before initialization or after disposal/media error", async (t) => {
  const fixture = await setup(t);
  assert.equal(fixture.connection.probeHealth(), null);
  assert.deepEqual(fixture.states, []);
  fixture.events.onReady(); fixture.events.onError();
  assert.equal(fixture.connection.probeHealth(), null);
  fixture.connection.dispose();
  assert.equal(fixture.connection.probeHealth(), null);
  assert.deepEqual(fixture.states, ["ready"]);
});

test("a real zero-second clock is a healthy paused or restarted player", async (t) => {
  let events;
  const fixture = await setup(t, { createPlayer(handlers) {
    events = handlers;
    return { destroy() {}, getCurrentTime: () => 0, seekTo() {} };
  } });
  events.onReady();
  assert.equal(fixture.connection.probeHealth(), 0);
  assert.deepEqual(fixture.states, ["ready"]);
});
