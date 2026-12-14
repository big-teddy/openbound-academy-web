import type { MetadataRoute } from "next";
import { getIndexingOrigin } from "@/lib/search-indexing";

export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  const origin = getIndexingOrigin();
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        "/account",
        "/api/",
        "/auth/",
        "/learn/",
        "/my-learning",
        "/search",
        "/settings",
      ],
    },
    ...(origin ? { sitemap: `${origin}/sitemap.xml` } : {}),
  };
}
