import { lectureReviewSignals } from "./index.mjs";
import schema from "./recordings.schema.json" with { type: "json" };

const { version, recordings } = schema.properties;
const fields = recordings.items.properties;
const idPattern = new RegExp(fields.id.pattern, "u");

function exactFields(row, keys) {
  return row !== null && typeof row === "object" && !Array.isArray(row)
    && keys.length === Object.keys(row).length && keys.every(key => Object.hasOwn(row, key));
}

/** Check a batch without contacting any host or including the input titles in the report. */
export function reviewRecordings(input) {
  if (!exactFields(input, schema.required) || input.version !== version.const ||
      !Array.isArray(input.recordings) || input.recordings.length < recordings.minItems ||
      input.recordings.length > recordings.maxItems) {
    throw new TypeError("Expected a version 1 batch of 1–1000 recordings.");
  }
  const seen = new Set();
  const results = [];
  for (const [index, row] of input.recordings.entries()) {
    const at = "Recording " + (index + 1);
    if (!exactFields(row, recordings.items.required)) {
      throw new TypeError(at + ": supply only id, title and durationSeconds.");
    }
    const { id, title, durationSeconds } = row;
    if (typeof id !== "string" || !idPattern.test(id) || seen.has(id)) {
      throw new TypeError(at + ": use a unique ID of 1–64 letters, digits, underscores or hyphens.");
    }
    if (typeof title !== "string" || !title.trim() || [...title].length > fields.title.maxLength) {
      throw new TypeError(at + ": supply a nonblank title up to 500 characters.");
    }
    if (durationSeconds !== null && (!Number.isSafeInteger(durationSeconds) || durationSeconds <= 0)) {
      throw new TypeError(at + ": durationSeconds must be a positive integer or null.");
    }
    seen.add(id);
    results.push({ id, signals: lectureReviewSignals(title, durationSeconds) });
  }
  return { version: version.const, reviewState: "pending", publicationEligible: false, results };
}
