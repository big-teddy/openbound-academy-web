"use client";

import {
  ArrowLeft,
  ArrowRight,
  ArrowClockwise,
  ArrowSquareOut,
  CheckCircle,
  ShieldCheck,
  WarningCircle,
} from "@phosphor-icons/react";
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import type { Course, Lesson } from "@/data/catalog";
import { displayOutlineLabel } from "@/data/course-outline";
import { getCourseTitle } from "@/data/course-localization";
import { LEARNING_SESSION_RESUMED_EVENT } from "@/lib/auth/learning-resume";
import {
  connectYouTubePlayer,
  type NoteSeekResult,
  type YouTubeConnection,
  type YouTubePlayer,
  type YouTubePlayerEvents,
} from "@/lib/learning/youtube-player-connection";

type YouTubePlayerConstructor = new (
  element: HTMLIFrameElement,
  options: {
    events: YouTubePlayerEvents;
  },
) => YouTubePlayer;

declare global {
  interface Window {
    YT?: { Player: YouTubePlayerConstructor };
    onYouTubeIframeAPIReady?: () => void;
  }
}

let youtubeApiPromise: Promise<void> | null = null;

function loadYouTubeApi() {
  if (window.YT?.Player) return Promise.resolve();
  if (youtubeApiPromise) return youtubeApiPromise;

  youtubeApiPromise = new Promise<void>((resolve, reject) => {
    let script = document.querySelector<HTMLScriptElement>(
      'script[src="https://www.youtube.com/iframe_api"]',
    );
    let settled = false;
    const previousReady = window.onYouTubeIframeAPIReady;
    const timeout = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      script?.removeEventListener("error", handleError);
      script?.remove();
      reject(new Error("youtube_iframe_api_timeout"));
    }, 12_000);
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      script?.removeEventListener("error", handleError);
      resolve();
    };
    const handleError = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      script?.remove();
      reject(new Error("youtube_iframe_api_unavailable"));
    };
    window.onYouTubeIframeAPIReady = () => {
      previousReady?.();
      finish();
    };

    if (!script) {
      script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.async = true;
      document.head.appendChild(script);
    }
    script.addEventListener("error", handleError, { once: true });
  }).catch((error) => {
    youtubeApiPromise = null;
    throw error;
  });

  return youtubeApiPromise;
}

export type LecturePlayerHandle = {
  focus: (options?: { reveal?: boolean }) => void;
  getCurrentTime: () => number | null;
  seekTo: (seconds: number) => NoteSeekResult;
};

function readNativeVideoClock(video: HTMLVideoElement | null) {
  // Before HAVE_METADATA, a new element's zero is not a playback observation.
  return video && video.readyState >= 1 ? video.currentTime : null;
}

function getSourceHostname(sourceUrl: string) {
  try { return new URL(sourceUrl).hostname; }
  catch { return null; }
}

type EmbeddedLecturePlayerProps = {
  course: Course;
  lesson: Lesson;
  completed: boolean;
  completionPending?: boolean;
  progressReady?: boolean;
  accountRequired?: boolean;
  initialPositionSeconds: number;
  entryNoteSeconds?: number | null;
  nextLabel: string;
  nextDescriptionId?: string;
  onNext: (invoker: HTMLButtonElement) => void;
  onPrevious: () => void;
  onToggleComplete: () => void;
  previousDisabled: boolean;
  onPositionCheckpoint?: (seconds: number) => void;
  onPlaybackRunStart?: () => void;
};

export const EmbeddedLecturePlayer = forwardRef<
  LecturePlayerHandle,
  EmbeddedLecturePlayerProps
>(function EmbeddedLecturePlayer(
  {
    course,
    lesson,
    completed,
    completionPending = false,
    progressReady = true,
    accountRequired = false,
    initialPositionSeconds,
    entryNoteSeconds = null,
    nextLabel,
    nextDescriptionId,
    onNext,
    onPrevious,
    onToggleComplete,
    previousDisabled,
    onPositionCheckpoint,
    onPlaybackRunStart,
  },
  ref,
) {
  const [mediaFailed, setMediaFailed] = useState(false);
  const [nativeAction, setNativeAction] = useState<"play" | "pause" | "blocked">("play");
  const [connectionState, setConnectionState] = useState<"loading" | "ready" | "unavailable">("loading");
  const [playbackAttempt, setPlaybackAttempt] = useState(0);
  const [playbackEnd, setPlaybackEnd] = useState<"ended" | "replay-failed" | null>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const nativeRetryRef = useRef<HTMLButtonElement>(null);
  const attachNativeVideo = useCallback((video: HTMLVideoElement | null) => {
    videoRef.current = video;
    // SSR can start fetching before React hydrates. Read any error that
    // fired before the onError handler was attached.
    if (video?.error) setMediaFailed(true);
  }, []);
  const youtubeConnectionRef = useRef<YouTubeConnection | null>(null);
  const positionCheckpointRef = useRef(onPositionCheckpoint);
  const playbackRunStartRef = useRef(onPlaybackRunStart);

  useEffect(() => {
    positionCheckpointRef.current = onPositionCheckpoint;
    playbackRunStartRef.current = onPlaybackRunStart;
  }, [onPositionCheckpoint, onPlaybackRunStart]);

  const playback = lesson.playback;
  const youtubeVideoId = playback.kind === "youtube" ? playback.videoId : null;
  const externalOnly = playback.kind === "external";
  const ageRestricted = externalOnly && playback.reason === "age-restricted";
  const externalHostname = externalOnly ? getSourceHostname(playback.sourceUrl) : null;
  const showFallback = externalOnly || mediaFailed;
  const resumePosition = entryNoteSeconds ?? (Number.isFinite(initialPositionSeconds)
    ? Math.max(0, Math.floor(initialPositionSeconds))
    : 0);
  const resumePositionRef = useRef(resumePosition);
  // Looking up a note is not a viewing session. Until Play, this cue is
  // not an observed checkpoint and must not replace the existing resume.
  const entryCueRef = useRef(entryNoteSeconds);
  const noteCueVideoIdRef = useRef<string | null>(null);
  const lastObservedPositionRef = useRef<number | null>(null);
  const nativeRetryPositionRef = useRef<number | null>(null);
  const observePosition = useCallback((seconds: number | null) => {
    if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return null;
    lastObservedPositionRef.current = seconds;
    return seconds;
  }, []);
  const readCurrentPosition = useCallback(() => {
    if (playback.kind === "video") {
      if (entryCueRef.current !== null) return null;
      return observePosition(readNativeVideoClock(videoRef.current));
    }
    if (playback.kind === "youtube") {
      return observePosition(youtubeConnectionRef.current?.getCurrentTime() ?? null);
    }
    return null;
  }, [observePosition, playback.kind]);

  useEffect(() => {
    // An explicit note cue wins over late automatic resume for this video,
    // even if PLAYING arrives before the provider exposes a usable clock.
    if (youtubeVideoId !== null && noteCueVideoIdRef.current === youtubeVideoId) return;
    noteCueVideoIdRef.current = null;
    resumePositionRef.current = resumePosition;
    lastObservedPositionRef.current = null;
    if (resumePosition < 5 && entryNoteSeconds === null) return;
    if (playback.kind === "video" && videoRef.current) {
      const duration = videoRef.current.duration;
      videoRef.current.currentTime = Number.isFinite(duration)
        ? Math.min(resumePosition, Math.max(0, duration - 1))
        : resumePosition;
    }
    if (playback.kind === "youtube" && entryNoteSeconds === null) {
      // A not-yet-ready player applies this position in its ready callback.
      const connection = youtubeConnectionRef.current;
      if (connection?.videoId === youtubeVideoId) connection.prepareResume(resumePosition);
    }
  }, [playback.kind, resumePosition, youtubeVideoId, entryNoteSeconds]);

  useEffect(() => {
    if (!youtubeVideoId || showFallback || !iframeRef.current) return;
    const frame = iframeRef.current;
    const connection = connectYouTubePlayer({
      videoId: youtubeVideoId,
      loadApi: loadYouTubeApi,
      createPlayer: (events) => {
        if (!window.YT?.Player) throw new Error("youtube_iframe_api_unavailable");
        return new window.YT.Player(frame, { events });
      },
      getResumePosition: () => lastObservedPositionRef.current ?? resumePositionRef.current,
      getEntryNoteSeconds: () => entryCueRef.current,
      onConnectionChange: setConnectionState,
      onMediaError: () => setMediaFailed(true),
      onPlaybackStateChange: (state) => setPlaybackEnd(state === "ended" ? "ended" : null),
      onPlaybackRunStart: () => { entryCueRef.current = null; playbackRunStartRef.current?.(); },
      onPositionCheckpoint: (seconds) => {
        const observed = observePosition(seconds);
        if (observed !== null) positionCheckpointRef.current?.(observed);
      },
    });
    youtubeConnectionRef.current = connection;

    return () => {
      connection.dispose();
      if (youtubeConnectionRef.current === connection) youtubeConnectionRef.current = null;
    };
  }, [youtubeVideoId, showFallback, playbackAttempt, observePosition]);

  useEffect(() => {
    if (playback.kind !== "youtube" || showFallback) return;
    const probe = () => observePosition(youtubeConnectionRef.current?.probeHealth() ?? null);
    window.addEventListener(LEARNING_SESSION_RESUMED_EVENT, probe);
    return () => window.removeEventListener(LEARNING_SESSION_RESUMED_EVENT, probe);
  }, [observePosition, playback.kind, showFallback]);

  // A slow origin can keep loading without firing "error". Keep the original
  // element alive: it may still become ready without a retry. An idle browser
  // that chose not to preload is not an outage.
  const nativeUrl = playback.kind === "video" ? playback.mediaUrl : null;
  useEffect(() => {
    const video = videoRef.current;
    if (!nativeUrl || showFallback || !video || video.readyState >= 1 || connectionState !== "loading") return;
    const timeout = window.setTimeout(() => {
      if (videoRef.current === video && !video.error && video.readyState === 0 &&
        video.networkState === video.NETWORK_LOADING) setConnectionState("unavailable");
    }, 12_000);
    return () => window.clearTimeout(timeout);
  }, [nativeUrl, showFallback, playbackAttempt, connectionState]);

  const retryPlayback = () => {
    // Rebuild only on request, preserving the most recent real clock even if
    // the suspended connection is no longer readable. Do not auto-play.
    const seconds = playback.kind === "youtube"
      ? observePosition(youtubeConnectionRef.current?.probeHealth() ?? null)
      : readCurrentPosition();
    if (seconds !== null) positionCheckpointRef.current?.(seconds);
    if (playback.kind === "video") {
      nativeRetryPositionRef.current ??= lastObservedPositionRef.current;
    }
    setMediaFailed(false);
    setNativeAction("play");
    setPlaybackEnd(null);
    setConnectionState("loading");
    setPlaybackAttempt((attempt) => attempt + 1);
    // The retry button disappears while connecting; retain keyboard context.
    shellRef.current?.focus();
  };

  // Use a real button rather than overriding keys on the browser's media
  // controls. The media element still owns the clock and all checkpoints.
  const toggleNativePlayback = async () => {
    const video = videoRef.current;
    if (!video) return;
    if (!video.paused) {
      video.pause();
      return;
    }
    try {
      await video.play();
    } catch (error) {
      if (videoRef.current !== video || !video.paused || (error as Error)?.name === "AbortError") return;
      setNativeAction("blocked");
    }
  };

  const replayPlayback = () => {
    if (!playbackEnd || showFallback) return;
    if (playback.kind === "youtube") {
      if (youtubeConnectionRef.current?.replay()) shellRef.current?.focus();
      else setPlaybackEnd("replay-failed");
      return;
    }
    const video = videoRef.current;
    if (!video || video.readyState < 1) {
      setPlaybackEnd("replay-failed");
      return;
    }
    try {
      video.currentTime = 0;
      const playbackRequest = video.play();
      // The control goes away on the play event. Keep focus in the player.
      shellRef.current?.focus();
      void playbackRequest.catch(() => {
        if (videoRef.current === video) setPlaybackEnd((current) => current === null ? null : "replay-failed");
      });
    } catch {
      setPlaybackEnd("replay-failed");
    }
  };

  useImperativeHandle(
    ref,
    () => ({
      focus: (options) => {
        if (options?.reveal) shellRef.current?.scrollIntoView({ block: "start", behavior: "instant" });
        shellRef.current?.focus({ preventScroll: true });
      },
      getCurrentTime: readCurrentPosition,
      seekTo: (seconds: number) => {
        if (playback.kind === "video" && videoRef.current) {
          videoRef.current.currentTime = seconds;
          return "seeked";
        }
        if (playback.kind === "youtube") {
          const result = youtubeConnectionRef.current?.seekFromNote(seconds) ?? "unavailable";
          if (result === "cued") {
            noteCueVideoIdRef.current = playback.videoId;
            setPlaybackEnd(null);
          }
          return result;
        }
        return "unavailable";
      },
    }),
    [playback, readCurrentPosition],
  );

  return (
    <section className="embedded-lesson" aria-labelledby="active-lesson-title" data-playback-fallback={showFallback || undefined}>
      <div
        className="embedded-player-shell"
        ref={shellRef}
        tabIndex={-1}
        aria-label="학습 영상"
      >
        {playback.kind === "youtube" && !showFallback ? (
          <iframe
            key={`${playback.videoId}-${playbackAttempt}`}
            ref={iframeRef}
            src={`https://www.youtube-nocookie.com/embed/${playback.videoId}?enablejsapi=1&rel=0&playsinline=1`}
            title={`${getCourseTitle(course)} — ${lesson.title}`}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            referrerPolicy="strict-origin-when-cross-origin"
            allowFullScreen
          />
        ) : null}

        {playback.kind === "video" && !showFallback ? (
          <button type="button" className="native-player-key" onClick={toggleNativePlayback}>
            {nativeAction === "pause" ? "영상 일시정지" : "영상 재생"}
          </button>
        ) : null}

        {playback.kind === "video" && !showFallback ? (
          <video
            key={`${playback.mediaUrl}-${playbackAttempt}`}
            ref={attachNativeVideo}
            aria-label={`${getCourseTitle(course)} — ${lesson.title}`}
            controls
            playsInline
            src={playback.mediaUrl}
            preload="metadata"
            poster={course.thumbnail.url}
            onLoadedMetadata={(event) => {
              const video = event.currentTarget;
              if (videoRef.current !== video) return;
              const retry = nativeRetryRef.current;
              if (retry && retry.ownerDocument?.activeElement === retry) shellRef.current?.focus({ preventScroll: true });
              setConnectionState("ready");
              const retryPosition = nativeRetryPositionRef.current;
              nativeRetryPositionRef.current = null;
              if (retryPosition === null && resumePosition < 5 && entryNoteSeconds === null) return;
              const position = retryPosition ?? resumePosition;
              const duration = video.duration;
              video.currentTime = Number.isFinite(duration)
                ? Math.min(position, Math.max(0, duration - 1))
                : position;
            }}
            onError={(event) => {
              if (videoRef.current !== event.currentTarget) return;
              // Only reclaim focus from controls that this error will remove.
              const active = event.currentTarget.ownerDocument?.activeElement;
              const shell = shellRef.current;
              if (active && shell && (shell.contains(active) || active === nativeRetryRef.current)) {
                shell.focus({ preventScroll: true });
              }
              setMediaFailed(true);
            }}
            onEnded={(event) => {
              if (videoRef.current !== event.currentTarget) return;
              setNativeAction("play");
              setPlaybackEnd("ended");
            }}
            onPlay={(event) => {
              if (videoRef.current !== event.currentTarget) return;
              setNativeAction("pause");
              entryCueRef.current = null;
              setPlaybackEnd(null);
            }}
            onPause={(event) => {
              if (videoRef.current === event.currentTarget) setNativeAction("play");
              if (entryCueRef.current !== null) return;
              const seconds = observePosition(readNativeVideoClock(event.currentTarget));
              if (seconds !== null) onPositionCheckpoint?.(seconds);
            }}
            onSeeked={(event) => {
              if (entryCueRef.current !== null) return;
              const seconds = observePosition(readNativeVideoClock(event.currentTarget));
              if (seconds !== null) onPositionCheckpoint?.(seconds);
            }}
          >
            브라우저가 이 학습 영상을 재생하지 못했습니다.
          </video>
        ) : null}

        {showFallback ? (
          <div className="embedded-player-fallback" role="status">
            {externalOnly && !ageRestricted ? <ShieldCheck weight="duotone" aria-hidden="true" /> : <WarningCircle weight="duotone" aria-hidden="true" />}
            <strong>{ageRestricted ? "YouTube 연령 제한으로 이곳에서 재생할 수 없습니다."
              : externalOnly ? "이 회차는 공식 출처에서 재생됩니다."
                : "이 회차의 내장 재생을 불러오지 못했습니다."}</strong>
            <p id={externalOnly ? "external-lecture-playback-description" : undefined}>
              {ageRestricted ? (
                <>공식 대본은 새 탭에서 열립니다. 대본을 열어도 완료 상태는 바뀌지 않습니다.</>
              ) : externalOnly ? (
                <>
                  외부에서 본 위치와 완료 여부는 자동으로 저장되지 않습니다. 시청 후 이 탭에서 학습 완료를 표시하세요.
                  {externalHostname ? <> 새 탭에서 열립니다 (<bdi>{externalHostname}</bdi>).</> : " 새 탭에서 열립니다."}
                </>
              ) : "연결을 다시 시도해 주세요. 문제가 계속되면 공식 제공처에서 이 회차를 확인할 수 있습니다."}
            </p>
            {!externalOnly ? (
              <button type="button" onClick={retryPlayback}>
                <ArrowClockwise weight="bold" /> 다시 재생 시도
              </button>
            ) : null}
            <a href={playback.sourceUrl} target="_blank" rel="noreferrer"
              aria-describedby={externalOnly ? "external-lecture-playback-description" : undefined}>
              {ageRestricted ? "공식 대본 열기" : externalOnly ? "공식 출처 열기" : "공식 회차 열기"} <ArrowSquareOut weight="bold" aria-hidden="true" />
            </a>
          </div>
        ) : null}
      </div>

      {playback.kind === "video" && !showFallback && connectionState === "unavailable" ? (
        <div className="player-connection-notice" role="status">
          <p>영상 연결이 늦어지고 있습니다.</p>
          <button type="button" ref={nativeRetryRef} onClick={retryPlayback}>영상 연결 다시 시도</button>
        </div>
      ) : playback.kind === "video" && !showFallback && nativeAction === "blocked" ? (
        <div className="player-connection-notice" role="status">
          <p>재생을 시작하지 못했습니다. 영상의 기본 재생 버튼을 사용해 주세요.</p>
        </div>
      ) : null}

      {playback.kind === "youtube" && connectionState !== "ready" && !showFallback ? (
        <div className="player-connection-notice" role="status">
          {connectionState === "loading" ? <p>YouTube 영상에 연결하고 있습니다.</p> : <>
            <p>영상 연결을 확인하지 못했습니다. 화면이 비어 있거나 이어보기가 작동하지 않으면 다시 시도해 주세요.</p>
            <button type="button" onClick={retryPlayback}>영상 연결 다시 시도</button>
          </>}
        </div>
      ) : null}

      {playbackEnd && !showFallback && (playback.kind === "video" || connectionState === "ready") ? (
        <div className="player-connection-notice">
          <p role="status">{playbackEnd === "replay-failed"
            ? "처음부터 재생하지 못했습니다. 다시 보기를 누르거나 영상의 재생 버튼을 사용하세요."
            : "영상 재생이 끝났습니다."}</p>
          <button type="button" onClick={replayPlayback}>
            <ArrowClockwise weight="bold" aria-hidden="true" /> 처음부터 다시 보기
          </button>
        </div>
      ) : null}

      <div className="embedded-player-meta">
        <div className="embedded-player-copy">
          <span className="official-source-badge">
            <ShieldCheck weight="fill" />
            <span className="official-source-label is-desktop">
              {playback.providerLabel} · 공식 공개강의
            </span>
            <span className="official-source-label is-mobile">
              {playback.providerLabel}
            </span>
          </span>
          <p className="embedded-player-context">{getCourseTitle(course)} · {displayOutlineLabel(lesson.sourceLabel)}</p>
          <h1 id="active-lesson-title" tabIndex={-1}>{lesson.title}</h1>
          <small>{course.source}</small>
        </div>
        <div className={nextDescriptionId ? "embedded-player-actions has-next-recovery" : "embedded-player-actions"}>
          <button
            type="button"
            className="previous-lecture-action"
            onClick={onPrevious}
            disabled={previousDisabled}
            aria-label="이전 회차"
          >
            <ArrowLeft weight="bold" />
          </button>
          <button
            type="button"
            className={completed ? "is-complete" : ""}
            onClick={onToggleComplete}
            disabled={completionPending || !progressReady}
            aria-busy={completionPending || undefined}
            aria-pressed={completed}
          >
            <CheckCircle weight="fill" />
            {!progressReady ? accountRequired ? "로그인 후 완료 표시" : "학습 기록 확인 중" : completionPending ? "완료 상태 저장 중" : completed ? "완료 표시 취소" : ageRestricted ? "대본 학습 완료" : "학습 완료"}
          </button>
          <button
            type="button"
            className="next-lecture-action"
            onClick={(event) => onNext(event.currentTarget)}
            disabled={completionPending || !progressReady}
            aria-describedby={nextDescriptionId}
          >
            <span>{nextLabel}</span> <ArrowRight weight="bold" aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>
  );
});
