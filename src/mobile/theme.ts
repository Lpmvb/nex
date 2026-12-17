// The phone's Rex (iOS) look: grouped-list colours, program tiles and the
// small formatting helpers the sessions list and the terminal header use.

import type { PaneInfo } from "../nex/types";
import { appearance } from "../state/appearance";
import type { IconName } from "../ui";

export interface Palette {
  page: string;
  card: string;
  cardPressed: string;
  field: string;
  text: string;
  secondary: string;
  tertiary: string;
  separator: string;
  accent: string;
  pill: string;
  pillText: string;
  chrome: string;
  scrim: string;
  key: string;
  keyBorder: string;
  keyText: string;
}

/** Colours for the appearance shown now (reactive: read it in a view). */
export function palette(): Palette {
  if (appearance() === "dark") {
    return {
      page: "#000000",
      card: "#1c1c1e",
      cardPressed: "#2c2c2e",
      field: "#1c1c1e",
      text: "#ffffff",
      secondary: "#98989f",
      tertiary: "#6c6c70",
      separator: "#38383a",
      accent: "#0a84ff",
      pill: "#3a3a3c",
      pillText: "#e5e5ea",
      chrome: "#0d0d0f",
      scrim: "#000000aa",
      key: "#ffffff1f",
      keyBorder: "#ffffff24",
      keyText: "#ffffff",
    };
  }
  return {
    page: "#f2f2f7",
    card: "#ffffff",
    cardPressed: "#e9e9ee",
    field: "#ffffff",
    text: "#000000",
    secondary: "#8e8e93",
    tertiary: "#c7c7cc",
    separator: "#e5e5ea",
    accent: "#007aff",
    pill: "#e9e9eb",
    pillText: "#3c3c43",
    chrome: "#f2f2f7",
    scrim: "#00000055",
    key: "#ffffffcc",
    keyBorder: "#00000014",
    keyText: "#111111",
  };
}

/** A cwd as Rex iOS shows it: `~` for the home folder's prefix. */
export function shortCwd(cwd: string): string {
  if (!cwd) return "";
  let m = /^\/(?:Users|home)\/[^/]+(\/.*)?$/.exec(cwd);
  if (m) return `~${m[1] ?? ""}`;
  m = /^\/root(\/.*)?$/.exec(cwd);
  if (m) return `~${m[1] ?? ""}`;
  return cwd;
}

/** A compact elapsed time such as `1m`, `3m`, `2h`. */
export function elapsed(ms: number): string {
  if (!ms || ms < 1000) return "now";
  const s = Math.floor(ms / 1000);
  if (s < 60) return "now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

export interface AppStyle {
  /** What the row/header calls this program. */
  name: string;
  icon: IconName;
  bg: string;
  fg: string;
}

/** A tile for the program running in a pane, as the sessions list's icons. */
export function appStyle(pane?: PaneInfo): AppStyle {
  const title = (pane?.title ?? "").toLowerCase();
  const program = (pane?.program ?? "").toLowerCase();
  const hay = `${title} ${program}`;
  if (hay.includes("claude")) return { name: "Claude Code", icon: "sparkles", bg: "#d97757", fg: "#ffffff" };
  if (hay.includes("codex") || hay.includes("openai")) return { name: "Codex", icon: "bot", bg: "#1c1c1e", fg: "#ffffff" };
  if (hay.includes("gemini")) return { name: "Gemini", icon: "sparkles", bg: "#4285f4", fg: "#ffffff" };
  if (title.startsWith("π") || program === "pi") return { name: "Pi", icon: "sparkles", bg: "#6e56cf", fg: "#ffffff" };
  if (hay.includes("git")) return { name: "Git Changes", icon: "gitBranch", bg: "#34c759", fg: "#ffffff" };
  if (hay.includes("nvim") || hay.includes("vim")) return { name: "Neovim", icon: "code", bg: "#0aaaff", fg: "#ffffff" };
  if (hay.includes("docker")) return { name: "Docker", icon: "container", bg: "#2496ed", fg: "#ffffff" };
  if (hay.includes("btop") || hay.includes("htop") || hay.includes("top")) return { name: title ? pane?.title ?? "Monitor" : "Monitor", icon: "activity", bg: "#ff9500", fg: "#ffffff" };
  if (hay.includes("turbo")) return { name: "Turborepo", icon: "box", bg: "#ff1e56", fg: "#ffffff" };
  if (hay.includes("python")) return { name: "Python", icon: "code", bg: "#3776ab", fg: "#ffffff" };
  if (hay.includes("cargo") || hay.includes("rust")) return { name: "Rust", icon: "wrench", bg: "#f74c00", fg: "#ffffff" };
  if (hay.includes("node")) return { name: "Node", icon: "code", bg: "#339933", fg: "#ffffff" };
  if (program === "zsh" || program === "bash" || program === "fish" || program === "sh") {
    return { name: pane?.name || "Terminal", icon: "terminal", bg: "#8e8e93", fg: "#ffffff" };
  }
  return { name: pane?.name || (pane?.title ? pane.title : "Terminal"), icon: "terminal", bg: "#8e8e93", fg: "#ffffff" };
}

/** The status pill a row shows (only when it wants attention). */
export function activityPill(a: string | undefined): { label: string; bg: string; fg: string } | null {
  if (a === "Blocked") return { label: "Blocked", bg: "#e9e9eb", fg: "#3c3c43" };
  if (a === "Error") return { label: "Error", bg: "#ffe5e3", fg: "#c0392b" };
  return null;
}

/** What a row's second line says about the program. */
export function activityLine(pane: PaneInfo | undefined): string {
  if (!pane) return "";
  if (pane.activity_message) return pane.activity_message;
  switch (pane.activity) {
    case "Blocked":
      return "Waiting for you";
    case "Working":
      return "Working";
    case "Done":
      return "Done";
    case "Error":
      return "Failed";
    default:
      return "";
  }
}

/** Whether a `#rrggbb` colour reads as light (for text over a terminal's own
 * background). */
export function isLight(hex: string | undefined): boolean {
  if (!hex) return false;
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return false;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 150;
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Base64 of bytes, for sending a picked file to the native upload call. */
export function base64(bytes: Uint8Array): string {
  let out = "";
  let i = 0;
  while (i < bytes.length) {
    const a = bytes[i++];
    const b = i < bytes.length ? bytes[i++] : NaN;
    const c = i < bytes.length ? bytes[i++] : NaN;
    out += B64[a >> 2];
    out += B64[((a & 3) << 4) | (isNaN(b) ? 0 : b >> 4)];
    out += isNaN(b) ? "=" : B64[((b & 15) << 2) | (isNaN(c) ? 0 : c >> 6)];
    out += isNaN(c) ? "=" : B64[c & 63];
  }
  return out;
}
