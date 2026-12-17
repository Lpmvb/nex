// The phone's own UI state: which screen shows, the sheet over it, the key
// bar's latched modifiers and the Settings page.

import { signal } from "nsh";

export type MobileView = "workspace" | "hosts" | "settings" | "diagnostics";

/** The screen the app shows. Workspace covers a connecting or disconnected
 * host too: its cover says so and offers to open the hosts page. */
export const mobileView = signal<MobileView>("workspace");

/** The host being added or edited (null: the form is closed). */
export const hostForm = signal<{ id: string | null; link?: string; name?: string; address?: string } | null>(null);

export type Sheet =
  | { kind: "sessions" }
  | { kind: "pane" }
  | { kind: "palette" }
  | { kind: "tab-actions"; tab: number }
  | { kind: "pane-actions"; pane: number }
  | { kind: "session-actions"; session: number }
  | { kind: "workspace-menu" }
  | { kind: "rename"; target: "session" | "tab" | "pane"; id: number; value: string }
  | { kind: "theme" }
  | { kind: "shells"; for: "newTab" | "default" }
  | { kind: "tabs"; pane: number }
  | { kind: "dir"; pane: number; insert: boolean }
  | { kind: "composer"; pane: number }
  | { kind: "theme-actions"; theme: string };

/** The sheet open over the workspace (null: none). */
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

export function openSettings(page = "interface") {
  settingsCategory.set(page);
  settingsSubPage.set(null);
  mobileView.set("settings");
}

/** Where the workspace's cover shows it is disconnected. */
export const retryCount = signal(0);
