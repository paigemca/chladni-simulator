import { MATERIALS } from "./physics/response";
import type { Mode } from "./excitation";

export interface Settings {
  mode: Mode;
  background: string;
  sand: string;
  grains: number; // thousands
  sensitivity: number;
  side: number; // cm
  thickness: number; // mm
  material: string;
  drive: string;
  imageWidth: number; // px
  imageHeight: number; // px
  margin: number; // % of the saved image's shorter side
  videoSound: boolean;
}

export const DRIVES: Record<string, { name: string; at: [number, number] }> = {
  center: { name: "Center", at: [0, 0] },
  off: { name: "Off center", at: [0.35, 0.2] },
  edge: { name: "Middle of an edge", at: [0, -0.96] },
  corner: { name: "Corner", at: [0.94, 0.94] },
};

export const PRESETS: { name: string; background: string; sand: string }[] = [
  { name: "Prussian blue", background: "#143a5e", sand: "#f3dcae" },
  { name: "Brass", background: "#b98f3c", sand: "#24170a" },
  { name: "Engraving", background: "#f7f8f6", sand: "#1c2430" },
  { name: "Copper green", background: "#1f5b50", sand: "#fbf3df" },
  { name: "Rosin", background: "#5a1e1c", sand: "#ffc58a" },
  { name: "Mint and purple", background: "#e8f2e9", sand: "#8f4a8e" },
];

export const IMAGE_SIZES: { name: string; width: number; height: number }[] = [
  { name: "Square", width: 2400, height: 2400 },
  { name: "Portrait 4:5", width: 2400, height: 3000 },
  { name: "Landscape 3:2", width: 3000, height: 2000 },
  { name: "Phone 9:16", width: 1440, height: 2560 },
  { name: "Desktop 16:9", width: 3840, height: 2160 },
];

export const LIMITS = {
  grains: [20, 400], sensitivity: [1, 10], side: [10, 80], thickness: [0.3, 4],
  imageWidth: [200, 6000], imageHeight: [200, 6000], margin: [0, 30],
} as const;

export const DEFAULTS: Settings = {
  mode: "clear", background: PRESETS[0].background, sand: PRESETS[0].sand,
  grains: 120, sensitivity: 4, side: 45, thickness: 1, material: "aluminum", drive: "center",
  imageWidth: 2400, imageHeight: 2400, margin: 0, videoSound: true,
};

const KEY = "chladni";

/** `?embed` shows only the plate, for other pages. It leaves the visitor's own settings alone. */
export const embedded = typeof location !== "undefined" && new URLSearchParams(location.search).has("embed");

/** Accepts only known keys with valid values: links and storage can hold anything. */
export function clean(raw: Record<string, unknown>): Settings {
  const s = { ...DEFAULTS };
  if (raw.mode === "clear" || raw.mode === "realistic") s.mode = raw.mode;
  for (const k of ["background", "sand"] as const) {
    if (/^#[0-9a-f]{6}$/i.test(String(raw[k]))) s[k] = String(raw[k]);
  }
  for (const k of ["grains", "sensitivity", "side", "thickness", "imageWidth", "imageHeight", "margin"] as const) {
    const v = raw[k] == null || raw[k] === "" ? NaN : Number(raw[k]);
    if (Number.isFinite(v)) s[k] = Math.min(LIMITS[k][1], Math.max(LIMITS[k][0], v));
  }
  s.imageWidth = Math.round(s.imageWidth);
  s.imageHeight = Math.round(s.imageHeight);
  if (["true", "false"].includes(String(raw.videoSound))) s.videoSound = String(raw.videoSound) === "true";
  if (Object.hasOwn(MATERIALS, String(raw.material))) s.material = String(raw.material);
  if (Object.hasOwn(DRIVES, String(raw.drive))) s.drive = String(raw.drive);
  return s;
}

/** Where the square plate sits in a saved image: centered, as large as the margin allows. */
export function platePlacement(s: Settings) {
  const side = Math.round(Math.min(s.imageWidth, s.imageHeight) * (1 - (2 * s.margin) / 100));
  return { side, x: Math.round((s.imageWidth - side) / 2), y: Math.round((s.imageHeight - side) / 2) };
}

export function load(): Settings {
  if (location.hash.length > 1) return clean(Object.fromEntries(new URLSearchParams(location.hash.slice(1))));
  if (embedded) return { ...DEFAULTS };
  try {
    return clean(JSON.parse(localStorage.getItem(KEY) ?? "{}") ?? {});
  } catch {
    return { ...DEFAULTS };
  }
}

export function save(s: Settings) {
  if (embedded) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch { /* private browsing: settings just last for the visit */ }
}

export function link(s: Settings): string {
  const url = new URL(location.href);
  url.hash = new URLSearchParams(Object.entries(s).map(([k, v]) => [k, String(v)])).toString();
  return url.href;
}
