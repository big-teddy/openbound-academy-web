import type { HomeCatalog } from "./catalog.ts";

export type LocalQaCatalog = HomeCatalog & { comparisonBase?: HomeCatalog };
export type LocalRollingSnapshot = "previous" | "current";

// Public builds use this inert entry, regardless of runtime flags.
// Only next dev and the isolated browser harness substitute the QA adapter.
export const getLocalQaCatalog: (
  snapshot?: LocalRollingSnapshot,
  view?: "admin-comparison",
) => LocalQaCatalog | null = () => null;
