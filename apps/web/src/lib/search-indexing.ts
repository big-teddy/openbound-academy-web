import type { Metadata } from "next";
import type { HomeCatalog } from "@/data/catalog";
import { readPublicCanonicalOrigin } from "./public-canonical-origin.mjs";

// A preview can have the same public URL as production. Never advertise
// preview paths, nor the localhost origin used to resolve development links.
export function getIndexingOrigin() {
  if ((process.env.VERCEL || process.env.VERCEL_ENV) &&
      process.env.VERCEL_ENV !== "production") return null;
  return readPublicCanonicalOrigin(process.env.NEXT_PUBLIC_SITE_URL);
}

type SearchMetadata = Pick<Metadata, "alternates" | "robots">;
const hidden: SearchMetadata = { robots: { index: false, follow: false } };

export function publicSearchMetadata(path: string): SearchMetadata {
  return getIndexingOrigin() ? { alternates: { canonical: path } } : hidden;
}

export function catalogSearchMetadata(
  path: string,
  catalog: Pick<HomeCatalog, "source" | "courses" | "localPreview">,
): SearchMetadata {
  // Use the same request-cached catalog the learner sees, not a second
  // projection that can succeed or fail independently during an outage.
  return catalog.source === "supabase" && !catalog.localPreview && catalog.courses.length > 0
    ? publicSearchMetadata(path)
    : hidden;
}
