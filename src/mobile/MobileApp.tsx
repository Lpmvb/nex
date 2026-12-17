// The phone and tablet app: Nex as a client of a remote Nex server (nexd on
// a computer), with Rex for iOS's interaction: a hosts list, a session
// list, tabs, a full-screen terminal and a key bar over the keyboard.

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
import { startRex, currentSessionId } from "../nex/client";
import { status } from "../nex/client";
import { activeHost, activeHostId, connectHost, hostById, hostsLoaded, loadHosts, parseConnectLink } from "./hosts";
import { HostForm, HostsPage } from "./HostsPage";
import { MobileDiagnostics } from "./MobileDiagnostics";
import { MobileSettings } from "./MobileSettings";
import { PAGES } from "../settings/SettingsWindow";
import { MobileSheet } from "./MobileSheet";
import { MobileWorkspace } from "./MobileWorkspace";
import { watchTailscale } from "./tailscale";
import { closeSheet, hostForm, mobileView, sheet } from "./ui";

function showPane(pane: number) {
  const where = tabOfPane(pane);
  if (!where) return;
  currentSessionId.set(where.session.id);
  void A.selectTab(where.tab.id);
  void A.focusPane(pane);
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
    case "newTabShell":
    case "defaultShell":
      return { kind: "shells" as const, for: page.kind === "newTabShell" ? ("newTab" as const) : ("default" as const) };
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

  // Reconnect the host the app was last on, once the hosts are loaded.
  let reconnected = false;
  effect(() => {
    if (!hostsLoaded() || reconnected) return;
    reconnected = true;
    untracked(() => {
      const id = activeHostId();
      if (id && hostById(id)) {
        mobileView.set("workspace");
        void connectHost(id);
      } else mobileView.set("hosts");
    });
  });

  // A nex:// link handed to the app (a tap on a shared connect link, or a
  // QR code's contents scanned by the camera app) opens the Add Host form
  // with its address and token filled in; the person confirms with Save.
  cleanup(
    UrlScheme.on("open", (open) => {
      const parsed = parseConnectLink(open.url);
      if (!parsed) return;
      hostForm.set({ id: null, link: open.url });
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
      if (!page || page === "general" || page === "shortcuts") settingsPage.set("index");
      mobileView.set("settings");
    });
  });

  // The palette's pages (opened by commands) become the phone's sheets.
  effect(() => {
    const o = overlay();
    if (!o) return;
    untracked(() => {
      overlay.set(null);
      if (o.kind === "palette") sheet.set(o.page ? pageToSheet(o.page) : { kind: "palette" });
      else sheet.set({ kind: "sessions" });
    });
  });

  // Android's back button: a sheet first, then the host form, then back to
  // the workspace from Settings or Hosts.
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
    if (view === "settings") {
      // Settings walks back the way it came: a sub-page to its parent, a
      // category to the list, the list to the workspace.
      const page = settingsPage();
      const parent = page === "terminal:font" ? "terminal" : page.startsWith("status:") ? "notifications" : PAGES.find((p) => p.id === page)?.parent ?? null;
      if (parent) {
        settingsPage.set(parent);
        return true;
      }
      if (page && page !== "index" && page !== "general") {
        settingsPage.set("index");
        return true;
      }
      mobileView.set(activeHost() ? "workspace" : "hosts");
      return true;
    }
    if (view === "diagnostics") {
      mobileView.set("workspace");
      return true;
    }
    if (view === "hosts" && activeHost()) {
      mobileView.set("workspace");
      return true;
    }
    return false;
  });

  return (
    <View class="flex-1 bg-chrome" style={{ paddingTop: "env(safe-area-inset-top)" }} testID="mobile-app">
      <If when={mobileView() === "settings"} else={
        <If when={mobileView() === "diagnostics"} else={
          <If when={mobileView() === "hosts" || !activeHost()} else={<MobileWorkspace />}>
            <HostsPage />
          </If>
        }>
          <MobileDiagnostics />
        </If>
      }>
        <MobileSettings />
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
