import Link from "next/link";
import type { ReactNode } from "react";
import { DocumentOutline } from "./document-outline";
import { DiscoveryShell } from "@/components/discovery/discovery-shell";
import { getPublishedCatalog } from "@/data/catalog-server";
import { OPENBOUND_POLICY_VERSION } from "@/lib/site";
import { getViewer } from "@/lib/supabase/server";

type TrustPageId =
  | "about"
  | "privacy"
  | "terms"
  | "copyright"
  | "accessibility"
  | "contact";

const trustNavigation: Array<{
  id: TrustPageId;
  href: string;
  label: string;
}> = [
  { id: "about", href: "/about", label: "서비스 소개" },
  { id: "privacy", href: "/privacy", label: "개인정보" },
  { id: "terms", href: "/terms", label: "이용약관" },
  { id: "copyright", href: "/copyright", label: "저작권·정정" },
  { id: "accessibility", href: "/accessibility", label: "접근성" },
  { id: "contact", href: "/contact", label: "문의" },
];

export async function TrustLayout({
  current,
  title,
  summary,
  children,
}: {
  current: TrustPageId;
  eyebrow: string;
  title: string;
  summary: string;
  children: ReactNode;
}) {
  const [viewer, catalog] = await Promise.all([
    getViewer(),
    getPublishedCatalog(),
  ]);

  return (
    <DiscoveryShell viewer={viewer} catalog={catalog} active="trust" requiresCatalog={false}>
      <main id="main-content" className="trust-main">
        <header className="trust-hero">
          <h1>{title}</h1>
          <p>{summary}</p>
        </header>

        <div className="trust-layout">
          <nav className="trust-navigation" aria-label="서비스 정책">
            {trustNavigation.map((item) => (
              <Link
                href={item.href}
                key={item.id}
                className={item.id === current ? "is-active" : ""}
                aria-current={item.id === current ? "page" : undefined}
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <article className="trust-article"><DocumentOutline>{children}</DocumentOutline><p className="trust-version">정책 버전 {OPENBOUND_POLICY_VERSION}</p></article>
        </div>
      </main>
    </DiscoveryShell>
  );
}
