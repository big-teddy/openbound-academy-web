export type YouTubePlayer = {
  destroy: () => void;
  getCurrentTime: () => number;
  getPlayerState: () => number;
  cueVideoById: (options: { videoId: string; startSeconds: number }) => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  playVideo: () => void;
};

export type YouTubePlayerEvents = {
  onReady: () => void;
  onError: () => void;
  onStateChange: (event: { data: number }) => void;
};

export type YouTubeConnection = {
  readonly videoId: string;
  getCurrentTime: () => number | null;
  probeHealth: () => number | null;
  prepareResume: (seconds: number) => boolean;
  seekFromNote: (seconds: number) => NoteSeekResult;
  replay: () => boolean;
  dispose: () => void;
};

export type NoteSeekResult = "seeked" | "cued" | "unavailable";

/** Script availability is not player readiness. Keep the native iframe intact
 * on a connection timeout, allow late recovery, and ignore disposed callbacks. */
export function connectYouTubePlayer({
  videoId,
  loadApi,
  createPlayer,
  getResumePosition,
  getEntryNoteSeconds,
  onConnectionChange,
  onMediaError,
  onPositionCheckpoint,
  onPlaybackStateChange,
  onPlaybackRunStart,
  timeoutMs = 12_000,
}: {
  videoId: string;
  loadApi: () => Promise<void>;
  createPlayer: (events: YouTubePlayerEvents) => YouTubePlayer;
  getResumePosition: () => number;
  getEntryNoteSeconds?: () => number | null;
  onConnectionChange: (state: "ready" | "unavailable") => void;
  onMediaError: () => void;
  onPositionCheckpoint?: (seconds: number) => void;
  onPlaybackStateChange?: (state: "ended" | "playing") => void;
  onPlaybackRunStart?: () => void;
  timeoutMs?: number;
}): YouTubeConnection {
  let disposed = false;
  let ready = false;
  let hasBeenReady = false;
  let mediaFailed = false;
  let pendingCue: "resume" | "note" | null = null;
  let playingRun = false;
  let player: YouTubePlayer | null = null;

  const unavailable = () => {
    if (disposed || mediaFailed) return;
    ready = false;
    onConnectionChange("unavailable");
  };
  const timeout = setTimeout(unavailable, timeoutMs);

  const placePosition = (seconds: number, intent: "resume" | "note", coldEntry = false): NoteSeekResult => {
    if (disposed || !ready || !player || !Number.isFinite(seconds) || seconds < 0) return "unavailable";
    const previousCue = pendingCue;
    try {
      // A note opened from the library is a fresh, deliberately paused cue,
      // even if a late provider callback reports buffering or paused.
      const state = coldEntry ? -1 : player.getPlayerState();
      const pausedBeforePlaying = state === 2 && pendingCue !== null;
      if (state === 1 || (state === 2 && !pausedBeforePlaying)) {
        player.seekTo(seconds, true);
        return "seeked";
      }
      // A seek can start unplayed media. Queue the timestamp instead, keeping
      // the native Play control in charge and the queued clock out of saves.
      if (state === -1 || state === 0 || state === 5 || pausedBeforePlaying) {
        pendingCue = intent;
        player.cueVideoById({ videoId, startSeconds: seconds });
        return "cued";
      }
      return "unavailable";
    } catch {
      pendingCue = previousCue;
      return "unavailable";
    }
  };

  const connection: YouTubeConnection = {
    videoId,
    getCurrentTime: () => {
      if (disposed || !ready || !player || pendingCue) return null;
      try {
        const seconds = player.getCurrentTime();
        return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
      } catch {
        return null;
      }
    },
    probeHealth: () => {
      // Resume is an explicit health check, not a timer or a playback-state
      // guess. A paused/unchanged clock is healthy; an unreadable clock is not.
      if (disposed || mediaFailed || !hasBeenReady || !player || pendingCue) return null;
      try {
        const seconds = player.getCurrentTime();
        if (!Number.isFinite(seconds) || seconds < 0) {
          unavailable();
          return null;
        }
        if (!ready) {
          ready = true;
          onConnectionChange("ready");
        }
        return seconds;
      } catch {
        unavailable();
        return null;
      }
    },
    prepareResume: (seconds) => {
      return seconds >= 5 && pendingCue !== "note" && placePosition(seconds, "resume") !== "unavailable";
    },
    seekFromNote: (seconds) => placePosition(seconds, "note"),
    replay: () => {
      if (disposed || !ready || !player || typeof player.playVideo !== "function") return false;
      try {
        player.seekTo(0, true);
        player.playVideo();
        return true;
      } catch {
        return false;
      }
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      ready = false;
      clearTimeout(timeout);
      const detachedPlayer = player;
      player = null;
      try {
        detachedPlayer?.destroy();
      } catch {
        // A failing iframe teardown must not interrupt the caller's cleanup.
      }
    },
  };

  void loadApi().then(() => {
    if (disposed) return;
    player = createPlayer({
      onReady: () => {
        if (disposed || mediaFailed) return;
        clearTimeout(timeout);
        hasBeenReady = true;
        ready = true;
        onConnectionChange("ready");
        const noteSeconds = getEntryNoteSeconds?.();
        if (noteSeconds != null) {
          if (placePosition(noteSeconds, "note", true) === "unavailable") unavailable();
        } else connection.prepareResume(getResumePosition());
      },
      onError: () => {
        if (disposed || mediaFailed) return;
        clearTimeout(timeout);
        mediaFailed = true;
        ready = false;
        onMediaError();
      },
      onStateChange: ({ data }) => {
        if (data === 1 && !disposed && player) pendingCue = null;
        if (data === 0 || data === 1) {
          if (!disposed && ready && player) {
            if (data === 0) playingRun = false;
            else if (!playingRun) {
              playingRun = true;
              onPlaybackRunStart?.();
            }
            onPlaybackStateChange?.(data === 0 ? "ended" : "playing");
          }
          return;
        }
        // YouTube state 2 is paused. Read the real ready player, never a
        // fabricated clock, and do not infer lesson completion from playback.
        if (data !== 2) return;
        playingRun = false;
        const seconds = connection.getCurrentTime();
        if (seconds !== null) onPositionCheckpoint?.(seconds);
      },
    });
  }).catch(() => {
    clearTimeout(timeout);
    unavailable();
  });

  return connection;
}
