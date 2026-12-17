// The phone's sheets: sessions, panes, per-tab and per-pane actions, the
// workspace menu, renames, themes, the move-to-tab list, and the command
// palette. Each rises from the bottom over a scrim; the back button and a
// press outside close it.

import { Clipboard, computed, Keyboard, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import * as A from "../nex/actions";
import { currentSession, currentSessionId, currentTab, focusedPaneId, paneInfo, sessions, status as connStatus, tabOfPane } from "../nex/client";
import { layoutPanes } from "../nex/types";
import { appearance, customThemes } from "../state/appearance";
import { commands } from "../state/commands";
import { fuzzyFilter } from "../state/fuzzy";
import { setSetting, settings } from "../state/settings";
import { builtInThemes, type TerminalTheme } from "../state/themes";
import { showToast } from "../state/toasts";
import { terminalRef } from "../state/ui";
import { Dialog, Icon, IconButton, StatusDot, color, type IconName } from "../ui";
import { paneTitle, tabActivity, tabTitle } from "../workspace/titles";
import { activeHost, activeHostId, connectHost, disconnectHost, hostLabel, hosts } from "./hosts";
import { closeSheet, hostForm, mobileView, openSettings, sheet } from "./ui";
import { Separator, SheetRow, SheetShell } from "./sheet-parts";
import { ComposerSheet, DirSheet, ThemeActionsSheet } from "./sheets-extra";

/** A session's busiest activity, for its row in the sessions sheet. */
function sessionActivity(session: { tabs: any[] }): any {
  const order = ["Error", "Blocked", "Done", "Working"];
  const all = new Set<string>();
  for (const t of session.tabs) {
    for (const pane of layoutPanes(t.layout)) {
      const a = paneInfo(pane)?.activity;
      if (a && a !== "Idle") all.add(a);
    }
  }
  for (const k of order) if (all.has(k)) return k;
  return "Idle";
}

function SessionsSheet() {
  const q = signal("");
  const list = computed(() => {
    const s = q().trim().toLowerCase();
    const all = sessions();
    return (s ? all.filter((x) => x.name.toLowerCase().includes(s)) : [...all]).sort((a, b) => b.last_active_at - a.last_active_at);
  });
  const exact = () => sessions().some((s) => s.name.toLowerCase() === q().trim().toLowerCase());
  const create = () => {
    const name = q().trim();
    closeSheet();
    void A.newSession(name && !exact() ? name : undefined);
  };
  return (
    <SheetShell title="Sessions" testID="sessions-sheet">
      <View class="pt-2.5 gap-1">
        <Text class="px-4 text-[11px] text-fg-muted">Hosts</Text>
        <Scroll horizontal scrollbar={false} class="px-3" contentClass="flex-row items-center gap-1.5 pb-0.5" testID="sessions-hosts">
          <Each of={hosts()} key={(h: any) => h.id}>
            {(h: any) => {
              const isActive = () => activeHostId() === h().id;
              const connecting = () => isActive() && connStatus().state === "connecting";
              const live = () => isActive() && connStatus().state === "connected";
              return (
                <View
                  testID={`sessions-host-${h().id}`}
                  class={`flex-row items-center gap-1.5 h-[30px] px-2.5 rounded-full border shrink-0 ${isActive() ? "bg-tab border-tab-border" : "border-panel-border"}`}
                  onPress={() => {
                    if (isActive()) return;
                    closeSheet();
                    void connectHost(h().id).then(() => {
                      if (connStatus().state === "connected") mobileView.set("workspace");
                    });
                  }}
                  activeStyle={{ opacity: 0.7 }}
                  role="button"
                  accessibilityLabel={`Connect to ${hostLabel(h())}`}
                >
                  <View
                    class="w-[7px] h-[7px] rounded-full"
                    style={{ backgroundColor: color(live() ? "status-done" : connecting() ? "status-working" : isActive() ? "status-error" : "fg-placeholder") }}
                  />
                  <Text class={`text-[12px] ${isActive() ? "font-semibold text-foreground" : "text-fg-secondary"}`}>{hostLabel(h())}</Text>
                </View>
              );
            }}
          </Each>
          <View
            testID="sessions-add-host"
            class="flex-row items-center gap-1 h-[30px] px-2.5 rounded-full border border-panel-border shrink-0"
            onPress={() => {
              closeSheet();
              hostForm.set({ id: null });
            }}
            activeStyle={{ opacity: 0.7 }}
            role="button"
            accessibilityLabel="Add Host"
          >
            <Icon name="plus" size={12} tone="toolbar-icon" />
            <Text class="text-[12px] text-fg-secondary">Add Host</Text>
          </View>
        </Scroll>
      </View>
      <View class="px-3 pt-2 pb-1">
        <Input
          value={q()}
          onChange={(e) => q.set(e.value)}
          placeholder="Filter or create…"
          autoCorrect={false}
          autoCapitalize="none"
          class="h-[38px] text-[15px] px-3 rounded-[10px] bg-panel-field text-foreground placeholder:text-panel-placeholder"
          accessibilityLabel="Filter sessions"
          testID="sessions-filter"
        />
      </View>
      <Scroll class="flex-1" keyboardShouldPersistTaps="handled" contentClass="py-1">
        <Each of={list()} key={(s) => s.id}>
          {(s: any) => (
            <View>
              <SheetRow
                testID={`session-row-${s().id}`}
                label={s().name}
                detail={`${s().tabs.length} ${s().tabs.length === 1 ? "tab" : "tabs"}`}
                activity={sessionActivity(s())}
                selected={s().id === currentSessionId()}
                onPress={() => {
                  currentSessionId.set(s().id);
                  closeSheet();
                }}
                onTrailing={() => sheet.set({ kind: "session-actions", session: s().id })}
                trailingLabel={`Actions for ${s().name}`}
              />
            </View>
          )}
        </Each>
        <Separator />
        <SheetRow icon="stackPlus" label={q().trim() && !exact() ? `New Session “${q().trim()}”` : "New Session"} onPress={create} testID="session-new" />
      </Scroll>
    </SheetShell>
  );
}

function PaneSheet() {
  const tab = currentTab;
  const panes = computed(() => (tab() ? layoutPanes(tab()!.layout) : []));
  const focused = focusedPaneId;
  return (
    <SheetShell title="Panes" testID="pane-sheet">
      <Scroll class="flex-1" keyboardShouldPersistTaps="handled" contentClass="py-1">
        <Each of={panes()} key={(p) => p}>
          {(p: any) => {
            const info = () => paneInfo(p());
            return (
              <SheetRow
                icon="terminal"
                label={paneTitle(info()) || `Pane ${p()}`}
                detail={info()?.cwd}
                activity={info()?.activity}
                selected={p() === focused()}
                onPress={() => {
                  void A.focusPane(p());
                  closeSheet();
                }}
              />
            );
          }}
        </Each>
        <Separator />
        <SheetRow icon="splitRight" label="Split Right" onPress={() => { closeSheet(); void A.split(focused()!, "Right"); }} />
        <SheetRow icon="splitDown" label="Split Down" onPress={() => { closeSheet(); void A.split(focused()!, "Down"); }} />
        <SheetRow icon="splitDown" label="Split Left" onPress={() => { closeSheet(); void A.split(focused()!, "Left"); }} />
        <SheetRow icon="splitRight" label="Split Up" onPress={() => { closeSheet(); void A.split(focused()!, "Up"); }} />
        <SheetRow icon="zoom" label={tab()?.zoomed != null ? "Restore Pane" : "Zoom Pane"} onPress={() => { closeSheet(); void A.zoom(focused()!); }} />
        <If when={panes().length > 1}>
          <SheetRow icon="close" danger label="Close Pane" onPress={() => { const p = focused()!; closeSheet(); void A.closePane(p); }} />
        </If>
      </Scroll>
    </SheetShell>
  );
}

function TabActionsSheet(props: { tab: number }) {
  const tabId = props.tab;
  const findTab = () => currentSession()?.tabs.find((t) => t.id === tabId);
  const t = () => findTab();
  return (
    <SheetShell title={t() ? tabTitle(t()!) : "Tab"} testID="tab-actions-sheet">
      <Scroll class="flex-1" keyboardShouldPersistTaps="handled" contentClass="py-1">
        <SheetRow
          icon="pencil"
          label="Rename Tab…"
          onPress={() => sheet.set({ kind: "rename", target: "tab", id: tabId, value: t()?.name ?? tabTitle(t()!) })}
        />
        <SheetRow
          icon="bellOff"
          label={t()?.muted ? "Unmute Tab" : "Mute Tab"}
          onPress={() => {
            const tab = t();
            if (tab) void A.muteTab(tab.id, !tab.muted);
            closeSheet();
          }}
        />
        <SheetRow icon="arrowLeft" label="Move Tab Backward" onPress={() => { void A.moveTab(tabId, Math.max(0, (currentSession()?.tabs.findIndex((x) => x.id === tabId) ?? 0) - 1)); closeSheet(); }} />
        <SheetRow icon="arrowRight" label="Move Tab Forward" onPress={() => { void A.moveTab(tabId, Math.min((currentSession()?.tabs.length ?? 2) - 1, (currentSession()?.tabs.findIndex((x) => x.id === tabId) ?? 0) + 1)); closeSheet(); }} />
        <Separator />
        <SheetRow icon="close" danger label="Close Tab" onPress={() => { closeSheet(); void A.closeTab(tabId); }} />
      </Scroll>
    </SheetShell>
  );
}

function PaneActionsSheet(props: { pane: number }) {
  const pane = props.pane;
  const info = () => paneInfo(pane);
  const ref = () => terminalRef(pane);
  const multi = () => {
    const tab = currentTab();
    return !!tab && layoutPanes(tab.layout).length > 1;
  };
  const copy = async () => {
    const text = (await ref()?.selection()) ?? "";
    if (text) await Clipboard.writeText(text);
    ref()?.clearSelection();
    closeSheet();
  };
  const paste = async () => {
    try {
      const text = await Clipboard.readText();
      if (text) ref()?.paste(text);
    } catch {
      // No clipboard text.
    }
    closeSheet();
  };
  return (
    <SheetShell title={paneTitle(info()) || "Pane"} testID="pane-actions-sheet">
      <Scroll class="flex-1" keyboardShouldPersistTaps="handled" contentClass="py-1">
        <SheetRow icon="copy" label="Copy" onPress={() => void copy()} />
        <SheetRow icon="copyPlus" label="Paste" onPress={() => void paste()} />
        <SheetRow icon="layers" label="Select All" onPress={() => { ref()?.selectAll(); closeSheet(); }} />
        <Separator />
        <SheetRow icon="splitRight" label="Split Right" onPress={() => { closeSheet(); void A.split(pane, "Right"); }} />
        <SheetRow icon="splitDown" label="Split Down" onPress={() => { closeSheet(); void A.split(pane, "Down"); }} />
        <SheetRow icon="zoom" label="Zoom Pane" onPress={() => { closeSheet(); void A.zoom(pane); }} />
        <SheetRow icon="pencil" label="Rename Pane…" onPress={() => sheet.set({ kind: "rename", target: "pane", id: pane, value: info()?.name ?? paneTitle(info()) })} />
        <SheetRow icon="clear" label="Clear Terminal" onPress={() => { closeSheet(); void A.clearScrollback(pane, true); }} />
        <Separator />
        <SheetRow icon="close" danger label="Close Pane" onPress={() => { closeSheet(); void A.closePane(pane); }} />
      </Scroll>
    </SheetShell>
  );
}

function SessionActionsSheet(props: { session: number }) {
  const sessionId = props.session;
  const s = () => sessions().find((x) => x.id === sessionId);
  return (
    <SheetShell title={s()?.name ?? "Session"} testID="session-actions-sheet">
      <Scroll class="flex-1" keyboardShouldPersistTaps="handled" contentClass="py-1">
        <SheetRow icon="pencil" label="Rename Session…" onPress={() => sheet.set({ kind: "rename", target: "session", id: sessionId, value: s()?.name ?? "" })} />
        <SheetRow
          icon="stack"
          label="Show Session"
          onPress={() => {
            currentSessionId.set(sessionId);
            closeSheet();
          }}
        />
        <Separator />
        <SheetRow
          icon="close"
          danger
          label="Close Session"
          onPress={() => {
            closeSheet();
            void A.closeSession(sessionId);
          }}
        />
      </Scroll>
    </SheetShell>
  );
}

function WorkspaceMenu() {
  const st = () => connStatus();
  return (
    <SheetShell title={hostLabel(activeHost()) || "Nex"} testID="workspace-menu">
      <Scroll class="flex-1" keyboardShouldPersistTaps="handled" contentClass="py-1">
        <SheetRow icon="command" label="Command Palette…" onPress={() => sheet.set({ kind: "palette" })} />
        <SheetRow icon="stack" label="Sessions…" onPress={() => sheet.set({ kind: "sessions" })} />
        <SheetRow icon="layers" label="Panes…" onPress={() => sheet.set({ kind: "pane" })} />
        <SheetRow icon="stackPlus" label="New Session" onPress={() => { closeSheet(); void A.newSession(); }} />
        <If when={focusedPaneId() != null}>
          <SheetRow icon="pencil" label="Compose Input…" onPress={() => sheet.set({ kind: "composer", pane: focusedPaneId()! })} />
        </If>
        <Separator />
        <SheetRow icon="server" label="Hosts…" detail={activeHost()?.address} onPress={() => { closeSheet(); mobileView.set("hosts"); }} />
        <SheetRow icon="gear" label="Settings…" onPress={() => { closeSheet(); openSettings(); }} />
        <Separator />
        <SheetRow icon="plug" danger label="Disconnect" onPress={() => { closeSheet(); disconnectHost(); mobileView.set("hosts"); }} />
      </Scroll>
    </SheetShell>
  );
}

function RenameSheet() {
  const s = sheet();
  if (!s || s.kind !== "rename") return null;
  const value = signal(s.value);
  const save = () => {
    const v = value().trim();
    if (s.target === "session") {
      if (v) void A.renameSession(s.id, v);
    } else if (s.target === "tab") {
      void A.renameTab(s.id, v || null);
    } else {
      void A.renamePane(s.id, v || null);
    }
    closeSheet();
  };
  const title = s.target === "session" ? "Rename Session" : s.target === "tab" ? "Rename Tab" : "Rename Pane";
  return (
    <SheetShell title={title} testID="rename-sheet" height="auto">
      <View class="px-4 py-3 gap-3">
        <Input
          value={value()}
          onChange={(e) => value.set(e.value)}
          onSubmit={save}
          autoFocus
          autoCorrect={false}
          autoCapitalize="none"
          class="h-[42px] text-[15px] px-3 rounded-[10px] border border-field-border bg-field text-foreground"
          accessibilityLabel={title}
          testID="rename-input"
        />
        <View class="flex-row gap-2 justify-end">
          <View class="h-[36px] px-4 rounded-full bg-button items-center justify-center" onPress={closeSheet} role="button" accessibilityLabel="Cancel">
            <Text class="text-[14px] font-medium text-foreground">Cancel</Text>
          </View>
          <View class="h-[36px] px-4 rounded-full bg-primary items-center justify-center" onPress={save} role="button" accessibilityLabel="Save" testID="rename-save">
            <Text class="text-[14px] font-semibold text-primary-foreground">Save</Text>
          </View>
        </View>
      </View>
    </SheetShell>
  );
}

function ThemeSheet() {
  const themes = computed<TerminalTheme[]>(() => [...builtInThemes, ...customThemes()].filter((t) => t.appearance === appearance()));
  const current = () => (appearance() === "dark" ? settings().darkTheme : settings().lightTheme);
  return (
    <SheetShell title={`${appearance() === "dark" ? "Dark" : "Light"} Theme`} testID="theme-sheet">
      <Scroll class="flex-1" keyboardShouldPersistTaps="handled" contentClass="py-1">
        <Each of={themes()} key={(t) => t.id}>
          {(t: any) => (
            <View
              class="flex-row items-center gap-3 px-4 min-h-[48px] py-2"
              onPress={() => {
                setSetting(appearance() === "dark" ? "darkTheme" : "lightTheme", t().id);
              }}
              activeStyle={{ backgroundColor: color("panel-hover") }}
              role="button"
              accessibilityLabel={t().name}
            >
              <View class="w-[26px] h-[26px] rounded-[6px] border border-panel-border items-center justify-center" style={{ backgroundColor: t().background }}>
                <View class="w-[8px] h-[8px] rounded-full" style={{ backgroundColor: t().foreground }} />
              </View>
              <Text class="flex-1 text-[15px] text-foreground">{t().name}</Text>
              <If when={current() === t().id}>
                <Icon name="check" size={15} tone="link" />
              </If>
            </View>
          )}
        </Each>
      </Scroll>
    </SheetShell>
  );
}

function MoveToTabSheet(props: { pane: number }) {
  const pane = props.pane;
  const session = currentSession;
  const here = tabOfPane(pane)?.tab.id;
  const tabs = computed(() => (session()?.tabs ?? []).filter((t) => t.id !== here));
  const move = (tab: number | null) => {
    closeSheet();
    void A.movePaneToTab(pane, tab);
  };
  return (
    <SheetShell title="Move Pane to Tab" testID="move-to-tab-sheet">
      <Scroll class="flex-1" keyboardShouldPersistTaps="handled" contentClass="py-1">
        <Each of={tabs()} key={(t) => t.id}>
          {(t: any) => <SheetRow icon="terminal" label={tabTitle(t())} onPress={() => move(t().id)} />}
        </Each>
        <Separator />
        <SheetRow icon="stackPlus" label="New Tab" onPress={() => move(null)} />
      </Scroll>
    </SheetShell>
  );
}

/** Commands that make no sense on the phone: the desktop's window, its
 * updater and keyboard shortcuts, and the shells of the computer the
 * desktop app runs on (the server's shells are not listed by the protocol). */
const DESKTOP_ONLY = new Set([
  "window.toggleFullScreen",
  "window.close",
  "app.checkForUpdates",
  "app.installUpdate",
  "app.changeShortcut",
  "app.onboarding",
  "app.defaultShell",
  "app.dismissNotice",
  "tab.newWithShell",
]);

interface PaletteItem {
  id: string;
  title: string;
  group: string;
  keywords?: string;
  run: () => void;
}

/** What only the phone has: the composer, the keyboard's buttons and the
 * hosts page. */
const PHONE_COMMANDS: PaletteItem[] = [
  {
    id: "phone.compose",
    title: "Compose Input…",
    group: "Pane",
    keywords: "compose message paste long",
    run: () => {
      const p = focusedPaneId();
      if (p != null) sheet.set({ kind: "composer", pane: p });
    },
  },
  { id: "phone.keyboardShow", title: "Show Keyboard", group: "App", keywords: "keyboard type input", run: () => terminalRef(focusedPaneId())?.focus() },
  { id: "phone.keyboardHide", title: "Hide Keyboard", group: "App", keywords: "keyboard dismiss close", run: () => Keyboard.dismiss() },
  { id: "phone.hosts", title: "Hosts…", group: "App", keywords: "server connect add host", run: () => { mobileView.set("hosts"); } },
  { id: "phone.insertPath", title: "Insert Path…", group: "Pane", keywords: "insert path file folder", run: () => { const p = focusedPaneId(); if (p != null) sheet.set({ kind: "dir", pane: p, insert: true }); } },
];

function Palette() {
  const query = signal("");
  const results = computed(() => {
    const cmds = commands.filter((c) => c.palette !== false && !DESKTOP_ONLY.has(c.id) && (!c.enabled || c.enabled()));
    const items: PaletteItem[] = [
      ...PHONE_COMMANDS.filter((c) => (c.id === "phone.compose" || c.id === "phone.insertPath" ? focusedPaneId() != null : true)),
      ...cmds.map((c): PaletteItem => ({ id: c.id, title: c.title, group: c.group, keywords: c.keywords, run: c.run })),
    ];
    return fuzzyFilter(query(), items, (c) => `${c.title} ${c.keywords ?? ""}`).slice(0, 50);
  });
  const run = (cmd: PaletteItem) => {
    closeSheet();
    cmd.run();
  };
  return (
    <View
      class="absolute inset-0 bg-chrome"
      style={{ zIndex: 30, paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(keyboard-inset-height)" }}
      testID="palette"
    >
      <View class="flex-row items-center gap-2 px-3 h-[52px] border-b border-pane-border">
        <Icon name="search" size={16} tone="toolbar-icon" />
        <Input
          value={query()}
          onChange={(e) => query.set(e.value)}
          autoFocus
          autoCorrect={false}
          autoCapitalize="none"
          placeholder="Search commands"
          class="flex-1 h-[38px] text-[16px] px-3 rounded-[10px] bg-panel-field text-foreground placeholder:text-panel-placeholder"
          accessibilityLabel="Search commands"
          testID="palette-input"
        />
        <View class="h-[32px] px-3 rounded-full bg-button items-center justify-center" onPress={closeSheet} role="button" accessibilityLabel="Cancel">
          <Text class="text-[13px] font-medium text-foreground">Cancel</Text>
        </View>
      </View>
      <Scroll class="flex-1" keyboardShouldPersistTaps="handled" contentClass="py-1">
        <Each of={results()} key={(r) => r.item.id}>
          {(r: any) => (
            <View
              testID={`palette-${r().item.id}`}
              class="flex-row items-center gap-3 px-4 min-h-[46px] py-2"
              onPress={() => run(r().item)}
              activeStyle={{ backgroundColor: color("panel-hover") }}
              role="button"
              accessibilityLabel={r().item.title}
            >
              <Text class="flex-1 text-[15px] text-foreground">{r().item.title}</Text>
              <Text class="text-[11px] text-fg-muted">{r().item.group}</Text>
            </View>
          )}
        </Each>
        <If when={results().length === 0}>
          <View class="py-10 items-center">
            <Text class="text-[14px] text-fg-muted">No commands found</Text>
          </View>
        </If>
      </Scroll>
    </View>
  );
}

export function MobileSheet() {
  // Each kind is its own If: the app's components run once, so a sheet that
  // is replaced by another (the palette opening the composer, a tab's
  // actions opening Rename…) must mount anew rather than read `sheet()`
  // once for the wrong kind.
  const s = sheet;
  return (
    <>
      <If when={s()?.kind === "sessions"}>
        <SessionsSheet />
      </If>
      <If when={s()?.kind === "pane"}>
        <PaneSheet />
      </If>
      <If when={s()?.kind === "tab-actions"}>
        <TabActionsSheet tab={(s() as any)?.tab ?? 0} />
      </If>
      <If when={s()?.kind === "pane-actions"}>
        <PaneActionsSheet pane={(s() as any)?.pane ?? 0} />
      </If>
      <If when={s()?.kind === "session-actions"}>
        <SessionActionsSheet session={(s() as any)?.session ?? 0} />
      </If>
      <If when={s()?.kind === "workspace-menu"}>
        <WorkspaceMenu />
      </If>
      <If when={s()?.kind === "rename"}>
        <RenameSheet />
      </If>
      <If when={s()?.kind === "theme"}>
        <ThemeSheet />
      </If>
      <If when={s()?.kind === "tabs"}>
        <MoveToTabSheet pane={(s() as any)?.pane ?? 0} />
      </If>
      <If when={s()?.kind === "dir"}>
        <DirSheet pane={(s() as any)?.pane ?? 0} insert={!!(s() as any)?.insert} />
      </If>
      <If when={s()?.kind === "composer"}>
        <ComposerSheet pane={(s() as any)?.pane ?? 0} />
      </If>
      <If when={s()?.kind === "theme-actions"}>
        <ThemeActionsSheet theme={(s() as any)?.theme ?? ""} />
      </If>
      <If when={s()?.kind === "palette"}>
        <Palette />
      </If>
    </>
  );
}
