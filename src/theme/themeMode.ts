import type { PaletteMode } from "@mui/material";

export const THEME_STORAGE_KEY = "disksage.theme-mode";

export function isThemeMode(value: unknown): value is PaletteMode {
  return value === "light" || value === "dark";
}

export function readStoredThemeMode(): PaletteMode | null {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isThemeMode(stored) ? stored : null;
  } catch {
    return null;
  }
}

export function getPreferredThemeMode(): PaletteMode {
  const stored = readStoredThemeMode();
  if (stored) {
    return stored;
  }

  if (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  ) {
    return "dark";
  }

  return "light";
}

export function persistThemeMode(mode: PaletteMode): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    return;
  }
}
