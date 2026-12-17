// The phone key bar's catalog: every key it can show, what each sends, and
// the order the bar puts them in (Settings ▸ Keyboard edits it).

export interface BarKey {
  id: string;
  /** The name shown without symbols. */
  label: string;
  /** The symbol shown with "Use Symbols". */
  symbol?: string;
  /** Sends this key by name (NexTerminal.key). */
  key?: string;
  /** Sends this text as typed (NexTerminal.sendText). */
  text?: string;
  /** Repeats while held. */
  repeat?: boolean;
  /** One of the arrows the joystick replaces. */
  arrow?: boolean;
}

export const KEY_CATALOG: BarKey[] = [
  { id: "escape", label: "Esc", symbol: "⎋", key: "escape" },
  { id: "tab", label: "Tab", symbol: "⇥", key: "tab" },
  { id: "ctrl", label: "Ctrl", symbol: "⌃" },
  { id: "alt", label: "Alt", symbol: "⌥" },
  { id: "left", label: "←", symbol: "←", key: "left", repeat: true, arrow: true },
  { id: "up", label: "↑", symbol: "↑", key: "up", repeat: true, arrow: true },
  { id: "down", label: "↓", symbol: "↓", key: "down", repeat: true, arrow: true },
  { id: "right", label: "→", symbol: "→", key: "right", repeat: true, arrow: true },
  { id: "tilde", label: "~", text: "~" },
  { id: "pipe", label: "|", text: "|" },
  { id: "slash", label: "/", text: "/" },
  { id: "backslash", label: "\\", text: "\\" },
  { id: "minus", label: "-", text: "-" },
  { id: "underscore", label: "_", text: "_" },
  { id: "colon", label: ":", text: ":" },
  { id: "home", label: "Home", symbol: "⇱", key: "home" },
  { id: "end", label: "End", symbol: "⇲", key: "end" },
  { id: "pageup", label: "PgUp", symbol: "⇞", key: "pageup" },
  { id: "pagedown", label: "PgDn", symbol: "⇟", key: "pagedown" },
  { id: "backspace", label: "⌫", symbol: "⌫", key: "backspace", repeat: true },
  { id: "delete", label: "Del", symbol: "⌦", key: "delete" },
];

const BY_ID = new Map(KEY_CATALOG.map((k) => [k.id, k]));

/** The default key bar, as Rex for iOS has it: Esc, Tab, Ctrl, Alt and the
 * arrows (one joystick when that setting is on). */
export const DEFAULT_BAR_IDS = ["escape", "tab", "ctrl", "alt", "left", "up", "down", "right"];

/** The keys the bar shows for a saved choice: the chosen ids in their
 * order, or the default bar when none were chosen. */
export function barKeys(custom: string[]): BarKey[] {
  const chosen = (custom ?? []).map((id) => BY_ID.get(id)).filter((k): k is BarKey => !!k);
  const unique = chosen.filter((k, i) => chosen.findIndex((x) => x.id === k.id) === i);
  if (unique.length > 0) return unique;
  return DEFAULT_BAR_IDS.map((id) => BY_ID.get(id)!).filter(Boolean);
}

/** The label a key shows: its symbol with "Use Symbols", else its name. */
export function barKeyLabel(k: BarKey, symbols: boolean): string {
  return symbols && k.symbol ? k.symbol : k.label;
}
