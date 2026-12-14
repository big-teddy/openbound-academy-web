import type { Metadata } from "next";
import { cookies } from "next/headers";
import { PreferenceRuntime } from "@/components/account/preference-runtime";
import { AuthSessionBoundary } from "@/components/auth/auth-session-boundary";
import { ThemeRuntime } from "@/components/theme/theme-runtime";
import { LearnerDataOwnershipRuntime } from "@/components/learning/learner-data-ownership-runtime";
import { SiteFooter } from "@/components/navigation/site-footer";
import { getPublishedCatalog } from "@/data/catalog-server";
import { getViewer } from "@/lib/supabase/server";
import { getSiteUrl } from "@/lib/site";
import {
  DEFAULT_OPENBOUND_THEME,
  normalizeOpenboundTheme,
  THEME_COOKIE_NAME,
} from "@/lib/theme";
import "./globals.css";
import "../styles/design-system-v2.css";
import "../styles/interface-flow.css";

export const metadata: Metadata = {
  metadataBase: new URL(getSiteUrl()),
  title: {
    default: "Openbound Academy — 세계의 강의를 한곳에서",
    template: "%s — Openbound Academy",
  },
  description:
    "대학과 대학원이 공식 공개한 강의를 발견하고, 질서 있게 학습하는 비영리 오픈 러닝 플랫폼입니다.",
  applicationName: "Openbound Academy",
  category: "education",
  openGraph: {
    type: "website",
    locale: "ko_KR",
    siteName: "Openbound Academy",
    title: "Openbound Academy — 세계의 강의를 한곳에서",
    description:
      "대학과 대학원이 공식 공개한 강의를 발견하고, 질서 있게 학습하는 비영리 오픈 러닝 플랫폼입니다.",
  },
  twitter: {
    card: "summary_large_image",
    title: "Openbound Academy — 세계의 강의를 한곳에서",
    description:
      "대학과 대학원이 공식 공개한 강의를 발견하고, 질서 있게 학습하는 비영리 오픈 러닝 플랫폼입니다.",
  },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const viewerRequest = getViewer();
  const [viewer, cookieStore, learnerCourses] = await Promise.all([
    viewerRequest,
    cookies(),
    viewerRequest.then(async (state) =>
      state.user ? (await getPublishedCatalog()).courses : [],
    ),
  ]);
  const initialTheme =
    viewer.preferences?.theme ??
    normalizeOpenboundTheme(cookieStore.get(THEME_COOKIE_NAME)?.value) ??
    DEFAULT_OPENBOUND_THEME;

  return (
    <html
      lang="ko"
      data-scroll-behavior="smooth"
      data-design-system="v2"
      data-theme={initialTheme}
      suppressHydrationWarning
    >
      <body>
        <AuthSessionBoundary viewerId={viewer.user?.id ?? null}>
          <PreferenceRuntime preferences={viewer.preferences} />
          <ThemeRuntime
            initialTheme={initialTheme}
            accountTheme={viewer.preferences?.theme ?? null}
          />
          <LearnerDataOwnershipRuntime
            viewerId={viewer.user?.id ?? null}
            courses={learnerCourses}
          />
          {children}
          <SiteFooter />
        </AuthSessionBoundary>
      </body>
    </html>
  );
}
