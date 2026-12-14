import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants.js";
import { resolve } from "node:path";

const isDevelopment = process.env.NODE_ENV !== "production";

function readOrigin(value: string | undefined) {
  try {
    return value ? new URL(value).origin : null;
  } catch {
    return null;
  }
}

const supabaseOrigin = readOrigin(process.env.NEXT_PUBLIC_SUPABASE_URL);
const supabaseRealtimeOrigin = supabaseOrigin?.replace(/^https:/, "wss:") ?? null;
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDevelopment ? " 'unsafe-eval'" : ""} https://challenges.cloudflare.com https://www.youtube.com/iframe_api https://www.youtube.com/s/player/ https://s.ytimg.com/yts/jsbin/`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://i.ytimg.com https://*.ytimg.com",
  "font-src 'self' data:",
  [
    "connect-src 'self'",
    supabaseOrigin,
    supabaseRealtimeOrigin,
    "https://challenges.cloudflare.com",
  ].filter(Boolean).join(" "),
  "frame-src https://www.youtube-nocookie.com https://www.youtube.com https://challenges.cloudflare.com",
  [
    "media-src 'self' blob:",
    "https://media.podcasts.ox.ac.uk/philfac/2018_millican_genphil/",
    "https://archive.org/download/MIT8.01F16/",
    // MIT's verified Archive files redirect here. Browsers still match the
    // hostname after a redirect, but may not enforce the path.
    "https://dn710307.ca.archive.org/0/items/MIT8.01F16/",
  ].join(" "),
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  ...(isDevelopment ? [] : ["upgrade-insecure-requests"]),
].join("; ");

const deniedPermissions = "camera=(), microphone=(), geolocation=(), payment=(), usb=()";

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-DNS-Prefetch-Control", value: "off" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
  {
    key: "Permissions-Policy",
    value: `${deniedPermissions}, browsing-topics=()`,
  },
  ...(isDevelopment
    ? []
    : [
        {
          key: "Strict-Transport-Security",
          value: "max-age=63072000; includeSubDomains; preload",
        },
      ]),
];

const nextConfig: NextConfig = {
  agentRules: false,
  allowedDevOrigins: ["[::1]", "127.0.0.1", "localhost"],
  poweredByHeader: false,
  reactStrictMode: true,
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "i.ytimg.com",
        pathname: "/vi/**",
      },
    ],
  },
  experimental: {
    optimizePackageImports: ["@phosphor-icons/react"],
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
      // Older engines can still implement Topics. Keep their opt-out, including
      // when hints are absent. Only override top-level documents for Chromium
      // versions known to reject the retired feature (reproduced in 159).
      {
        source: "/:path*",
        has: [
          { type: "header", key: "sec-fetch-dest", value: "document" },
          {
            type: "header",
            key: "sec-ch-ua",
            value: '(?:.*, *)?"Chromium";v="(?:159|1[6-9][0-9]|[2-9][0-9]{2})"(?:,.*)?',
          },
        ],
        headers: [{ key: "Permissions-Policy", value: deniedPermissions }],
      },
    ];
  },
};

export default function configureNext(phase: string): NextConfig {
  // Production builds always resolve the inert source files. Ordinary env
  // flags cannot add a fixture dependency, even on a non-Vercel build.
  if (phase !== PHASE_DEVELOPMENT_SERVER || process.env.VERCEL || process.env.VERCEL_ENV) {
    return nextConfig;
  }
  const developmentEntries = {
    "@/data/catalog-qa-entry": "./src/data/local-qa-catalog.ts",
    "@/data/admin-preview-entry": "./src/data/admin-observability-preview.json",
  };
  return {
    ...nextConfig,
    turbopack: { resolveAlias: developmentEntries },
    webpack(config, { dir }) {
      for (const [entry, source] of Object.entries(developmentEntries)) {
        // Next's Webpack paths plugin resolves @/* before Webpack aliases.
        const resolvedEntry = resolve(dir, "src", entry.slice(2));
        config.resolve.alias[`${resolvedEntry}$`] = resolve(dir, source);
      }
      return config;
    },
  };
}
