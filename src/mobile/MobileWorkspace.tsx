// The phone workspace: session pill, the session's tabs, the focused pane's
// terminal, the key bar, and the cover that says when the server is out of
// reach. One pane shows at a time (zoom or the focused one); with several
// panes a chip over the terminal says which and switches them.

import { Clipboard, computed, effect, openUrl, Scroll, Text, untracked, View } from "nsh";
import { NexTerminal, type NexTerminalRef } from "nex-native";
import * as A from "../nex/actions";
import { currentSession, currentSessionId, currentTab, focusedPaneId, modelReceived, paneInfo, sessions, status as connStatus } from "../nex/client";
import { layoutPanes } from "../nex/types";
import { terminalTheme } from "../state/appearance";
import { BASE_LINE, blinkPeriod, settings } from "../state/settings";
import { selectedPanes, terminalRef, registerTerminal, find } from "../state/ui";
import { showToast } from "../state/toasts";
import { Icon, IconButton, StatusDot, ShellTile, color, terminalFamilies } from "../ui";
import { paneTitle, tabActivity, tabTitle } from "../workspace/titles";
import { activeHost, connectHost, hostLabel, reconnectHost } from "./hosts";
import { KeyBar } from "./KeyBar";
import { keyMods, resetKeyMods, sheet } from "./ui";

function lineHeight(): number {
  return BASE_LINE * (1 + settings().lineHeight / 100);
}

function openLink(url: string) {
  const mode = settings().linkHandling;
  if (mode === "neverOpen") return;
  if (mode === "alwaysOpen" || /^https?:/i.test(url)) {
    openUrl(url);
    return;
  }
  showToast({ kind: "info", title: "Open link?", body: url, action: { label: "Open", run: () => openUrl(url) } }, 8000);
}

function TopBar() {
  const session = currentSession;
  const tab = currentTab;
  const tabs = () => session()?.tabs ?? [];
  return (
    <View class="flex-row items-center gap-1 px-2 h-[46px] bg-chrome" testID="mobile-top-bar">
      <View
        testID="session-pill"
        class="flex-row items-center gap-1 h-[32px] pl-2 pr-1.5 rounded-full shrink-0 max-w-[150px]"
        onPress={() => sheet.set({ kind: "sessions" })}
        activeStyle={{ backgroundColor: color("toolbar-pressed") }}
        accessibilityLabel="Sessions"
      >
        <Icon name="stack" size={14} tone="toolbar-icon" />
        <Text class="text-[13px] font-semibold text-foreground truncate shrink">{session()?.name ?? "Sessions"}</Text>
        <Icon name="chevronDown" size={11} tone="toolbar-icon" />
      </View>
      <Scroll horizontal scrollbar={false} class="flex-1 min-w-0" contentClass="flex-row items-center gap-1">
        <Each of={tabs()} key={(t: any) => t.id}>
          {(t: any, i: any) => {
            const active = () => tab()?.id === t().id;
            const act = () => tabActivity(t());
            return (
              <View
                testID={`tab-${i()}`}
                class={`flex-row items-center gap-1.5 h-[30px] pl-1.5 pr-1.5 rounded-full shrink-0 max-w-[190px] border ${active() ? "bg-tab border-tab-border" : "border-transparent"}`}
                onPress={() => void A.selectTab(t().id)}
                onLongPress={() => sheet.set({ kind: "tab-actions", tab: t().id })}
                activeStyle={{ opacity: 0.7 }}
              >
                <ShellTile size={18} />
                <Text class={`text-[13px] truncate shrink ${active() ? "text-foreground" : "text-tab-foreground-inactive"}`}>{tabTitle(t())}</Text>
                <If when={act() !== "Idle"}>
                  <StatusDot activity={act()} size={7} />
                </If>
                <If when={active()}>
                  <View
                    class="w-[20px] h-[20px] items-center justify-center rounded-full"
                    onPress={() => void A.closeTab(t().id)}
                    accessibilityLabel="Close Tab"
                    role="button"
                  >
                    <Icon name="close" size={11} tone="toolbar-icon" />
                  </View>
                </If>
              </View>
            );
          }}
        </Each>
        <View
          testID="tab-new"
          class="w-[30px] h-[30px] items-center justify-center rounded-full shrink-0"
          onPress={() => void A.newTab()}
          activeStyle={{ backgroundColor: color("toolbar-pressed") }}
          accessibilityLabel="New Tab"
          role="button"
        >
          <Icon name="plus" size={15} tone="toolbar-icon" />
        </View>
      </Scroll>
      <IconButton icon="command" variant="toolbar" label="Command Palette" onPress={() => sheet.set({ kind: "palette" })} testID="open-palette" />
      <IconButton icon="dots" variant="toolbar" label="More" onPress={() => sheet.set({ kind: "workspace-menu" })} testID="open-menu" />
    </View>
  );
}

function SelectionBar(props: { pane: number }) {
  const selected = () => !!selectedPanes()[props.pane];
  const ref = () => terminalRef(props.pane);
  const copy = async () => {
    const t = ref();
    if (!t) return;
    const text = await t.selection();
    if (text) await Clipboard.writeText(text);
    t.clearSelection();
  };
  const paste = async () => {
    const t = ref();
    if (!t) return;
    try {
      const text = await Clipboard.readText();
      if (text) t.paste(text);
    } catch {
      // No clipboard text.
    }
  };
  return (
    <If when={selected()}>
      <View class="absolute left-0 right-0 bottom-2 items-center" style={{ pointerEvents: "box-none" }}>
        <View class="flex-row items-center gap-1 px-1.5 py-1 rounded-full bg-panel border border-panel-border" style={{ pointerEvents: "auto" }}>
          <SelButton label="Copy" icon="copy" onPress={() => void copy()} testID="selection-copy" />
          <SelButton label="Select All" icon="layers" onPress={() => ref()?.selectAll()} testID="selection-all" />
          <SelButton label="Paste" icon="copyPlus" onPress={() => void paste()} testID="selection-paste" />
          <SelButton label="Done" icon="check" onPress={() => ref()?.clearSelection()} testID="selection-done" />
        </View>
      </View>
    </If>
  );
}

function SelButton(props: { label: string; icon: any; onPress: () => void; testID?: string }) {
  return (
    <View
      testID={props.testID}
      class="flex-row items-center gap-1 h-[30px] px-2.5 rounded-full"
      onPress={props.onPress}
      activeStyle={{ backgroundColor: color("panel-hover") }}
      accessibilityLabel={props.label}
      role="button"
    >
      <Icon name={props.icon} size={13} tone="toolbar-icon" />
      <Text class="text-[12px] font-medium text-foreground">{props.label}</Text>
    </View>
  );
}

/** The pane's terminal at the phone's size. */
function MobilePane(props: { id: number }) {
  let ref: NexTerminalRef | undefined;
  const tab = () => currentTab();
  const active = () => {
    const t = tab();
    return !!t && (t.zoomed === props.id || t.focused === props.id);
  };
  const info = () => paneInfo(props.id);
  return (
    <NexTerminal
      ref={(r) => {
        ref = r;
        registerTerminal(props.id, r);
      }}
      class="flex-1"
      pane={props.id}
      theme={terminalTheme()}
      fontFamily={terminalFamilies(settings().fontFamily, settings().fallbackFonts)}
      fontSize={settings().fontSize}
      lineHeight={lineHeight()}
      letterSpacing={settings().characterSpacing}
      paddingX={settings().paddingX}
      paddingY={settings().paddingY}
      cursorShape={settings().cursorStyle}
      cursorBlink={blinkPeriod(settings().cursorBlink) > 0 && active()}
      active={active()}
      dim={find()?.pane === props.id ? 0.35 : 0}
      search={find()?.pane === props.id ? find()!.query : null}
      searchRegex={find()?.regex ?? false}
      copyOnSelect={settings().copyOnSelect}
      modifier={keyMods().ctrl ? "ctrl" : keyMods().alt ? "alt" : null}
      onModifierUsed={() => resetKeyMods()}
      testID="pane-terminal"
      accessibilityLabel={`Terminal: ${paneTitle(info())}`}
      onPress={() => {
        if (!active()) void A.focusPane(props.id);
      }}
      onFocusChange={(e: { focused: boolean }) => {
        if (e.focused && !active()) void A.focusPane(props.id);
      }}
      onSelectionChange={(e: { selected: boolean }) => selectedPanes.update((m) => ({ ...m, [props.id]: e.selected }))}
      onCopy={(e: { text: string }) => {
        if (settings().copyOnSelect) Clipboard.writeText(e.text);
      }}
      onOpenLink={(e: { url: string }) => openLink(e.url)}
    />
  );
}

function ConnectionCover() {
  const st = () => connStatus();
  const host = () => activeHost();
  const name = () => hostLabel(host());
  return (
    <If when={st().state !== "connected"}>
      <View class="absolute inset-0 bg-chrome items-center justify-center px-6 gap-3" testID="connection-cover">
        <If
          when={st().state === "connecting"}
          else={
            <>
              <Icon name="errorCircle" size={30} tone="status-error" />
              <Text class="text-[16px] font-semibold text-foreground">Can't reach {name()}</Text>
              {st().message ? <Text class="text-[13px] text-fg-secondary text-center">{st().message}</Text> : null}
              <View class="flex-row items-center gap-2 pt-2">
                <View
                  class="h-[38px] px-4 rounded-full bg-primary items-center justify-center"
                  onPress={() => void reconnectHost()}
                  role="button"
                  accessibilityLabel="Retry"
                  testID="connection-retry"
                >
                  <Text class="text-[14px] font-semibold text-primary-foreground">Retry</Text>
                </View>
                <View
                  class="h-[38px] px-4 rounded-full bg-button items-center justify-center"
                  onPress={() => sheet.set({ kind: "workspace-menu" })}
                  role="button"
                  accessibilityLabel="Hosts"
                >
                  <Text class="text-[14px] font-medium text-foreground">Hosts</Text>
                </View>
              </View>
            </>
          }
        >
          <Icon name="spinner" size={26} tone="toolbar-icon" />
          <Text class="text-[16px] font-semibold text-foreground">Connecting to {name()}…</Text>
          <Text class="text-[13px] text-fg-muted">{host()?.address}</Text>
        </If>
      </View>
    </If>
  );
}

function PaneChip(props: { panes: number[]; shown: number | null }) {
  const index = () => Math.max(0, props.panes.indexOf(props.shown ?? -1));
  return (
    <If when={props.panes.length > 1 && props.shown != null}>
      <View class="absolute right-2 top-2" style={{ pointerEvents: "box-none" }}>
        <View
          class="flex-row items-center gap-1 h-[28px] px-2.5 rounded-full bg-panel border border-panel-border"
          onPress={() => sheet.set({ kind: "pane" })}
          role="button"
          accessibilityLabel="Panes"
          testID="pane-chip"
          style={{ pointerEvents: "auto" }}
        >
          <Icon name="layers" size={12} tone="toolbar-icon" />
          <Text class="text-[12px] font-medium text-foreground">{`Pane ${index() + 1}/${props.panes.length}`}</Text>
        </View>
      </View>
    </If>
  );
}

export function MobileWorkspace() {
  const session = currentSession;
  const tab = currentTab;
  const panes = computed(() => (tab() ? layoutPanes(tab()!.layout) : []));
  const shown = computed<number | null>(() => {
    const t = tab();
    if (!t) return null;
    const list = layoutPanes(t.layout);
    if (t.zoomed != null && list.includes(t.zoomed)) return t.zoomed;
    if (list.includes(t.focused)) return t.focused;
    return list[0] ?? null;
  });
  const connected = () => connStatus().state === "connected";

  // Like the desktop's workspace: a server that has sessions shows its most
  // recently active one; a new server gets a session when it has none.
  let creating = false;
  effect(() => {
    const st = connStatus();
    const all = sessions();
    const received = modelReceived();
    untracked(() => {
      if (st.state !== "connected" || !received) return;
      if (all.length === 0) {
        if (creating) return;
        creating = true;
        void A.newSession().then((id) => {
          if (id == null) creating = false;
        }, () => (creating = false));
        return;
      }
      creating = false;
      const id = currentSessionId();
      if (id == null || !all.some((s) => s.id === id)) {
        const next = [...all].sort((a, b) => b.last_active_at - a.last_active_at)[0];
        currentSessionId.set(next.id);
      }
    });
  });

  return (
    <View class="flex-1" testID="mobile-workspace">
      <TopBar />
      <View class="flex-1 bg-pane">
        <If when={connected() && shown() != null}>
          <MobilePane id={shown()!} />
        </If>
        <If when={connected() && shown() == null}>
          <View class="flex-1 items-center justify-center gap-3 px-6">
            <Icon name="terminal" size={30} tone="toolbar-icon" />
            <Text class="text-[15px] font-semibold text-foreground">No open session</Text>
            <View
              class="h-[36px] px-4 rounded-full bg-primary items-center justify-center"
              onPress={() => void A.newSession()}
              role="button"
              accessibilityLabel="New Session"
            >
              <Text class="text-[14px] font-semibold text-primary-foreground">New Session</Text>
            </View>
          </View>
        </If>
        <If when={connected() && shown() != null}>
          <SelectionBar pane={shown()!} />
        </If>
        <PaneChip panes={panes()} shown={shown()} />
        <ConnectionCover />
      </View>
      <View class="bg-chrome" style={{ paddingBottom: "env(keyboard-inset-height)" }}>
        <View class="bg-chrome" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
          <KeyBar pane={connected() ? shown() : null} />
        </View>
      </View>
    </View>
  );
}
