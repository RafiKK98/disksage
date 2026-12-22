import { beforeEach, describe, expect, it } from "vitest";
import {
  THEME_STORAGE_KEY,
  getPreferredThemeMode,
  persistThemeMode,
  readStoredThemeMode,
} from "./themeMode";

beforeEach(() => {
  window.localStorage.clear();
});

describe("theme mode persistence", () => {
  it("reads a valid stored preference", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "dark");

    expect(readStoredThemeMode()).toBe("dark");
    expect(getPreferredThemeMode()).toBe("dark");
  });

  it("ignores an invalid stored preference", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "sepia");

    expect(readStoredThemeMode()).toBeNull();
    expect(getPreferredThemeMode()).toBe("light");
  });

  it("persists the selected preference", () => {
    persistThemeMode("dark");

    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
  });
});
