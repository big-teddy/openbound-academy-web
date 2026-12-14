"use client";

import { useEffect } from "react";
import type { AccountPreferences } from "@/lib/supabase/server";

function setBooleanPreference(
  element: HTMLElement,
  key: "reduceMotion" | "reduceTransparency" | "increaseContrast",
  value: boolean | null,
) {
  if (value === true) element.dataset[key] = "true";
  else delete element.dataset[key];
}

export function applyAccountPreferences(
  preferences: AccountPreferences | null,
) {
  const root = document.documentElement;
  setBooleanPreference(root, "reduceMotion", preferences?.reducedMotion ?? null);
  setBooleanPreference(
    root,
    "reduceTransparency",
    preferences?.reducedTransparency ?? null,
  );
  setBooleanPreference(
    root,
    "increaseContrast",
    preferences?.increasedContrast ?? null,
  );
}

export function PreferenceRuntime({
  preferences,
}: {
  preferences: AccountPreferences | null;
}) {
  useEffect(() => {
    applyAccountPreferences(preferences);
  }, [preferences]);

  return null;
}
