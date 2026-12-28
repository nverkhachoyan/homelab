import type { ColorScheme, ThemeColors } from "./tokens";

const dark: ThemeColors = {
  bg: "#000000",
  bgGlass: "rgba(0, 0, 0, 0.82)",
  sidebarBg: "#1c1c1e",
  sidebarGlass: "rgba(28, 28, 30, 0.9)",
  surface: "#1c1c1e",
  surfaceHover: "#2c2c2e",
  surface2: "#2c2c2e",
  border: "#38383a",
  borderSubtle: "rgba(255, 255, 255, 0.05)",
  borderStrong: "#48484a",
  text: "#ffffff",
  textSecondary: "#d1d1d6",
  muted: "#98989f",
  accent: "#0a84ff",
  accentStrong: "#0a84ff",
  accentHover: "#409cff",
  accentSoft: "rgba(10, 132, 255, 0.2)",
  ok: "#30d158",
  okSoft: "rgba(48, 209, 88, 0.18)",
  warn: "#ff9f0a",
  warnSoft: "rgba(255, 159, 10, 0.18)",
  err: "#ff6961",
  errSoft: "rgba(255, 69, 58, 0.2)",
  shadowCard: "0 0 0 rgba(0, 0, 0, 0)",
  shadowFloat: "0 8px 24px rgba(0, 0, 0, 0.5)",
  skeletonBase: "#2c2c2e",
  skeletonShine: "#3a3a3c",
};

const light: ThemeColors = {
  bg: "#f2f2f7",
  bgGlass: "rgba(242, 242, 247, 0.84)",
  sidebarBg: "#ffffff",
  sidebarGlass: "rgba(255, 255, 255, 0.92)",
  surface: "#ffffff",
  surfaceHover: "#e5e5ea",
  surface2: "#eeeef0",
  border: "#d1d1d6",
  borderSubtle: "rgba(0, 0, 0, 0.05)",
  borderStrong: "#c7c7cc",
  text: "#000000",
  textSecondary: "#3c3c43",
  muted: "#6c6c70",
  accent: "#007aff",
  accentStrong: "#007aff",
  accentHover: "#0062cc",
  accentSoft: "rgba(0, 122, 255, 0.12)",
  ok: "#248a3d",
  okSoft: "rgba(52, 199, 89, 0.16)",
  warn: "#b25000",
  warnSoft: "rgba(255, 149, 0, 0.16)",
  err: "#d70015",
  errSoft: "rgba(255, 59, 48, 0.12)",
  shadowCard: "0 0 0 rgba(0, 0, 0, 0)",
  shadowFloat: "0 8px 24px rgba(0, 0, 0, 0.16)",
  skeletonBase: "#e5e5ea",
  skeletonShine: "#f2f2f7",
};

export const iosPalettes: Record<ColorScheme, ThemeColors> = { dark, light };

const TEXT_STYLES: [upTo: number, points: number][] = [
  [10.5, 11],
  [11.5, 12],
  [12.5, 13],
  [13, 15],
  [13.5, 16],
  [16, 17],
  [18, 20],
  [20, 22],
];

/** Moves the shared sizes, which suit a browser, onto the iOS text styles. */
export function iosFontSize(size: number): number {
  return TEXT_STYLES.find(([upTo]) => size <= upTo)?.[1] ?? Math.round(size * 1.25);
}
