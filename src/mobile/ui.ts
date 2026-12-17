// The phone's own UI state: which screen shows, the sheet over it, the key
// bar's latched modifiers and the undo notice.

import { signal } from "nsh";

export type MobileView = "sessions" | "workspace" | "tabOverview" | "settings" | "diagnostics";

/** The screen the app shows: the sessions home, or a terminal workspace. */
export const mobileView = signal<MobileView>("sessions");

/** Where Settings/Diagnostics return to. */
export const settingsFrom = signal<MobileView>("sessions");

/** The host being added or edited (null: the form is closed). */
export const hostForm = signal<{ id: string | null; name?: string; address?: string } | null>(null);

export type Sheet =
  | { kind: "connect" }
  | { kind: "pair" }
  | { kind: "host-menu" }
  | { kind: "host-actions"; host: string }
  | { kind: "palette" }
  | { kind: "tab-actions"; tab: number }
  | { kind: "pane-actions"; pane: number }
  | { kind: "session-actions"; session: number }
  | { kind: "new-pane"; session: number; pane: number }
  | { kind: "rename"; target: "session" | "tab" | "pane"; id: number; value: string }
  | { kind: "theme" }
  | { kind: "shells"; for: "newTab" | "default" }
  | { kind: "tabs"; pane: number }
  | { kind: "dir"; pane: number; insert: boolean }
  | { kind: "composer"; pane: number }
  | { kind: "theme-actions"; theme: string };

/** The sheet open over a screen (null: none). */
export const sheet = signal<Sheet | null>(null);

export function closeSheet() {
  sheet.set(null);
}

/** The modifier latched on the key bar for the next keyboard character. */
export const keyMods = signal<{ ctrl: boolean; alt: boolean }>({ ctrl: false, alt: false });

export function resetKeyMods() {
  if (keyMods().ctrl || keyMods().alt) keyMods.set({ ctrl: false, alt: false });
}

/** The Settings category shown, and the sub-page under it (e.g. terminal:font). */
export const settingsCategory = signal<string>("interface");
export const settingsSubPage = signal<string | null>(null);

export function openSettings(page = "index") {
  settingsCategory.set(page);
  settingsSubPage.set(null);
  mobileView.set("settings");
}

/** The undo-close notice over the workspace (null: none). */
export const undoTip = signal<{ title: string } | null>(null);

let undoTimer: ReturnType<typeof setTimeout> | null = null;

export function showUndoTip(title: string) {
  undoTip.set({ title });
  if (undoTimer) clearTimeout(undoTimer);
  undoTimer = setTimeout(() => undoTip.set(null), 6000);
}

export function hideUndoTip() {
  undoTip.set(null);
  if (undoTimer) clearTimeout(undoTimer);
  undoTimer = null;
}

/** Where the workspace's cover shows it is disconnected. */
export const retryCount = signal(0);
