import { ScreenKey } from "../types";

export interface ParsedHashRoute {
  screen: ScreenKey;
  budgetId?: number;
}

const SCREEN_TO_PATH: Record<ScreenKey, string> = {
  S02: "/dashboard",
  S03: "/companies",
  S04: "/participants",
  S05: "/capital",
  S06: "/budgets",
  S09: "/distributions",
  S10: "/entitlements",
  S11: "/loans",
  S12: "/assets",
  S13: "/zakat",
  S14: "/reports",
  S15: "/audit",
  S16: "/admin",
  S17: "/admin/import",
};

const PATH_TO_SCREEN: Record<string, ScreenKey> = {
  "/dashboard": "S02",
  "/companies": "S03",
  "/participants": "S04",
  "/capital": "S05",
  "/budgets": "S06",
  "/distributions": "S09",
  "/entitlements": "S10",
  "/loans": "S11",
  "/assets": "S12",
  "/zakat": "S13",
  "/reports": "S14",
  "/audit": "S15",
  "/admin": "S16",
  "/admin/import": "S17",
};

export function parseHashRoute(hash: string): ParsedHashRoute | null {
  const cleaned = hash.replace(/^#/, "").trim();
  if (!cleaned) return null;
  const normalized = cleaned.startsWith("/") ? cleaned : `/${cleaned}`;
  const pathOnly = normalized.split("?")[0].replace(/\/+$/, "") || "/";

  const budgetMatch = /^\/budgets\/(\d+)$/.exec(pathOnly);
  if (budgetMatch) {
    return { screen: "S06", budgetId: Number(budgetMatch[1]) };
  }

  const mapped = PATH_TO_SCREEN[pathOnly];
  if (mapped) {
    return { screen: mapped };
  }
  return null;
}

export function buildHashForRoute(screen: ScreenKey, budgetId?: number | null): string {
  if (screen === "S06" && budgetId) {
    return `#/budgets/${budgetId}`;
  }
  const path = SCREEN_TO_PATH[screen] || "/dashboard";
  return `#${path}`;
}
