// What programs report becomes notices: activity (OSC 7501) per Settings ▸
// Notifications ▸ status, program notifications (OSC 9 / 777), bells and
// OSC 52 copies (only the focused pane's reach the clipboard). A muted tab
// stays quiet; a pane in view gets no system notification.

import { Clipboard, Notifications } from "nsh";
import { currentSessionId, focusedPaneId, onPaneEvent, paneInfo, tabOfPane } from "../nex/client";
import type { PaneEvent } from "../nex/types";
import { settings, type StatusKind } from "./settings";
import { showToast } from "./toasts";
import { windowFocused } from "./ui";
import { paneTitle } from "../workspace/titles";

function inView(pane: number): boolean {
  const where = tabOfPane(pane);
  return !!where && windowFocused() && where.session.id === currentSessionId() && where.session.active_tab === where.tab.id;
}

let permissionAsked = false;
/** A system notification for `pane`: `id` names it (the pane and the kind,
 * so a newer one of the same pane and kind replaces it), and a press opens
 * the pane. */
async function system(id: string, title: string, body: string) {
  try {
    if (!permissionAsked) {
      permissionAsked = true;
      const permission = await Notifications.permission();
      if (permission === "default") await Notifications.requestPermission();
    }
    await Notifications.show({ id, title, body });
  } catch {
    // No notification service: in-app notices still show.
  }
}

/** The id of a pane's system notification: a press opens the pane. */
function notificationId(pane: number, kind: string): string {
  return `nex:pane:${pane}:${kind}`;
}

/** The pane a notification names, if it is one of Nex's. */
function paneOfNotification(id: string): number | null {
  const m = /^nex:pane:(\d+):/.exec(id);
  return m ? Number(m[1]) : null;
}

export function startNotifications(showPane: (pane: number) => void) {
  try {
    Notifications.on("press", (press) => {
      const pane = paneOfNotification(press.id);
      if (pane != null) showPane(pane);
    });
  } catch {
    // No notifications on this platform: nothing to press.
  }
  onPaneEvent((e: PaneEvent) => {
    const where = tabOfPane(e.pane);
    const muted = !!where?.tab.muted;
    const title = paneTitle(paneInfo(e.pane));
    const s = settings();
    switch (e.type) {
      case "activity": {
        const kind = e.activity.toLowerCase() as StatusKind;
        const conf = s.status[kind];
        if (!conf || !conf.enabled || muted) return;
        const visible = inView(e.pane);
        if (kind !== "working" && !visible) {
          showToast({ kind: kind as any, title: `${title}: ${kind}`, body: e.message ?? where?.session.name, pane: e.pane }, 6000);
        }
        if (s.systemNotifications && conf.systemNotification && !visible) system(notificationId(e.pane, kind), `${title} — ${kind}`, e.message ?? "");
        return;
      }
      case "notify": {
        if (!s.terminalNotifications || muted) return;
        const visible = inView(e.pane);
        if (!visible) showToast({ kind: "info", title: e.title ?? title, body: e.body, pane: e.pane }, 6000);
        if (s.systemNotifications && !visible) system(notificationId(e.pane, "notify"), e.title ?? title, e.body);
        return;
      }
      case "bell":
        return;
      case "clipboard":
        // Only the pane the person is in may write the clipboard.
        if (e.pane === focusedPaneId() && windowFocused()) Clipboard.writeText(e.text);
        return;
      case "exited":
        return;
    }
  });
  void showPane;
}
