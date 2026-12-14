export const OPENBOUND_THEMES = ["light", "dark"] as const;

export type OpenboundTheme = (typeof OPENBOUND_THEMES)[number];

export const DEFAULT_OPENBOUND_THEME: OpenboundTheme = "dark";
export const THEME_COOKIE_NAME = "openbound-theme";
export const THEME_STORAGE_KEY = "openbound.theme:v2";
export const LEGACY_THEME_STORAGE_KEY = "openbound.theme:v1";

export function normalizeOpenboundTheme(
  value: string | null | undefined,
): OpenboundTheme | null {
  if (value === "aurora") return "light";
  if (value === "iris") return "dark";
  return OPENBOUND_THEMES.includes(value as OpenboundTheme)
    ? (value as OpenboundTheme)
    : null;
}
