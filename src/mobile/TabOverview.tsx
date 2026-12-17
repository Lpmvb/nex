// Tab Overview, as Rex for iOS has it: a grid of live preview tiles for the
// session's tabs, the selected tab outlined, with the host and session at
// the bottom. Tap a tile to jump to that tab.

import { cleanup, computed, effect, Scroll, signal, Text, untracked, View } from "nsh";
import { Nex } from "nex-native";
import * as A from "../nex/actions";
import { currentSession, currentSessionId, currentTab, paneInfo, status as connStatus } from "../nex/client";
import type { TabInfo } from "../nex/types";
import { terminalTheme } from "../state/appearance";
import { Icon } from "../ui";
import { activeHost, hostLabel } from "./hosts";
import { appStyle, isLight, palette, shortCwd } from "./theme";
import { mobileView, sheet } from "./ui";

/** A tile's preview: the pane's screen as plain text, refreshed now and
 * then (a lightweight snapshot; the live terminal is only on the pane). */
function Preview(props: { pane: number; fg: string }) {
  const text = signal("");
  let timer: ReturnType<typeof setInterval> | null = null;
  let started = false;
  const load = async () => {
    try {
      const out = await Nex.rexFormat(props.pane);
      if (typeof out === "string") text.set(out);
    } catch {
      // Nothing to show yet.
    }
  };
  effect(() => {
    if (started) return;
    started = true;
    untracked(() => {
      void load();
      timer = setInterval(() => void load(), 1800);
    });
  });
  cleanup(() => {
    if (timer) clearInterval(timer);
    timer = null;
  });
  const shown = computed(() => {
    const lines = text().split("\n");
    // The screen's last rows: the tail of what the program drew.
    const tail = lines.slice(-26).map((l) => l.slice(0, 120));
    return tail.join("\n");
  });
  return (
    <View class="flex-1 overflow-hidden px-1 pt-0.5">
      <Text class="font-mono text-[5px]" style={{ color: props.fg, lineHeight: 6 }}>
        {shown()}
      </Text>
    </View>
  );
}

export function TabOverview() {
  const p = palette;
  const session = currentSession;
  const tab = currentTab;
  const st = () => connStatus();
  const bg = () => {
    const t = terminalTheme() as any;
    return (t && typeof t.background === "string" && t.background) || "#0b0f13";
  };
  const light = () => isLight(bg());
  const page = () => (light() ? "#f2f2f7" : "#000000");
  const text = () => (light() ? "#111111" : "#ffffff");
  const sub = () => (light() ? "#6e6e73" : "#9a9aa0");
  const chip = () => (light() ? "#00000012" : "#ffffff1f");
  const tabs = computed<TabInfo[]>(() => session()?.tabs ?? []);
  const tileTab = (t: TabInfo) => (t.zoomed != null ? t.zoomed : t.focused);
  const paneOf = (t: TabInfo) => paneInfo(tileTab(t));
  const open = (t: TabInfo) => {
    if (session()) currentSessionId.set(session()!.id);
    void A.selectTab(t.id);
    void A.focusPane(t.focused);
    void A.markSeen(t.focused);
    mobileView.set("workspace");
  };
  return (
    <View class="flex-1" style={{ backgroundColor: page() }} testID="tab-overview">
      <View class="flex-row items-center gap-2 px-3 h-[54px]">
        <View
          class="w-[38px] h-[38px] rounded-full items-center justify-center"
          style={{ backgroundColor: chip() }}
          onPress={() => mobileView.set("workspace")}
          activeStyle={{ opacity: 0.5 }}
          accessibilityLabel="Close"
          role="button"
          testID="overview-close"
        >
          <Icon name="close" size={18} color={text()} />
        </View>
        <View class="flex-1 flex-row items-center gap-2 min-w-0">
          <View
            class="w-[26px] h-[26px] rounded-[7px] items-center justify-center shrink-0"
            style={{ backgroundColor: appStyle(paneOf(tab() ?? tabs()[0])).bg }}
          >
            <Icon name={appStyle(paneOf(tab() ?? tabs()[0])).icon} size={14} color={appStyle(paneOf(tab() ?? tabs()[0])).fg} />
          </View>
          <View class="flex-1 min-w-0">
            <View class="flex-row items-center gap-1.5 min-w-0">
              <Text class="text-[15px] font-semibold truncate shrink-0" style={{ color: text(), maxWidth: "55%" }}>
                {appStyle(paneOf(tab() ?? tabs()[0])).name}
              </Text>
              <Text class="text-[13px] truncate flex-1" style={{ color: sub() }}>
                {shortCwd(paneOf(tab() ?? tabs()[0])?.cwd ?? "")}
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
        >
          <Icon name="dots" size={19} color={text()} />
        </View>
      </View>

      <Scroll class="flex-1" contentClass="px-4 pt-2 pb-4" testID="overview-scroll">
        <View class="flex-row flex-wrap gap-x-3 gap-y-4">
          <Each of={tabs()} key={(t: TabInfo) => t.id}>
            {(t: any) => {
              const item = () => t() as TabInfo;
              const active = () => tab()?.id === item().id;
              const pane = () => paneOf(item());
              const app = () => appStyle(pane());
              return (
                <View class="gap-2" style={{ width: "48%" }} testID={`overview-tile-${item().id}`}>
                  <View
                    class="rounded-[14px] overflow-hidden"
                    style={{
                      height: 190,
                      backgroundColor: bg(),
                      borderWidth: active() ? 2.5 : 1,
                      borderColor: active() ? (light() ? "#111111" : "#ffffff") : chip(),
                    }}
                    onPress={() => open(item())}
                    activeStyle={{ opacity: 0.7 }}
                    role="button"
                    accessibilityLabel={`Open ${app().name}`}
                  >
                    <Preview pane={tileTab(item())} fg={light() ? "#1a1a1a" : "#e6e6e6"} />
                    <View
                      class="absolute inset-0"
                      onPress={() => open(item())}
                      activeStyle={{ opacity: 0.7 }}
                      accessibilityLabel={`Open ${app().name}`}
                      role="button"
                    />
                  </View>
                  <View class="flex-row items-center gap-2 px-0.5">
                    <View class="w-[24px] h-[24px] rounded-[6px] items-center justify-center shrink-0" style={{ backgroundColor: app().bg }}>
                      <Icon name={app().icon} size={13} color={app().fg} />
                    </View>
                    <Text class="flex-1 text-[14px] font-medium truncate" style={{ color: text() }}>
                      {`${app().name} ${shortCwd(pane()?.cwd ?? "")}`}
                    </Text>
                    <View
                      class="w-[28px] h-[28px] items-center justify-center"
                      onPress={() => sheet.set({ kind: "tab-actions", tab: item().id })}
                      activeStyle={{ opacity: 0.5 }}
                      accessibilityLabel="Tab actions"
                      role="button"
                    >
                      <Icon name="dots" size={16} color={sub()} />
                    </View>
                  </View>
                </View>
              );
            }}
          </Each>
        </View>
      </Scroll>

      <View class="items-center gap-2 pb-4" style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 16px)" }}>
        <View
          class="flex-row items-center gap-2 h-[36px] px-3 rounded-full"
          style={{ backgroundColor: chip() }}
          onPress={() => sheet.set({ kind: "host-menu" })}
          activeStyle={{ opacity: 0.6 }}
          role="button"
          accessibilityLabel="Host"
        >
          <Icon name="laptop" size={16} color={text()} />
          <Text class="text-[14px] font-semibold" style={{ color: text() }}>
            {hostLabel(activeHost())}
          </Text>
          <Icon name="chevronUpDown" size={13} color={text()} />
        </View>
        <Text class="text-[17px] font-semibold" style={{ color: text() }}>
          {session()?.name ?? ""}
        </Text>
        <View class="flex-row items-center gap-1.5">
          <Each of={tabs()} key={(t: TabInfo) => t.id}>
            {(t: any) => (
              <View
                class="w-[5px] h-[5px] rounded-full"
                style={{ backgroundColor: tab()?.id === t().id ? text() : sub(), opacity: tab()?.id === t().id ? 1 : 0.4 }}
              />
            )}
          </Each>
        </View>
        <Text class="text-[11px]" style={{ color: sub() }}>
          {st().state === "connected" ? `${tabs().length} tab${tabs().length === 1 ? "" : "s"} · swipe the terminal left or right to change pane` : st().state}
        </Text>
      </View>
      <View style={{ height: 0 }} />
    </View>
  );
}
