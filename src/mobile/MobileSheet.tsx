// The phone's sheets, in the Rex (iOS) style: host menus, the Connect to
// Remote Host sheet, the terminal's tab/pane menus, the new pane sheet,
// renames, themes, moving a pane to another tab, and the command palette.

import { Clipboard, computed, Keyboard, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Nex } from "nex-native";
import * as A from "../nex/actions";
import { currentSession, currentSessionId, currentTab, focusedPaneId, paneInfo, sessions, tabOfPane } from "../nex/client";
import { layoutPanes } from "../nex/types";
import { appearance, customThemes } from "../state/appearance";
import { commands } from "../state/commands";
import { fuzzyFilter } from "../state/fuzzy";
import { setSetting, settings } from "../state/settings";
import { builtInThemes, type TerminalTheme } from "../state/themes";
import { showToast } from "../state/toasts";
import { terminalRef } from "../state/ui";
import { Icon } from "../ui";
import { ConnectSheet, HostActionsSheet, HostMenuSheet, PairSheet } from "./ConnectSheets";
import { Group, Separator, SheetBody, SheetRow, SheetShell } from "./sheet-parts";
import { ComposerSheet, DirSheet, ThemeActionsSheet } from "./sheets-extra";
import { appStyle, palette } from "./theme";
import { closeSheet, hideUndoTip, mobileView, sheet, showUndoTip } from "./ui";
import { paneTitle, tabTitle } from "../workspace/titles";

function closeWithUndo(kind: string, action: () => Promise<void>) {
  closeSheet();
  void action().then(() => showUndoTip(`${kind} closed`));
}

function TabActionsSheet(props: { tab: number }) {
  const p = palette;
  const tabId = props.tab;
  const findTab = () => {
    for (const s of sessions()) {
      const t = s.tabs.find((x) => x.id === tabId);
      if (t) return { session: s, tab: t };
    }
    return null;
  };
  const t = () => findTab()?.tab;
  const session = () => findTab()?.session;
  const paneId = () => {
    const tab = t();
    if (!tab) return null;
    return tab.zoomed ?? tab.focused;
  };
  const pane = () => paneInfo(paneId());
  const multi = () => (t() ? layoutPanes(t()!.layout).length > 1 : false);
  const act = (fn: () => void) => {
    closeSheet();
    fn();
  };
  return (
    <SheetShell title={t() ? tabTitle(t()!) : "Tab"} subtitle={session()?.name} testID="tab-actions-sheet">
      <SheetBody>
        <Group>
          <SheetRow
            icon="pencil"
            label="Compose Input…"
            onPress={() => {
              const id = paneId();
              if (id != null) sheet.set({ kind: "composer", pane: id });
            }}
          />
          <Separator inset={52} />
          <SheetRow
            icon="pencil"
            label="Rename Tab…"
            onPress={() => sheet.set({ kind: "rename", target: "tab", id: tabId, value: t()?.name ?? tabTitle(t()!) })}
          />
          <Separator inset={52} />
          <SheetRow
            icon="stackPlus"
            label="New Tab"
            onPress={() =>
              act(() => {
                const sid = session()?.id;
                if (sid != null) void A.newTab({ session: sid });
              })
            }
          />
        </Group>

        <Group>
          <SheetRow icon="splitRight" label="Split Right" onPress={() => act(() => paneId() != null && void A.split(paneId()!, "Right"))} />
          <Separator inset={52} />
          <SheetRow icon="splitDown" label="Split Down" onPress={() => act(() => paneId() != null && void A.split(paneId()!, "Down"))} />
          <Separator inset={52} />
          <SheetRow icon="splitDown" label="Split Left" onPress={() => act(() => paneId() != null && void A.split(paneId()!, "Left"))} />
          <Separator inset={52} />
          <SheetRow icon="splitRight" label="Split Up" onPress={() => act(() => paneId() != null && void A.split(paneId()!, "Up"))} />
          <Separator inset={52} />
          <SheetRow
            icon="zoom"
            label={t()?.zoomed != null ? "Restore Pane" : "Zoom Pane"}
            onPress={() => act(() => paneId() != null && void A.zoom(paneId()!))}
          />
        </Group>

        <Group>
          <SheetRow icon="folder" label="Go to Directory…" onPress={() => { const id = paneId(); if (id != null) sheet.set({ kind: "dir", pane: id, insert: false }); }} />
          <Separator inset={52} />
          <SheetRow icon="fileText" label="Insert Path…" onPress={() => { const id = paneId(); if (id != null) sheet.set({ kind: "dir", pane: id, insert: true }); }} />
          <Separator inset={52} />
          <SheetRow
            icon="pencil"
            label="Rename Pane…"
            onPress={() => {
              const id = paneId();
              if (id != null) sheet.set({ kind: "rename", target: "pane", id, value: paneInfo(id)?.name ?? paneTitle(paneInfo(id)) });
            }}
          />
          <Separator inset={52} />
          <SheetRow icon="layers" label="Move Pane to Tab…" onPress={() => { const id = paneId(); if (id != null) sheet.set({ kind: "tabs", pane: id }); }} />
          <Separator inset={52} />
          <SheetRow
            icon="clear"
            label="Clear Terminal"
            onPress={() =>
              act(() => {
                const id = paneId();
                if (id != null) {
                  void A.clearScrollback(id, true);
                  void A.markSeen(id);
                }
              })
            }
          />
        </Group>

        <Group>
          <If when={multi()}>
            <SheetRow
              icon="close"
              label="Close Pane"
              danger
              onPress={() => {
                const id = paneId();
                if (id != null) closeWithUndo("Pane", () => A.closePane(id));
              }}
            />
            <Separator inset={52} />
          </If>
          <SheetRow
            icon="close"
            label="Close Tab"
            danger
            onPress={() => closeWithUndo("Tab", () => A.closeTab(tabId))}
          />
          <Separator inset={52} />
          <SheetRow
            icon="trash"
            label="Close Session"
            danger
            detail={session() ? (session()!.tabs.length > 1 ? `${session()!.tabs.length} tabs will close` : "Its last tab will close") : undefined}
            onPress={() => {
              const sid = session()?.id;
              if (sid == null) return;
              closeWithUndo("Session", async () => {
                await A.closeSession(sid);
                mobileView.set("sessions");
              });
            }}
          />
        </Group>
      </SheetBody>
    </SheetShell>
  );
}

function PaneActionsSheet(props: { pane: number }) {
  const pane = props.pane;
  const info = () => paneInfo(pane);
  const ref = () => terminalRef(pane);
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
      <SheetBody>
        <Group>
          <SheetRow icon="copy" label="Copy" onPress={() => void copy()} />
          <Separator inset={52} />
          <SheetRow icon="copyPlus" label="Paste" onPress={() => void paste()} />
          <Separator inset={52} />
          <SheetRow icon="layers" label="Select All" onPress={() => { ref()?.selectAll(); closeSheet(); }} />
        </Group>
        <Group>
          <SheetRow icon="splitRight" label="Split Right" onPress={() => { closeSheet(); void A.split(pane, "Right"); }} />
          <Separator inset={52} />
          <SheetRow icon="splitDown" label="Split Down" onPress={() => { closeSheet(); void A.split(pane, "Down"); }} />
          <Separator inset={52} />
          <SheetRow icon="zoom" label="Zoom Pane" onPress={() => { closeSheet(); void A.zoom(pane); }} />
          <Separator inset={52} />
          <SheetRow icon="pencil" label="Rename Pane…" onPress={() => sheet.set({ kind: "rename", target: "pane", id: pane, value: info()?.name ?? paneTitle(info()) })} />
          <Separator inset={52} />
          <SheetRow icon="clear" label="Clear Terminal" onPress={() => { closeSheet(); void A.clearScrollback(pane, true); }} />
        </Group>
        <Group>
          <SheetRow icon="close" danger label="Close Pane" onPress={() => closeWithUndo("Pane", () => A.closePane(pane))} />
        </Group>
      </SheetBody>
    </SheetShell>
  );
}

function SessionActionsSheet(props: { session: number }) {
  const sessionId = props.session;
  const s = () => sessions().find((x) => x.id === sessionId);
  return (
    <SheetShell title={s()?.name ?? "Session"} testID="session-actions-sheet">
      <SheetBody>
        <Group>
          <SheetRow icon="pencil" label="Rename Session…" onPress={() => sheet.set({ kind: "rename", target: "session", id: sessionId, value: s()?.name ?? "" })} />
          <Separator inset={52} />
          <SheetRow icon="stackPlus" label="New Tab" onPress={() => { closeSheet(); void A.newTab({ session: sessionId }); }} />
          <Separator inset={52} />
          <SheetRow icon="stack" label="Show Session" onPress={() => { currentSessionId.set(sessionId); closeSheet(); }} />
        </Group>
        <Group>
          <SheetRow
            icon="trash"
            danger
            label="Close Session"
            onPress={() =>
              closeWithUndo("Session", async () => {
                await A.closeSession(sessionId);
                mobileView.set("sessions");
              })
            }
          />
        </Group>
      </SheetBody>
    </SheetShell>
  );
}

function NewPaneSheet(props: { session: number; pane: number }) {
  const p = palette;
  const pane = props.pane;
  const act = (fn: () => void) => {
    closeSheet();
    fn();
  };
  return (
    <SheetShell title="New" testID="new-pane-sheet">
      <SheetBody>
        <Group>
          <SheetRow icon="stackPlus" label="New Tab" onPress={() => act(() => void A.newTab({ session: props.session }))} testID="new-tab" />
        </Group>
        <Group>
          <SheetRow icon="splitRight" label="Split Right" onPress={() => act(() => void A.split(pane, "Right"))} testID="split-right" />
          <Separator inset={52} />
          <SheetRow icon="splitDown" label="Split Down" onPress={() => act(() => void A.split(pane, "Down"))} testID="split-down" />
          <Separator inset={52} />
          <SheetRow icon="splitDown" label="Split Left" onPress={() => act(() => void A.split(pane, "Left"))} testID="split-left" />
          <Separator inset={52} />
          <SheetRow icon="splitRight" label="Split Up" onPress={() => act(() => void A.split(pane, "Up"))} testID="split-up" />
        </Group>
        <Group>
          <SheetRow icon="terminal" label="New Session" onPress={() => act(() => void A.newSession().then((id) => { if (id != null) { currentSessionId.set(id); mobileView.set("workspace"); } }))} />
        </Group>
        <Text class="text-[12px] px-4" style={{ color: p().secondary }}>
          A split runs a new shell beside this pane. New Tab opens another shell in this session.
        </Text>
      </SheetBody>
    </SheetShell>
  );
}

function RenameSheet() {
  const s = sheet();
  if (!s || s.kind !== "rename") return null;
  const p = palette;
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
      <View class="px-4 pt-1 pb-6 gap-3">
        <Input
          value={value()}
          onChange={(e) => value.set(e.value)}
          onSubmit={save}
          autoFocus
          autoCorrect={false}
          autoCapitalize="none"
          class="h-[44px] text-[16px] px-3.5 rounded-[12px]"
          style={{ backgroundColor: p().card, color: p().text }}
          accessibilityLabel={title}
          testID="rename-input"
        />
        <View class="flex-row gap-2 justify-end">
          <View class="h-[38px] px-4 rounded-full items-center justify-center" style={{ backgroundColor: p().card }} onPress={closeSheet} role="button" accessibilityLabel="Cancel">
            <Text class="text-[15px] font-medium" style={{ color: p().text }}>
              Cancel
            </Text>
          </View>
          <View class="h-[38px] px-5 rounded-full items-center justify-center" style={{ backgroundColor: p().accent }} onPress={save} role="button" accessibilityLabel="Save" testID="rename-save">
            <Text class="text-[15px] font-semibold" style={{ color: "#ffffff" }}>
              Save
            </Text>
          </View>
        </View>
      </View>
    </SheetShell>
  );
}

function ThemeSheet() {
  const p = palette;
  const themes = computed<TerminalTheme[]>(() => [...builtInThemes, ...customThemes()].filter((t) => t.appearance === appearance()));
  const current = () => (appearance() === "dark" ? settings().darkTheme : settings().lightTheme);
  return (
    <SheetShell title={`${appearance() === "dark" ? "Dark" : "Light"} Theme`} testID="theme-sheet">
      <SheetBody>
        <Group>
          <Each of={themes()} key={(t: TerminalTheme) => t.id}>
            {(t: any, i: any) => (
              <View>
                {i() > 0 ? <Separator inset={52} /> : null}
                <View
                  class="flex-row items-center gap-3 px-4 min-h-[48px] py-2"
                  onPress={() => setSetting(appearance() === "dark" ? "darkTheme" : "lightTheme", t().id)}
                  activeStyle={{ backgroundColor: p().cardPressed }}
                  role="button"
                  accessibilityLabel={t().name}
                >
                  <View class="w-[28px] h-[28px] rounded-[8px] items-center justify-center" style={{ backgroundColor: t().background }}>
                    <View class="w-[9px] h-[9px] rounded-full" style={{ backgroundColor: t().foreground }} />
                  </View>
                  <Text class="flex-1 text-[16px] truncate" style={{ color: p().text }}>
                    {t().name}
                  </Text>
                  <If when={current() === t().id}>
                    <Icon name="check" size={16} color={p().accent} />
                  </If>
                </View>
              </View>
            )}
          </Each>
        </Group>
        <Text class="text-[12px] px-4" style={{ color: p().secondary }}>
          Themes are managed in Settings ▸ Themes. Long-press a theme there for its actions.
        </Text>
      </SheetBody>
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
      <SheetBody>
        <Group>
          <Each of={tabs()} key={(t: any) => t.id}>
            {(t: any) => (
              <View>
                <SheetRow icon="terminal" label={tabTitle(t())} onPress={() => move(t().id)} />
                <Separator inset={52} />
              </View>
            )}
          </Each>
          <SheetRow icon="stackPlus" label="New Tab" onPress={() => move(null)} />
        </Group>
      </SheetBody>
    </SheetShell>
  );
}

/** Commands that make no sense on the phone: the desktop's window, its
 * updater and keyboard shortcuts, and the shells of the computer the
 * desktop app runs on. */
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

/** What only the phone has (Rex for iOS's command palette entries). */
const PHONE_COMMANDS: PaletteItem[] = [
  {
    id: "phone.compose",
    title: "Compose Input…",
    group: "Pane",
    keywords: "compose message photo file attach upload",
    run: () => {
      const p = focusedPaneId();
      if (p != null) sheet.set({ kind: "composer", pane: p });
    },
  },
  {
    id: "phone.newSession",
    title: "New Session",
    group: "Session",
    keywords: "create session add",
    run: () =>
      void A.newSession().then((id) => {
        if (id != null) {
          currentSessionId.set(id);
          mobileView.set("workspace");
        }
      }),
  },
  {
    id: "phone.addHost",
    title: "Add Remote Host…",
    group: "Host",
    keywords: "host remote add server address tailscale",
    run: () => sheet.set({ kind: "connect" }),
  },
  {
    id: "phone.sessions",
    title: "Sessions",
    group: "Session",
    keywords: "home list hosts",
    run: () => mobileView.set("sessions"),
  },
  {
    id: "phone.overview",
    title: "Tab Overview",
    group: "Tab",
    keywords: "tabs overview preview",
    run: () => mobileView.set("tabOverview"),
  },
  {
    id: "phone.undo",
    title: "Undo Close",
    group: "Session",
    keywords: "undo reopen restore closed pane tab session",
    run: () => {
      void Nex.rexCall("client.undo_close", {})
        .then(() => showToast({ kind: "success", title: "Reopened" }))
        .catch((e: any) => showToast({ kind: "error", title: "Couldn't undo", body: String(e?.message ?? e) }));
    },
  },
  { id: "phone.keyboardShow", title: "Show Keyboard", group: "App", keywords: "keyboard type input", run: () => terminalRef(focusedPaneId())?.focus() },
  { id: "phone.keyboardHide", title: "Hide Keyboard", group: "App", keywords: "keyboard dismiss close", run: () => Keyboard.dismiss() },
  { id: "phone.insertPath", title: "Insert Path…", group: "Pane", keywords: "insert path file folder", run: () => { const p = focusedPaneId(); if (p != null) sheet.set({ kind: "dir", pane: p, insert: true }); } },
  { id: "phone.goToDir", title: "Go to Directory…", group: "Pane", keywords: "cd folder directory path", run: () => { const p = focusedPaneId(); if (p != null) sheet.set({ kind: "dir", pane: p, insert: false }); } },
  { id: "phone.settings", title: "Settings…", group: "App", keywords: "preferences configure", run: () => mobileView.set("settings") },
  { id: "phone.addTab", title: "New Tab", group: "Tab", keywords: "create tab window add", run: () => void A.newTab() },
];

function Palette() {
  const p = palette;
  const query = signal("");
  const results = computed(() => {
    const cmds = commands.filter((c) => c.palette !== false && !DESKTOP_ONLY.has(c.id) && (!c.enabled || c.enabled()));
    const items: PaletteItem[] = [
      ...PHONE_COMMANDS.filter((c) => (c.id === "phone.compose" || c.id === "phone.insertPath" || c.id === "phone.goToDir" || c.id === "phone.overview" || c.id === "phone.addTab" ? focusedPaneId() != null || c.id === "phone.addTab" : true)),
      ...cmds.map((c): PaletteItem => ({ id: c.id, title: c.title, group: c.group, keywords: c.keywords, run: c.run })),
    ];
    return fuzzyFilter(query(), items, (c) => `${c.title} ${c.keywords ?? ""}`).slice(0, 60);
  });
  const run = (cmd: PaletteItem) => {
    closeSheet();
    cmd.run();
  };
  return (
    <View
      class="absolute inset-0"
      style={{ zIndex: 30, backgroundColor: p().page, paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(keyboard-inset-height)" }}
      testID="palette"
    >
      <View class="flex-row items-center gap-2 px-3 h-[52px]">
        <View class="flex-1 flex-row items-center gap-2 h-[40px] px-3 rounded-[12px]" style={{ backgroundColor: p().card }}>
          <Icon name="search" size={16} color={p().secondary} />
          <Input
            value={query()}
            onChange={(e) => query.set(e.value)}
            autoFocus
            autoCorrect={false}
            autoCapitalize="none"
            placeholder="Search commands"
            class="flex-1 text-[16px]"
            style={{ color: p().text }}
            accessibilityLabel="Search commands"
            testID="palette-input"
          />
        </View>
        <View class="h-[36px] px-2 items-center justify-center" onPress={closeSheet} role="button" accessibilityLabel="Cancel">
          <Text class="text-[16px]" style={{ color: p().accent }}>
            Cancel
          </Text>
        </View>
      </View>
      <View class="flex-1 min-h-0">
        <View class="flex-1 min-h-0 px-4 pt-1">
          <View class="rounded-[16px] overflow-hidden" style={{ backgroundColor: p().card }}>
            <Each of={results()} key={(r: any) => r.item.id}>
              {(r: any, i: any) => (
                <View>
                  {i() > 0 ? <Separator inset={16} /> : null}
                  <View
                    testID={`palette-${r().item.id}`}
                    class="flex-row items-center gap-3 px-4 min-h-[46px] py-2"
                    onPress={() => run(r().item)}
                    activeStyle={{ backgroundColor: p().cardPressed }}
                    role="button"
                    accessibilityLabel={r().item.title}
                  >
                    <Text class="flex-1 text-[16px] truncate" style={{ color: p().text }}>
                      {r().item.title}
                    </Text>
                    <Text class="text-[12px]" style={{ color: p().secondary }}>
                      {r().item.group}
                    </Text>
                  </View>
                </View>
              )}
            </Each>
            <If when={results().length === 0}>
              <View class="py-8 items-center">
                <Text class="text-[14px]" style={{ color: p().secondary }}>
                  No commands found
                </Text>
              </View>
            </If>
          </View>
        </View>
      </View>
    </View>
  );
}

export function MobileSheet() {
  // Each kind is its own If: the app's components run once, so a sheet that
  // is replaced by another must mount anew rather than read `sheet()` once
  // for the wrong kind.
  const s = sheet;
  return (
    <>
      <If when={s()?.kind === "connect"}>
        <ConnectSheet />
      </If>
      <If when={s()?.kind === "pair"}>
        <PairSheet />
      </If>
      <If when={s()?.kind === "host-menu"}>
        <HostMenuSheet />
      </If>
      <If when={s()?.kind === "host-actions"}>
        <HostActionsSheet host={(s() as any)?.host ?? ""} />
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
      <If when={s()?.kind === "new-pane"}>
        <NewPaneSheet session={(s() as any)?.session ?? 0} pane={(s() as any)?.pane ?? 0} />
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
