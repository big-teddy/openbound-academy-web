"use client";

import { useCallback, useEffect, useState } from "react";
import {
  DEFAULT_OPENBOUND_THEME,
  LEGACY_THEME_STORAGE_KEY,
  normalizeOpenboundTheme,
  type OpenboundTheme,
  THEME_COOKIE_NAME,
  THEME_STORAGE_KEY,
} from "@/lib/theme";

const themeChangeEvent = "openbound:theme-change";

function persistThemeBootstrap(theme: OpenboundTheme) {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    window.localStorage.removeItem(LEGACY_THEME_STORAGE_KEY);
  } catch {
    // The cookie and in-memory document state still prevent a broken control.
  }

  document.cookie = `${THEME_COOKIE_NAME}=${theme}; Path=/; Max-Age=31536000; SameSite=Lax`;
}

export function applyThemePreference(
  theme: OpenboundTheme,
  options: { persist?: boolean; announce?: boolean } = {},
) {
  const { persist = true, announce = true } = options;
  document.documentElement.dataset.theme = theme;
  if (persist) persistThemeBootstrap(theme);
  if (announce) window.dispatchEvent(new CustomEvent(themeChangeEvent));
}

export function useThemePreference() {
  const [theme, setThemeState] = useState<OpenboundTheme>(
    DEFAULT_OPENBOUND_THEME,
  );

  useEffect(() => {
    const readTheme = () => {
      setThemeState(
        normalizeOpenboundTheme(document.documentElement.dataset.theme) ??
          DEFAULT_OPENBOUND_THEME,
      );
    };
    readTheme();
    window.addEventListener(themeChangeEvent, readTheme);
    return () => window.removeEventListener(themeChangeEvent, readTheme);
  }, []);

  const setTheme = useCallback((nextTheme: OpenboundTheme) => {
    applyThemePreference(nextTheme);
  }, []);

  return { theme, setTheme };
}

export function ThemeRuntime({
  initialTheme,
  accountTheme,
}: {
  initialTheme: OpenboundTheme;
  accountTheme: OpenboundTheme | null;
}) {
  useEffect(() => {
    let nextTheme = accountTheme;
    if (!nextTheme) {
      try {
        nextTheme = normalizeOpenboundTheme(
          window.localStorage.getItem(THEME_STORAGE_KEY) ??
            window.localStorage.getItem(LEGACY_THEME_STORAGE_KEY),
        );
      } catch {
        // Use the server-selected cookie theme when storage is unavailable.
      }
    }

    applyThemePreference(nextTheme ?? initialTheme, { announce: false });
  }, [accountTheme, initialTheme]);

  return null;
}
