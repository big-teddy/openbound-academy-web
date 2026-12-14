"use client";

import { type ReactNode, useCallback, useState } from "react";
import { AuthSheet } from "@/components/auth/auth-sheet";
import { GlobalCourseSearch } from "@/components/discovery/global-course-search";
import { CatalogConnectionNotice } from "@/components/discovery/catalog-connection-notice";
import {
  DiscoveryTopShell,
  type DiscoveryTopShellSection,
} from "@/components/navigation/discovery-top-shell";
import type { HomeCatalog } from "@/data/catalog";
import { useGlobalSearchShortcut } from "@/components/navigation/use-global-search-shortcut";

export type DiscoveryViewer =
  | { configured: false; user: null }
  | {
      configured: true;
      user: {
        id: string;
        email: string | null;
        displayName: string | null;
      } | null;
    };

export function DiscoveryShell({
  viewer,
  catalog,
  active = "search",
  requiresCatalog = true,
  children,
}: {
  viewer: DiscoveryViewer;
  catalog: HomeCatalog;
  active?: DiscoveryTopShellSection;
  requiresCatalog?: boolean;
  children: ReactNode | ((openSearch: () => void) => ReactNode);
}) {
  const [authOpen, setAuthOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const openSearch = useCallback(() => setSearchOpen(true), []);
  const usesFallbackCatalog = catalog.source === "local-fixture";
  const missingCatalog = !catalog.courses.length && !catalog.localPreview;

  useGlobalSearchShortcut(setSearchOpen);

  return (
    <div className={`discovery-experience${usesFallbackCatalog ? " has-catalog-fallback" : ""}`}>
      <DiscoveryTopShell
        active={active}
        viewer={viewer.user}
        onProfile={viewer.configured ? () => setAuthOpen(true) : undefined}
        searchActive={searchOpen}
      />
      {missingCatalog && requiresCatalog ? (
        <main id="main-content" className="discovery-main route-error-main">
          <CatalogConnectionNotice source={catalog.source} emptyHome context={active === "learning" ? "learning" : "discovery"} />
        </main>
      ) : (
        <>
          {!missingCatalog && <CatalogConnectionNotice source={catalog.source} localPreview={catalog.localPreview} />}
          {typeof children === "function" ? children(openSearch) : children}
        </>
      )}
      <GlobalCourseSearch
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        catalog={catalog}
      />
      <AuthSheet
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        configured={viewer.configured}
        viewer={viewer.user}
      />
    </div>
  );
}
