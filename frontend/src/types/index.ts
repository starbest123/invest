export type ScreenKey =
  | "S02"
  | "S03"
  | "S04"
  | "S05"
  | "S06"
  | "S09"
  | "S10"
  | "S11"
  | "S12"
  | "S13"
  | "S14"
  | "S15"
  | "S16"
  | "S17";

export interface NavItem {
  key: ScreenKey;
  label: string;
  matchKeys?: ScreenKey[];
  adminOnly?: boolean;
}

export interface NavGroup {
  groupTitle: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    groupTitle: "1. العمل والمتابعة",
    items: [
      { key: "S02", label: "الرئيسية والمهام", matchKeys: ["S02"] },
      { key: "S06", label: "الدورة السنوية", matchKeys: ["S06", "S09", "S10"] },
    ],
  },
  {
    groupTitle: "2. رأس المال والعمليات",
    items: [
      { key: "S05", label: "رأس المال", matchKeys: ["S05"] },
      { key: "S12", label: "الأصول والسلف", matchKeys: ["S12", "S11"] },
      { key: "S13", label: "الزكاة", matchKeys: ["S13"] },
    ],
  },
  {
    groupTitle: "3. الهيكل والتقارير",
    items: [
      { key: "S03", label: "الهيكل والشركاء", matchKeys: ["S03", "S04"] },
      { key: "S14", label: "التقارير والتدقيق", matchKeys: ["S14", "S15"] },
    ],
  },
];

export const ADMIN_FOOTER_ITEM: NavItem = {
  key: "S16",
  label: "إدارة النظام",
  matchKeys: ["S16", "S17"],
  adminOnly: true,
};
