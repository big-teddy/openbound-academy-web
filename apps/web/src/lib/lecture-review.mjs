// Import and display share the same signals. A signal asks for evidence;
// a long runtime alone never grants publication or confirms coverage.
const preview = /\b(?:course trailer|official trailer|course preview|lecture preview|teaser|sneak peek)\b|(?:^|[:|–—-])\s*(?:trailer|preview|highlights?|excerpt)\s*(?:$|[:|–—-])|^\s*\[(?:trailer|preview|teaser)\]|예고편|맛보기|홍보 영상/iu;
const orientation = /\bweek\s*\d+\s*[:–-]?\s*(?:introduction|overview)\b(?!\s+to\b)|(?:^|[:|–—-])\s*course (?:overview|organization|orientation)\s*(?:$|[:|–—-])|\d+주차\s*소개|강좌\s*안내/iu;

export function lectureReviewSignals(title, seconds) {
  const label = String(title ?? "").normalize("NFKC").trim();
  const reasons = [];
  if (preview.test(label)) reasons.push("preview-marker");
  if (orientation.test(label)) reasons.push("orientation-marker");
  if (!Number.isSafeInteger(seconds) || seconds <= 0) reasons.push("unknown-runtime");
  else if (seconds <= 180) reasons.push("short-recording");
  return reasons;
}
