export type ThemePreference = "auto" | "light" | "dark";

let currentPreference: ThemePreference = "auto";
const themeListeners = new Set<(pref: ThemePreference) => void>();

export function subscribeThemePreference(
  listener: (pref: ThemePreference) => void
): () => void {
  themeListeners.add(listener);
  return () => {
    themeListeners.delete(listener);
  };
}

export function getStoredTheme(): ThemePreference {
  return currentPreference;
}

export function resolveEffectiveTheme(pref: ThemePreference): "light" | "dark" {
  if (pref === "light" || pref === "dark") return pref;
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  return "light";
}

export function applyTheme(pref: ThemePreference, _persist = false): void {
  currentPreference = pref;
  if (typeof document !== "undefined") {
    const effective = resolveEffectiveTheme(pref);
    document.documentElement.dataset.theme = effective;
    document.documentElement.style.colorScheme = effective;
  }
  themeListeners.forEach((listener) => listener(pref));
}

export function initTheme(): ThemePreference {
  applyTheme(currentPreference, false);
  return currentPreference;
}

export function nextThemePreference(current: ThemePreference): ThemePreference {
  if (current === "auto") return "light";
  if (current === "light") return "dark";
  return "auto";
}

export function themeLabel(pref: ThemePreference): string {
  if (pref === "light") return "فاتح";
  if (pref === "dark") return "داكن";
  return "تلقائي";
}
