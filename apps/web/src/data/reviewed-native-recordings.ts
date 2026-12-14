import type { LessonPlayback } from "./catalog.ts";

type NativeRecording = Extract<LessonPlayback, { kind: "video" }>;
type ReviewedRecording = { providerLabel: string; introduction: boolean; seconds?: number };

// These exact recordings are backed by the reviewed official series and
// supported by the player CSP. Matching a host or an .mp4 suffix is not proof.
// Oxford: https://podcasts.ox.ac.uk/series/general-philosophy-2018
const reviewedNativeRecordings = new Map<string, ReviewedRecording>([
  // Oxford's 2018 episode pages, in lecture order (not the reverse archive order).
  ...[3227, 2957, 3183, 3197, 3428, 3360, 3136, 3210].map((seconds, index) => [
    `https://media.podcasts.ox.ac.uk/philfac/2018_millican_genphil/GenPhil_2018_MT_${index + 1}.mp4`,
    { providerLabel: "University of Oxford Podcasts", introduction: false, seconds },
  ] as const),
  ...[5, 6].map((week) => [
    `https://archive.org/download/MIT8.01F16/MIT8_01F16_W0${week}Intro_360p.mp4`,
    { providerLabel: "MIT OpenCourseWare archive", introduction: true },
  ] as const),
]);

export function getReviewedNativeRecording(playback: NativeRecording) {
  const review = reviewedNativeRecordings.get(playback.mediaUrl);
  return review?.providerLabel === playback.providerLabel ? review : undefined;
}
