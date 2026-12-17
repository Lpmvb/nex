// The phone's terminal screen, as Rex for iOS has it: an app header with a
// back button to Sessions, the program tile, title, path, session name and
// a menu; the terminal; horizontal swipes between the tab's panes; the key
// bar over the keyboard or the floating pane capsule; and the cover that
// says why a terminal isn't live.

import { Clipboard, computed, effect, keyboardFrame, openUrl, PanResponder, Text, untracked, View } from "nsh";
import { Nex, NexTerminal, type NexTerminalRef } from "nex-native";
import * as A from "../nex/actions";
import { currentSession, currentSessionId, currentTab, modelReceived, paneInfo, reconcileSession, sessions, status as connStatus } from "../nex/client";
import { layoutPanes } from "../nex/types";
import { terminalTheme } from "../state/appearance";
import { BASE_LINE, blinkPeriod, settings } from "../state/settings";
import { selectedPanes, terminalRef, registerTerminal, find } from "../state/ui";
import { showToast } from "../state/toasts";
import { Icon, terminalFamilies } from "../ui";
import { activeHost, hostLabel, reconnectHost } from "./hosts";
import { KeyBar } from "./KeyBar";
import { openTab } from "./session-nav";
import { appStyle, isLight, palette, palette as pal, shortCwd } from "./theme";
import { hideUndoTip, keyMods, mobileView, resetKeyMods, sheet, undoTip } from "./ui";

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

function terminalBg(): string {
  const t = terminalTheme() as any;
  return (t && typeof t.background === "string" && t.background) || "#0b0f13";
}

/** The panes of the current tab in swipe order; a zoomed pane stands alone. */
function tabPanes(): number[] {
  const t = currentTab();
  if (!t) return [];
  if (t.zoomed != null) return [t.zoomed];
  return layoutPanes(t.layout);
}

function shownPane(): number | null {
  const t = currentTab();
  if (!t) return null;
  const ids = tabPanes();
  if (ids.includes(t.focused)) return t.focused;
  return ids[0] ?? null;
}

function stepPane(delta: number) {
  const t = currentTab();
  if (!t) return;
  const ids = tabPanes();
  if (ids.length < 2) return;
  const cur = shownPane();
  const i = cur == null ? 0 : Math.max(0, ids.indexOf(cur));
  const next = ids[Math.min(ids.length - 1, Math.max(0, i + delta))];
  if (next != null && next !== cur) {
    void A.focusPane(next);
    void A.markSeen(next);
  }
}

function Header(props: { bg: string; light: boolean }) {
  const session = currentSession;
  const tab = currentTab;
  const pane = () => paneInfo(shownPane());
  const app = () => appStyle(pane());
  const text = () => (props.light ? "#111111" : "#ffffff");
  const sub = () => (props.light ? "#6e6e73" : "#9a9aa0");
  const chip = () => (props.light ? "#00000012" : "#ffffff1f");
  return (
    <View class="flex-row items-center gap-2 px-3 h-[54px]" style={{ backgroundColor: props.bg }} testID="workspace-header">
      <View
        class="w-[38px] h-[38px] rounded-full items-center justify-center"
        style={{ backgroundColor: chip() }}
        onPress={() => mobileView.set("sessions")}
        activeStyle={{ opacity: 0.5 }}
        accessibilityLabel="Sessions"
        role="button"
        testID="workspace-back"
      >
        <Icon name="chevronLeft" size={20} color={text()} />
      </View>
      <View
        class="flex-1 flex-row items-center gap-2 min-w-0"
        onPress={() => {
          if (tab()) mobileView.set("tabOverview");
        }}
        activeStyle={{ opacity: 0.6 }}
        accessibilityLabel="Tabs"
        role="button"
        testID="workspace-title"
      >
        <View class="w-[26px] h-[26px] rounded-[7px] items-center justify-center shrink-0" style={{ backgroundColor: app().bg }}>
          <Icon name={app().icon} size={14} color={app().fg} />
        </View>
        <View class="flex-1 min-w-0">
          <View class="flex-row items-center gap-1.5 min-w-0">
            <Text class="text-[15px] font-semibold truncate shrink-0" style={{ color: text(), maxWidth: "58%" }}>
              {app().name}
            </Text>
            <Text class="text-[13px] truncate flex-1" style={{ color: sub() }}>
              {shortCwd(pane()?.cwd ?? "")}
            </Text>
          </View>
          <Text class="text-[12px] truncate" style={{ color: sub() }}>
            {session()?.name ?? ""}
          </Text>
        </View>
      </View>
      <View
        class="w-[38px] h-[38px] rounded-full items-center justify-center"
        style={{ backgroundColor: chip() }}
        onPress={() => {
          const t = tab();
          if (t) sheet.set({ kind: "tab-actions", tab: t.id });
        }}
        activeStyle={{ opacity: 0.5 }}
        accessibilityLabel="Actions"
        role="button"
        testID="workspace-menu"
      >
        <Icon name="dots" size={19} color={text()} />
      </View>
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
      accessibilityLabel={`Terminal: ${info()?.title ?? "Terminal"}`}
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

function SelButton(props: { label: string; icon: any; onPress: () => void; testID?: string }) {
  const p = palette;
  return (
    <View
      testID={props.testID}
      class="flex-row items-center gap-1 h-[34px] px-3 rounded-full"
      onPress={props.onPress}
      activeStyle={{ opacity: 0.5 }}
      accessibilityLabel={props.label}
      role="button"
    >
      <Icon name={props.icon} size={14} color={p().accent} />
      <Text class="text-[13px] font-medium" style={{ color: p().text }}>
        {props.label}
      </Text>
    </View>
  );
}

function SelectionBar(props: { pane: number }) {
  const selected = () => !!selectedPanes()[props.pane];
  const ref = () => terminalRef(props.pane);
  const p = palette;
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
      <View class="absolute left-0 right-0 bottom-3 items-center" style={{ pointerEvents: "box-none" }}>
        <View
          class="flex-row items-center gap-0.5 px-1.5 py-1 rounded-full"
          style={{ backgroundColor: p().card, pointerEvents: "auto" }}
        >
          <SelButton label="Copy" icon="copy" onPress={() => void copy()} testID="selection-copy" />
          <SelButton label="Select All" icon="layers" onPress={() => ref()?.selectAll()} testID="selection-all" />
          <SelButton label="Paste" icon="copyPlus" onPress={() => void paste()} testID="selection-paste" />
          <SelButton label="Done" icon="check" onPress={() => ref()?.clearSelection()} testID="selection-done" />
        </View>
      </View>
    </If>
  );
}

/** The floating capsule at the bottom while the keyboard is closed: the
 * tab's program tile (opens Tab Overview), the pane switcher, and new
 * pane/tab. */
function Capsule(props: { bg: string; light: boolean }) {
  const p = palette;
  const tab = currentTab;
  const pane = () => paneInfo(shownPane());
  const app = () => appStyle(pane());
  const count = () => tabPanes().length;
  const chip = () => (props.light ? "#00000014" : "#ffffff24");
  const fg = () => (props.light ? "#111111" : "#ffffff");
  return (
    <View class="items-center pb-2 pt-1">
      <View class="flex-row items-center gap-2 rounded-full px-2 py-1.5" style={{ backgroundColor: chip() }}>
        <View
          class="w-[32px] h-[32px] rounded-full items-center justify-center"
          onPress={() => {
            if (tab()) mobileView.set("tabOverview");
          }}
          activeStyle={{ opacity: 0.5 }}
          role="button"
          accessibilityLabel="Tabs"
          testID="capsule-tabs"
        >
          <View class="w-[24px] h-[24px] rounded-[6px] items-center justify-center" style={{ backgroundColor: app().bg }}>
            <Icon name={app().icon} size={13} color={app().fg} />
          </View>
        </View>
        <View
          class="flex-row items-center gap-1 h-[32px] px-3 rounded-full"
          style={{ backgroundColor: props.light ? "#00000012" : "#00000066" }}
          onPress={() => {
            if (count() > 1) stepPane(1);
            else if (tab()) mobileView.set("tabOverview");
          }}
          activeStyle={{ opacity: 0.6 }}
          role="button"
          accessibilityLabel="Switch pane"
          testID="capsule-panes"
        >
          <Icon name="terminal" size={14} color={fg()} />
          <Text class="text-[11px] font-semibold" style={{ color: fg() }}>
            {`${count() > 1 ? `${Math.max(1, tabPanes().indexOf(shownPane() ?? 0) + 1)}/${count()}` : ""}▲`}
          </Text>
        </View>
        <View
          class="w-[32px] h-[32px] rounded-full items-center justify-center"
          style={{ backgroundColor: p().accent }}
          onPress={() => {
            const t = tab();
            if (t) sheet.set({ kind: "new-pane", session: currentSession()?.id ?? 0, pane: shownPane() ?? t.focused });
          }}
          activeStyle={{ opacity: 0.6 }}
          role="button"
          accessibilityLabel="New"
          testID="capsule-new"
        >
          <Icon name="plus" size={17} color="#ffffff" />
        </View>
      </View>
    </View>
  );
}

function ConnectionCover(props: { bg: string; light: boolean }) {
  const st = () => connStatus();
  const host = () => activeHost();
  const text = () => (props.light ? "#111111" : "#ffffff");
  const sub = () => (props.light ? "#3c3c43" : "#b0b0b6");
  return (
    <If when={st().state !== "connected"}>
      <View
        class="absolute inset-0 items-center justify-center px-8 gap-3"
        style={{ backgroundColor: props.light ? "#f2f2f7e6" : "#000000cc" }}
        testID="connection-cover"
      >
        <If
          when={st().state === "connecting" || st().state === "idle"}
          else={
            <>
              <Icon name="errorCircle" size={34} color={sub()} />
              <Text class="text-[18px] font-semibold text-center" style={{ color: text() }}>
                {`Can't reach ${hostLabel(host())}`}
              </Text>
              <Text class="text-[14px] text-center" style={{ color: sub() }}>
                {st().message ?? "Check the address, and turn on Tailscale in Settings."}
              </Text>
              <View class="flex-row items-center gap-2 pt-2">
                <View
                  class="h-[40px] px-5 rounded-[12px] items-center justify-center"
                  style={{ backgroundColor: pal().accent }}
                  onPress={() => void reconnectHost()}
                  role="button"
                  accessibilityLabel="Retry"
                  testID="connection-retry"
                >
                  <Text class="text-[15px] font-semibold" style={{ color: "#ffffff" }}>
                    Retry
                  </Text>
                </View>
                <View
                  class="h-[40px] px-5 rounded-[12px] items-center justify-center"
                  style={{ backgroundColor: props.light ? "#00000010" : "#ffffff24" }}
                  onPress={() => mobileView.set("sessions")}
                  role="button"
                  accessibilityLabel="Sessions"
                >
                  <Text class="text-[15px] font-medium" style={{ color: text() }}>
                    Sessions
                  </Text>
                </View>
              </View>
            </>
          }
        >
          <Icon name="spinner" size={28} color={sub()} />
          <Text class="text-[17px] font-semibold" style={{ color: text() }}>
            {`Connecting to ${hostLabel(host())}…`}
          </Text>
          <Text class="text-[13px]" style={{ color: sub() }}>
            {(host()?.address ?? "").replace(/^https?:\/\//, "")}
          </Text>
        </If>
      </View>
    </If>
  );
}

function UndoNotice() {
  const tip = undoTip;
  const p = palette;
  const undo = async () => {
    const title = tip()?.title ?? "";
    hideUndoTip();
    try {
      await Nex.rexCall("client.undo_close", {});
      showToast({ kind: "success", title: `${title} restored` });
    } catch (e) {
      showToast({ kind: "error", title: "Couldn't undo", body: String((e as any)?.message ?? e) });
    }
  };
  return (
    <If when={tip() != null}>
      <View class="absolute left-3 right-3 top-[58px] items-center" style={{ pointerEvents: "box-none", zIndex: 10 }}>
        <View
          class="flex-row items-center gap-3 h-[44px] pl-4 pr-2 rounded-full"
          style={{ backgroundColor: p().card, pointerEvents: "auto" }}
          testID="undo-notice"
        >
          <Text class="text-[14px] font-medium" style={{ color: p().text }}>
            {tip()?.title ?? ""}
          </Text>
          <View
            class="h-[34px] px-3 rounded-full items-center justify-center"
            style={{ backgroundColor: p().accent }}
            onPress={() => void undo()}
            role="button"
            accessibilityLabel="Undo"
            testID="undo-button"
          >
            <Text class="text-[13px] font-semibold" style={{ color: "#ffffff" }}>
              Undo
            </Text>
          </View>
        </View>
      </View>
    </If>
  );
}

export function MobileWorkspace() {
  void modelReceived;
  const tab = currentTab;
  const shown = computed<number | null>(() => {
    tab();
    sessions();
    return shownPane();
  });
  const connected = () => connStatus().state === "connected";
  const bg = terminalBg;
  const light = () => isLight(bg());

  // Keep a session selected when the app lands in the workspace (returning
  // from a closed tab, or a session that ended).
  effect(() => {
    const all = sessions();
    const id = currentSessionId();
    if (connStatus().state !== "connected" || !modelReceived()) return;
    if (!all.length) return;
    if (id == null || !all.some((s) => s.id === id)) {
      untracked(() => reconcileSession());
    }
  });

  // Swipe left/right across the terminal to move to the next/previous pane,
  // as Rex for iOS pages between panes. Only a clearly horizontal drag is
  // taken; vertical scrolling and selection stay the terminal's.
  const pan = PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_e: any, g: any) => Math.abs(g.dx) > 26 && Math.abs(g.dx) > Math.abs(g.dy) * 2,
    onPanResponderRelease: (_e: any, g: any) => {
      if (g.dx < -46 || g.vx < -0.45) stepPane(1);
      else if (g.dx > 46 || g.vx > 0.45) stepPane(-1);
    },
  });

  const keyboardOpen = () => keyboardFrame().height > 0;

  return (
    <View class="flex-1" style={{ backgroundColor: bg() }} testID="mobile-workspace">
      <Header bg={bg()} light={light()} />
      <View class="flex-1 min-h-0" {...pan.panHandlers}>
        <If
          when={shown() != null}
          else={
            <View class="flex-1 items-center justify-center gap-3">
              <Icon name="spinner" size={26} color={light() ? "#6e6e73" : "#9a9aa0"} />
              <Text class="text-[14px]" style={{ color: light() ? "#6e6e73" : "#9a9aa0" }}>
                {connected() ? "No pane here" : "Connecting…"}
              </Text>
            </View>
          }
        >
          <Each of={shown() != null ? [shown()!] : []} key={(p: number) => p}>
            {(p: any) => <MobilePane id={p()} />}
          </Each>
        </If>
        <ConnectionCover bg={bg()} light={light()} />
        <If when={shown() != null}>
          <SelectionBar pane={shown()!} />
        </If>
      </View>
      <UndoNotice />
      <View class="pb-2">
        <View style={{ paddingBottom: keyboardOpen() ? "env(keyboard-inset-height)" : 0 }}>
          <If when={keyboardOpen()} else={<Capsule bg={bg()} light={light()} />}>
            <KeyBar pane={shown()} terminalBg={bg()} />
          </If>
          <If when={!keyboardOpen()}>
            <View style={{ paddingBottom: "env(safe-area-inset-bottom)" }} />
          </If>
        </View>
      </View>
    </View>
  );
}
