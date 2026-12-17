// The phone app: Rex for iOS's interaction — a sessions home grouped by
// host, a full-screen terminal per session with swipeable panes and a Tab
// Overview, the key bar and composer, and Settings in grouped cards.

import { cleanup, effect, untracked, UrlScheme, View } from "nsh";
import { BackHandler } from "nsh/mobile";
import { applyAppearance } from "../state/appearance";
import { loadCustomThemes } from "../state/customThemes";
import { startNotifications } from "../state/notify";
import { loadSettings } from "../state/settings";
import { diagnosticsOpen, overlay, settingsOpen, settingsPage } from "../state/ui";
import { tabOfPane } from "../nex/client";
import * as A from "../nex/actions";
import { ConfirmClose, Toasts } from "../overlays/Notices";
import { startRex, currentSessionId, status } from "../nex/client";
import { activeHost, activeHostId, connectHost, hostById, hostsLoaded, loadHosts } from "./hosts";
import { HostForm } from "./HostsPage";
import { MobileDiagnostics } from "./MobileDiagnostics";
import { MobileSettings } from "./MobileSettings";
import { MobileSheet } from "./MobileSheet";
import { MobileWorkspace } from "./MobileWorkspace";
import { SessionsScreen } from "./SessionsScreen";
import { TabOverview } from "./TabOverview";
import { watchTailscale } from "./tailscale";
import { closeSheet, hostForm, mobileView, settingsFrom, sheet } from "./ui";

function showPane(pane: number) {
  const where = tabOfPane(pane);
  if (!where) return;
  currentSessionId.set(where.session.id);
  void A.selectTab(where.tab.id);
  void A.focusPane(pane);
  void A.markSeen(pane);
  mobileView.set("workspace");
}

function pageToSheet(page: any) {
  switch (page.kind) {
    case "commands":
      return { kind: "palette" as const };
    case "renameTab":
      return { kind: "rename" as const, target: "tab" as const, id: page.tab, value: "" };
    case "renameSession":
      return { kind: "rename" as const, target: "session" as const, id: page.session, value: "" };
    case "renamePane":
      return { kind: "rename" as const, target: "pane" as const, id: page.pane, value: "" };
    case "theme":
      return { kind: "theme" as const };
    case "goToDirectory":
      return { kind: "dir" as const, pane: page.pane, insert: page.insert };
    case "moveToTab":
      return { kind: "tabs" as const, pane: page.pane };
    default:
      return { kind: "palette" as const };
  }
}

export function MobileApp() {
  void loadSettings();
  void loadCustomThemes();
  applyAppearance();
  void startRex(false);
  void loadHosts();
  startNotifications(showPane);
  watchTailscale();

  // Connect the host the app was last on, once the hosts are loaded; the
  // sessions home shows it connecting.
  let reconnected = false;
  effect(() => {
    if (!hostsLoaded() || reconnected) return;
    reconnected = true;
    untracked(() => {
      const id = activeHostId();
      if (id && hostById(id)) void connectHost(id);
      mobileView.set("sessions");
    });
  });

  // Remember where Settings and Diagnostics were opened from.
  let lastView: "sessions" | "workspace" | "tabOverview" = "sessions";
  effect(() => {
    const v = mobileView();
    untracked(() => {
      if (v === "settings" || v === "diagnostics") settingsFrom.set(lastView);
      else lastView = v;
    });
  });

  // A rex:// link handed to the app (from the browser or another app).
  cleanup(
    UrlScheme.on("open", (open) => {
      if (!open.url) return;
      mobileView.set("sessions");
    }),
  );

  // Diagnostics opened from a command (or Settings): the phone's own page.
  effect(() => {
    if (!diagnosticsOpen()) return;
    untracked(() => {
      diagnosticsOpen.set(false);
      mobileView.set("diagnostics");
    });
  });

  // Commands open Settings through the desktop's signals: on the phone they
  // open its own Settings screen instead.
  effect(() => {
    if (!settingsOpen()) return;
    untracked(() => {
      settingsOpen.set(false);
      const page = settingsPage();
      if (!page || page === "shortcuts") settingsPage.set("index");
      mobileView.set("settings");
    });
  });

  // The desktop palette's pages (opened by commands) become the phone's sheets.
  effect(() => {
    const o = overlay();
    if (!o) return;
    untracked(() => {
      overlay.set(null);
      sheet.set(o.kind === "palette" ? (o.page ? pageToSheet(o.page) : { kind: "palette" }) : { kind: "host-menu" });
    });
  });

  // Android's back button: a sheet first, then the host form, then the
  // screen before this one.
  BackHandler.on("press", () => {
    if (sheet()) {
      closeSheet();
      return true;
    }
    if (hostForm()) {
      hostForm.set(null);
      return true;
    }
    const view = mobileView();
    if (view === "settings" || view === "diagnostics") {
      if (view === "settings" && settingsPage() !== "index" && settingsPage() !== "") {
        settingsPage.set("index");
        return true;
      }
      mobileView.set(settingsFrom());
      return true;
    }
    if (view === "tabOverview") {
      mobileView.set("workspace");
      return true;
    }
    if (view === "workspace") {
      mobileView.set("sessions");
      return true;
    }
    return false;
  });

  return (
    <View class="flex-1 bg-chrome" style={{ paddingTop: "env(safe-area-inset-top)" }} testID="mobile-app">
      <If when={mobileView() === "sessions"}>
        <SessionsScreen />
      </If>
      <If when={mobileView() === "workspace"}>
        <MobileWorkspace />
      </If>
      <If when={mobileView() === "tabOverview"}>
        <TabOverview />
      </If>
      <If when={mobileView() === "settings"}>
        <MobileSettings />
      </If>
      <If when={mobileView() === "diagnostics"}>
        <MobileDiagnostics />
      </If>
      <If when={hostForm() != null}>
        <HostForm />
      </If>
      <If when={sheet() != null}>
        <MobileSheet />
      </If>
      <Toasts onShowPane={showPane} />
      <ConfirmClose />
    </View>
  );
}
