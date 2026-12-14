export function lectureReviewSignals(
  title: string | undefined,
  seconds: number | null,
): ("preview-marker" | "orientation-marker" | "short-recording" | "unknown-runtime")[];
