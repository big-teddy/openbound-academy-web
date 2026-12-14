/** Flags to investigate, never a publication or completeness decision. */
export function lectureReviewSignals(
  title: string | undefined,
  seconds: number | null,
): ("preview-marker" | "orientation-marker" | "short-recording" | "unknown-runtime")[];
