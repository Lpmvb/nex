// The phone's sheets: sessions, panes, per-tab and per-pane actions, the
// workspace menu, renames, themes, the move-to-tab list, and the command
// palette. Each rises from the bottom over a scrim; the back button and a
// press outside close it.

import { Clipboard, computed, Scroll, signal, Text, View } from "nsh";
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
import { disconnectHost, hostLabel, activeHost } from "./hosts";
import { closeSheet, mobileView, openSettings, sheet } from "./ui";

function SheetShell(props: { title: string; children?: any; testID?: string; height?: string }) {
  return (
    <View class="absolute inset-0" style={{ zIndex: 20 }} testID={props.testID}>
      <View class="absolute inset-0" style={{ backgroundColor: color("scrim") }} onPress={closeSheet} />
      <View
        class="absolute left-0 right-0 bottom-0 bg-panel rounded-t-[16px] border-t border-panel-border overflow-hidden"
        style={{ height: (props.height === "auto" ? undefined : (props.height ?? "70%")) as any, paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <View class="flex-row items-center h-[48px] px-2 border-b border-panel-separator">
          <View class="w-[40px]" />
          <Text class="flex-1 text-center text-[15px] font-bold text-foreground">{props.title}</Text>
          <IconButton icon="close" variant="toolbar" label="Close" onPress={closeSheet} />
        </View>
        {props.children}
      </View>
    </View>
  );
}

function SheetRow(props: {
  icon?: IconName;
  label: string;
  detail?: string;
  selected?: boolean;
  danger?: boolean;
  activity?: any;
  onPress: () => void;
  onTrailing?: () => void;
  trailingIcon?: IconName;
  trailingLabel?: string;
  testID?: string;
}) {
  return (
    <View
      testID={props.testID}
      class="flex-row items-center gap-3 px-4 min-h-[48px] py-2"
      onPress={props.onPress}
      activeStyle={{ backgroundColor: color("panel-hover") }}
      role="button"
      accessibilityLabel={props.label}
    >
      {props.icon ? <Icon name={props.icon} size={16} tone={props.danger ? "status-error" : "toolbar-icon"} /> : null}
      {props.activity && props.activity !== "Idle" ? <StatusDot activity={props.activity} size={8} /> : null}
      <View class="flex-1 gap-0.5">
        <Text class={`text-[15px] truncate ${props.danger ? "text-destructive" : "text-foreground"}`}>{props.label}</Text>
        {props.detail ? <Text class="text-[12px] text-fg-muted truncate">{props.detail}</Text> : null}
      </View>
      {props.selected ? <Icon name="check" size={15} tone="link" /> : null}
      {props.onTrailing ? (
        <IconButton icon={props.trailingIcon ?? "dots"} variant="toolbar" label={props.trailingLabel ?? "More"} onPress={props.onTrailing} />
      ) : null}
    </View>
  );
}

function Separator() {
  return <View class="h-px bg-panel-separator mx-4" />;
}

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
  const tab = () => currentTab()?.id === props.tab ? currentTab() : tabOfPane(focusedPaneId() ?? 0)?.tab;
  const findTab = () => currentSession()?.tabs.find((t) => t.id === props.tab);
  const t = () => findTab();
  return (
    <SheetShell title={t() ? tabTitle(t()!) : "Tab"} testID="tab-actions-sheet">
      <Scroll class="flex-1" keyboardShouldPersistTaps="handled" contentClass="py-1">
        <SheetRow
          icon="pencil"
          label="Rename Tab…"
          onPress={() => sheet.set({ kind: "rename", target: "tab", id: props.tab, value: t()?.name ?? tabTitle(t()!) })}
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
        <SheetRow icon="arrowLeft" label="Move Tab Backward" onPress={() => { void A.moveTab(props.tab, Math.max(0, (currentSession()?.tabs.findIndex((x) => x.id === props.tab) ?? 0) - 1)); closeSheet(); }} />
        <SheetRow icon="arrowRight" label="Move Tab Forward" onPress={() => { void A.moveTab(props.tab, Math.min((currentSession()?.tabs.length ?? 2) - 1, (currentSession()?.tabs.findIndex((x) => x.id === props.tab) ?? 0) + 1)); closeSheet(); }} />
        <Separator />
        <SheetRow icon="close" danger label="Close Tab" onPress={() => { closeSheet(); void A.closeTab(props.tab); }} />
      </Scroll>
    </SheetShell>
  );
}

function PaneActionsSheet(props: { pane: number }) {
  const info = () => paneInfo(props.pane);
  const ref = () => terminalRef(props.pane);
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
        <SheetRow icon="splitRight" label="Split Right" onPress={() => { closeSheet(); void A.split(props.pane, "Right"); }} />
        <SheetRow icon="splitDown" label="Split Down" onPress={() => { closeSheet(); void A.split(props.pane, "Down"); }} />
        <SheetRow icon="zoom" label="Zoom Pane" onPress={() => { closeSheet(); void A.zoom(props.pane); }} />
        <SheetRow icon="pencil" label="Rename Pane…" onPress={() => sheet.set({ kind: "rename", target: "pane", id: props.pane, value: info()?.name ?? paneTitle(info()) })} />
        <SheetRow icon="clear" label="Clear Terminal" onPress={() => { closeSheet(); void A.clearScrollback(props.pane, true); }} />
        <Separator />
        <SheetRow icon="close" danger label="Close Pane" onPress={() => { closeSheet(); void A.closePane(props.pane); }} />
      </Scroll>
    </SheetShell>
  );
}

function SessionActionsSheet(props: { session: number }) {
  const s = () => sessions().find((x) => x.id === props.session);
  return (
    <SheetShell title={s()?.name ?? "Session"} testID="session-actions-sheet">
      <Scroll class="flex-1" keyboardShouldPersistTaps="handled" contentClass="py-1">
        <SheetRow icon="pencil" label="Rename Session…" onPress={() => sheet.set({ kind: "rename", target: "session", id: props.session, value: s()?.name ?? "" })} />
        <SheetRow
          icon="stack"
          label="Show Session"
          onPress={() => {
            currentSessionId.set(props.session);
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
            void A.closeSession(props.session);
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
  const session = currentSession;
  const here = tabOfPane(props.pane)?.tab.id;
  const tabs = computed(() => (session()?.tabs ?? []).filter((t) => t.id !== here));
  const move = (tab: number | null) => {
    closeSheet();
    void A.movePaneToTab(props.pane, tab);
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
  "pane.goToDirectory",
  "pane.insertPath",
  "pane.moveToTab",
  "app.diagnostics",
]);

function Palette() {
  const query = signal("");
  const results = computed(() => {
    const cmds = commands.filter((c) => c.palette !== false && !DESKTOP_ONLY.has(c.id) && (!c.enabled || c.enabled()));
    return fuzzyFilter(query(), cmds, (c) => `${c.title} ${c.keywords ?? ""}`).slice(0, 50);
  });
  const run = (cmd: (typeof commands)[number]) => {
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
  const s = sheet();
  if (!s) return null;
  switch (s.kind) {
    case "sessions":
      return <SessionsSheet />;
    case "pane":
      return <PaneSheet />;
    case "tab-actions":
      return <TabActionsSheet tab={s.tab} />;
    case "pane-actions":
      return <PaneActionsSheet pane={s.pane} />;
    case "session-actions":
      return <SessionActionsSheet session={s.session} />;
    case "workspace-menu":
      return <WorkspaceMenu />;
    case "rename":
      return <RenameSheet />;
    case "theme":
      return <ThemeSheet />;
    case "tabs":
      return <MoveToTabSheet pane={s.pane} />;
    case "palette":
      return <Palette />;
    default:
      return null;
  }
}
