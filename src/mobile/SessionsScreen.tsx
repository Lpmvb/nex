// The phone's home, as Rex for iOS's sessions screen: the connected host's
// sessions grouped with a row for each tab (program, path, activity and
// time), other saved hosts below, and the floating Settings, Search/Filter
// and Activity controls at the bottom.

import { computed, effect, Scroll, signal, Text, untracked, View } from "nsh";
import { Input } from "nsh/base";
import * as A from "../nex/actions";
import { modelReceived, paneInfo, sessions, status as connStatus } from "../nex/client";
import { layoutPanes, type PaneInfo, type SessionInfo, type TabInfo } from "../nex/types";
import { Icon } from "../ui";
import { activeHost, activeHostId, connectHost, hostLabel, hosts, hostsLoaded, reconnectHost } from "./hosts";
import { openTab } from "./session-nav";
import { activityLine, activityPill, appStyle, elapsed, palette, shortCwd } from "./theme";
import { mobileView, sheet } from "./ui";

function Tile(props: { pane?: PaneInfo; size?: number; dot?: boolean }) {
  const st = () => appStyle(props.pane);
  const s = props.size ?? 30;
  return (
    <View class="relative shrink-0">
      <View class="rounded-[8px] items-center justify-center" style={{ width: s, height: s, backgroundColor: st().bg }}>
        <Icon name={st().icon} size={Math.round(s * 0.55)} color={st().fg} />
      </View>
      <If when={!!props.dot}>
        <View
          class="absolute rounded-full"
          style={{ width: 9, height: 9, right: -2, top: -2, backgroundColor: "#0a84ff", borderWidth: 1.5, borderColor: palette().card }}
        />
      </If>
    </View>
  );
}

function RowMenu(props: { onPress: () => void }) {
  return (
    <View
      class="w-[30px] h-[40px] items-center justify-center"
      onPress={props.onPress}
      activeStyle={{ opacity: 0.5 }}
      accessibilityLabel="Tab actions"
      role="button"
    >
      <Icon name="dots" size={17} color={palette().secondary} />
    </View>
  );
}

/** One tab's row in a session's card (or in Activity). */
function TabRow(props: { session: number; tab: number; showSession?: boolean }) {
  const p = palette;
  const sess = () => sessions().find((s) => s.id === props.session);
  const tab = () => sess()?.tabs.find((t) => t.id === props.tab);
  const paneId = () => {
    const t = tab();
    if (!t) return null;
    const ids = t.zoomed != null ? [t.zoomed] : layoutPanes(t.layout);
    return ids.includes(t.focused) ? t.focused : (ids[0] ?? null);
  };
  const pane = () => paneInfo(paneId());
  const app = () => appStyle(pane());
  const summary = () => activityLine(pane());
  const pill = () => activityPill(pane()?.activity);
  const dot = () => !!pane()?.bell;
  const open = () => {
    if (props.session != null && props.tab != null) openTab(props.session, props.tab, paneId() ?? undefined);
  };
  return (
    <View
      class="flex-row items-center gap-3 pl-3 pr-1.5 py-2.5"
      onPress={open}
      activeStyle={{ backgroundColor: p().cardPressed }}
      role="button"
      accessibilityLabel={`${app().name} ${shortCwd(pane()?.cwd ?? "")}`}
      testID={`tab-row-${props.tab}`}
    >
      <Tile pane={pane()} dot={dot()} />
      <View class="flex-1 min-w-0 gap-[3px]">
        <View class="flex-row items-center gap-1.5 min-w-0">
          <Text class="text-[16px] font-medium truncate shrink-0" style={{ color: p().text, maxWidth: "62%" }}>
            {app().name}
          </Text>
          <Text class="text-[14px] truncate flex-1" style={{ color: p().secondary }}>
            {shortCwd(pane()?.cwd ?? "")}
          </Text>
        </View>
        <View class="flex-row items-center gap-1.5 min-w-0">
          <Text class="text-[13px] truncate flex-1" style={{ color: p().secondary }}>
            {props.showSession ? `${sess()?.name ?? ""}${summary() ? ` · ${summary()}` : ""}` : summary()}
          </Text>
          <If when={!!pill()}>
            <View class="h-[20px] px-2 rounded-[10px] items-center justify-center" style={{ backgroundColor: pill()!.bg }}>
              <Text class="text-[11px] font-semibold" style={{ color: pill()!.fg }}>
                {pill()!.label}
              </Text>
            </View>
          </If>
          <Text class="text-[11px]" style={{ color: p().tertiary }}>
            {elapsed(pane()?.last_output_ms ?? 0)}
          </Text>
        </View>
      </View>
      <RowMenu onPress={() => sheet.set({ kind: "tab-actions", tab: props.tab })} />
      <Icon name="chevronRight" size={13} color={p().tertiary} />
    </View>
  );
}

function SessionGroup(props: { session: number; collapsed: Record<number, boolean>; toggle: (id: number) => void; query: string }) {
  const p = palette;
  const s = () => sessions().find((x) => x.id === props.session);
  const tabs = computed<TabInfo[]>(() => {
    const all = s()?.tabs ?? [];
    const q = props.query.trim().toLowerCase();
    if (!q) return all;
    return all.filter((t) => {
      const pane = paneInfo(t.focused);
      const text = `${appStyle(pane).name} ${pane?.cwd ?? ""} ${pane?.title ?? ""} ${s()?.name ?? ""}`.toLowerCase();
      return text.includes(q);
    });
  });
  return (
    <If when={!!s() && (tabs().length > 0 || props.query.trim() === "")}>
      <View class="gap-1.5" testID={`session-group-${props.session}`}>
        <View class="flex-row items-center gap-2 px-2 h-[30px]">
          <Text class="flex-1 text-[15px] font-medium truncate" style={{ color: p().secondary }}>
            {s()?.name ?? ""}
          </Text>
          <View
            class="w-[28px] h-[28px] items-center justify-center"
            onPress={() => {
              const id = props.session;
              void A.newTab({ session: id });
            }}
            activeStyle={{ opacity: 0.5 }}
            accessibilityLabel={`New tab in ${s()?.name ?? "session"}`}
            role="button"
          >
            <Icon name="circlePlus" size={19} color={p().secondary} />
          </View>
          <View
            class="w-[28px] h-[28px] items-center justify-center"
            onPress={() => props.toggle(props.session)}
            activeStyle={{ opacity: 0.5 }}
            accessibilityLabel="Collapse session"
            role="button"
          >
            <Icon name={props.collapsed[props.session] ? "chevronRight" : "chevronDown"} size={17} color={p().secondary} />
          </View>
        </View>
        <If when={!props.collapsed[props.session]}>
          <View class="rounded-[14px] overflow-hidden" style={{ backgroundColor: p().card }}>
            <Each of={tabs()} key={(t: TabInfo) => t.id}>
              {(t: any, i: any) => (
                <View>
                  {i() > 0 ? <View class="h-px ml-[54px]" style={{ backgroundColor: p().separator }} /> : null}
                  <TabRow session={props.session} tab={t().id} />
                </View>
              )}
            </Each>
          </View>
        </If>
      </View>
    </If>
  );
}

const ACTIVITY_ORDER: { key: string; label: string }[] = [
  { key: "Blocked", label: "Blocked" },
  { key: "Error", label: "Failed" },
  { key: "Working", label: "Working" },
  { key: "Done", label: "Done" },
];

function ActivityList(props: { query: string }) {
  const p = palette;
  const groups = computed(() => {
    const q = props.query.trim().toLowerCase();
    const out: { key: string; label: string; rows: { session: number; tab: number }[] }[] = ACTIVITY_ORDER.map((x) => ({ ...x, rows: [] }));
    for (const s of sessions()) {
      for (const t of s.tabs) {
        const ids = layoutPanes(t.layout);
        const pane = paneInfo(t.zoomed ?? t.focused) ?? paneInfo(ids[0]);
        const a = pane?.activity ?? "Idle";
        const g = out.find((x) => x.key === a);
        if (!g) continue;
        if (q) {
          const text = `${appStyle(pane).name} ${pane?.cwd ?? ""} ${s.name}`.toLowerCase();
          if (!text.includes(q)) continue;
        }
        g.rows.push({ session: s.id, tab: t.id });
      }
    }
    return out.filter((g) => g.rows.length > 0);
  });
  return (
    <View class="gap-3">
      <Each of={groups()} key={(g: any) => g.key}>
        {(g: any) => (
          <View class="gap-1.5">
            <Text class="px-2 text-[15px] font-medium" style={{ color: p().secondary }}>
              {g().label}
            </Text>
            <View class="rounded-[14px] overflow-hidden" style={{ backgroundColor: p().card }}>
              <Each of={g().rows} key={(r: any) => `${r.session}-${r.tab}`}>
                {(r: any, i: any) => (
                  <View>
                    {i() > 0 ? <View class="h-px ml-[54px]" style={{ backgroundColor: p().separator }} /> : null}
                    <TabRow session={r().session} tab={r().tab} showSession />
                  </View>
                )}
              </Each>
            </View>
          </View>
        )}
      </Each>
    </View>
  );
}

function OtherHost(props: { hostId: string }) {
  const p = palette;
  const h = () => hosts().find((x) => x.id === props.hostId);
  const connecting = () => activeHostId() === props.hostId && connStatus().state === "connecting";
  return (
    <View class="gap-1.5">
      <View class="flex-row items-center gap-2 px-2 h-[34px]">
        <Icon name="laptop" size={20} color={p().text} />
        <Text class="flex-1 text-[17px] font-bold truncate" style={{ color: p().text }}>
          {hostLabel(h())}
        </Text>
        <View
          class="w-[28px] h-[28px] items-center justify-center"
          onPress={() => sheet.set({ kind: "host-actions", host: props.hostId })}
          accessibilityLabel={`Host actions for ${hostLabel(h())}`}
          role="button"
        >
          <Icon name="dots" size={17} color={p().secondary} />
        </View>
      </View>
      <View class="rounded-[14px] overflow-hidden" style={{ backgroundColor: p().card }}>
        <View
          class="flex-row items-center gap-3 px-3 py-3"
          onPress={() => void connectHost(props.hostId)}
          activeStyle={{ backgroundColor: p().cardPressed }}
          role="button"
          accessibilityLabel={`Connect to ${hostLabel(h())}`}
          testID={`host-connect-${props.hostId}`}
        >
          <View class="w-[30px] h-[30px] rounded-[8px] items-center justify-center" style={{ backgroundColor: p().pill }}>
            <Icon name={connecting() ? "spinner" : "plug"} size={16} color={p().secondary} />
          </View>
          <View class="flex-1 min-w-0">
            <Text class="text-[15px] font-medium" style={{ color: p().text }}>
              {connecting() ? "Connecting…" : "Connect"}
            </Text>
            <Text class="text-[13px] truncate" style={{ color: p().secondary }}>
              {(h()?.address ?? "").replace(/^https?:\/\//, "")}
            </Text>
          </View>
          <Icon name="chevronRight" size={13} color={p().tertiary} />
        </View>
      </View>
    </View>
  );
}

export function SessionsScreen() {
  void hostsLoaded;
  void mobileView;
  const p = palette;
  const query = signal("");
  const searchOpen = signal(false);
  const filterOpen = signal(false);
  const hostFilter = signal<string>("all");
  const activity = signal(false);
  const collapsed = signal<Record<number, boolean>>({});
  const toggleCollapse = (id: number) => collapsed.set({ ...collapsed(), [id]: !collapsed()[id] });

  // First launch with no hosts: offer to connect one right away, as Rex
  // for iOS does.
  let offered = false;
  effect(() => {
    const loaded = hostsLoaded();
    const all = hosts();
    if (!loaded || offered) return;
    offered = true;
    untracked(() => {
      if (all.length === 0) sheet.set({ kind: "connect" });
    });
  });

  const active = () => activeHost();
  const connected = () => connStatus().state === "connected" && modelReceived();
  const visibleHosts = computed(() => {
    const f = hostFilter();
    if (f === "online") return hosts().filter((h) => h.id === activeHostId() && connected());
    if (f === "all") return hosts();
    return hosts().filter((h) => h.id === f);
  });
  const others = computed(() => {
    const a = activeHostId();
    return visibleHosts().filter((h) => h.id !== a);
  });
  const activeVisible = computed(() => {
    const a = activeHostId();
    return visibleHosts().some((h) => h.id === a);
  });
  const mainSessions = computed<SessionInfo[]>(() => {
    const q = query().trim().toLowerCase();
    const all = sessions();
    if (!q) return all;
    return all.filter((s) => {
      if (s.name.toLowerCase().includes(q)) return true;
      return s.tabs.some((t) => {
        const pane = paneInfo(t.focused);
        return `${appStyle(pane).name} ${pane?.cwd ?? ""} ${pane?.title ?? ""}`.toLowerCase().includes(q);
      });
    });
  });

  return (
    <View class="flex-1" style={{ backgroundColor: p().page }} testID="sessions-screen">
      {/* Host bar */}
      <View class="flex-row items-center gap-2 px-4 pt-2 pb-2">
        <Icon name="laptop" size={20} color={p().text} />
        <Text class="flex-1 text-[20px] font-bold truncate" style={{ color: p().text }} testID="host-title">
          {active() ? hostLabel(active()) : "Rex"}
        </Text>
        <View
          class="w-[34px] h-[34px] items-center justify-center"
          onPress={() => sheet.set({ kind: "host-menu" })}
          activeStyle={{ opacity: 0.5 }}
          accessibilityLabel="Host menu"
          role="button"
          testID="host-menu"
        >
          <Icon name="dots" size={20} color={p().secondary} />
        </View>
      </View>

      <Scroll class="flex-1" contentClass="px-4 pb-32 gap-5" testID="sessions-scroll">
        <If when={hosts().length === 0}>
          <View class="items-center gap-3 pt-16 px-6">
            <View class="w-[64px] h-[64px] rounded-[16px] items-center justify-center" style={{ backgroundColor: p().card }}>
              <Icon name="laptop" size={30} color={p().secondary} />
            </View>
            <Text class="text-[20px] font-bold" style={{ color: p().text }}>
              Connect to a Rex Server
            </Text>
            <Text class="text-[14px] text-center" style={{ color: p().secondary }}>
              Your terminal sessions stay on your computer. Add its address or pair with its QR code to see them here.
            </Text>
            <View
              class="h-[44px] px-6 rounded-[12px] items-center justify-center mt-2"
              style={{ backgroundColor: p().accent }}
              onPress={() => sheet.set({ kind: "connect" })}
              role="button"
              accessibilityLabel="Connect to Remote Host"
              testID="connect-empty"
            >
              <Text class="text-[15px] font-semibold" style={{ color: "#ffffff" }}>
                Connect to Remote Host
              </Text>
            </View>
          </View>
        </If>

        <If when={hosts().length > 0 && activeVisible() && active() != null}>
          <View class="gap-3">
            <If
              when={connected()}
              else={
                <View class="rounded-[14px] px-4 py-4 items-start gap-2" style={{ backgroundColor: p().card }} testID="host-state">
                  <If
                    when={connStatus().state === "connecting" || connStatus().state === "idle"}
                    else={
                      <>
                        <Text class="text-[16px] font-semibold" style={{ color: p().text }}>
                          Can't reach {hostLabel(active())}
                        </Text>
                        <Text class="text-[13px]" style={{ color: p().secondary }}>
                          {connStatus().message ?? "Check the address and that Tailscale is connected."}
                        </Text>
                        <View class="flex-row gap-2 pt-1">
                          <View
                            class="h-[36px] px-4 rounded-[10px] items-center justify-center"
                            style={{ backgroundColor: p().accent }}
                            onPress={() => void reconnectHost()}
                            role="button"
                            accessibilityLabel="Retry"
                            testID="connection-retry"
                          >
                            <Text class="text-[14px] font-semibold" style={{ color: "#ffffff" }}>
                              Retry
                            </Text>
                          </View>
                          <View
                            class="h-[36px] px-4 rounded-[10px] items-center justify-center"
                            style={{ backgroundColor: p().pill }}
                            onPress={() => mobileView.set("settings")}
                            role="button"
                            accessibilityLabel="Tailscale settings"
                          >
                            <Text class="text-[14px] font-medium" style={{ color: p().text }}>
                              Tailscale
                            </Text>
                          </View>
                        </View>
                      </>
                    }
                  >
                    <View class="flex-row items-center gap-2">
                      <Icon name="spinner" size={16} color={p().secondary} />
                      <Text class="text-[15px] font-medium" style={{ color: p().text }}>
                        Connecting to {hostLabel(active())}…
                      </Text>
                    </View>
                    <Text class="text-[13px]" style={{ color: p().secondary }}>
                      {(active()?.address ?? "").replace(/^https?:\/\//, "")}
                    </Text>
                  </If>
                </View>
              }
            >
              <If when={activity()}>
                <ActivityList query={query()} />
              </If>
              <If when={!activity()}>
                <If
                  when={mainSessions().length > 0}
                  else={
                    <View class="rounded-[14px] px-4 py-6 items-center gap-2" style={{ backgroundColor: p().card }}>
                      <Text class="text-[15px] font-medium" style={{ color: p().text }}>
                        No sessions yet
                      </Text>
                      <View
                        class="h-[36px] px-4 rounded-[10px] items-center justify-center mt-1"
                        style={{ backgroundColor: p().accent }}
                        onPress={() => void A.newSession()}
                        role="button"
                        accessibilityLabel="New Session"
                        testID="new-session-empty"
                      >
                        <Text class="text-[14px] font-semibold" style={{ color: "#ffffff" }}>
                          New Session
                        </Text>
                      </View>
                    </View>
                  }
                >
                  <Each of={mainSessions()} key={(s: SessionInfo) => s.id}>
                    {(s: any) => <SessionGroup session={s().id} collapsed={collapsed()} toggle={toggleCollapse} query={query()} />}
                  </Each>
                </If>
              </If>
            </If>
          </View>
        </If>

        <Each of={others()} key={(h: any) => h.id}>
          {(h: any) => <OtherHost hostId={h().id} />}
        </Each>
      </Scroll>

      {/* Floating bottom controls */}
      <View
        class="absolute left-0 right-0 bottom-0 px-4"
        style={{ paddingBottom: "env(safe-area-inset-bottom)", pointerEvents: "box-none" }}
      >
        <If when={searchOpen()}>
          <View class="mb-2">
            <Input
              value={query()}
              onChange={(e) => query.set(e.value)}
              placeholder="Search sessions"
              autoCorrect={false}
              autoCapitalize="none"
              autoFocus
              class="h-[40px] text-[15px] px-3 rounded-[12px]"
              style={{ backgroundColor: p().card, color: p().text }}
              accessibilityLabel="Search sessions"
              testID="sessions-search-input"
            />
          </View>
        </If>
        <If when={filterOpen()}>
          <View class="mb-2 rounded-[14px] overflow-hidden" style={{ backgroundColor: p().card }}>
            <Each
              of={[{ id: "all", label: "All Hosts" }, { id: "online", label: "Online Hosts" }, ...hosts().map((h) => ({ id: h.id, label: hostLabel(h) }))]}
              key={(x: any) => x.id}
            >
              {(x: any) => (
                <View
                  class="flex-row items-center gap-3 px-4 h-[44px]"
                  onPress={() => {
                    hostFilter.set(x().id);
                    filterOpen.set(false);
                  }}
                  activeStyle={{ backgroundColor: p().cardPressed }}
                  role="button"
                  accessibilityLabel={x().label}
                >
                  <Text class="flex-1 text-[15px]" style={{ color: p().text }}>
                    {x().label}
                  </Text>
                  <If when={hostFilter() === x().id}>
                    <Icon name="check" size={16} color={p().accent} />
                  </If>
                </View>
              )}
            </Each>
          </View>
        </If>
        <View class="flex-row items-center justify-between pb-1">
          <View
            class="w-[44px] h-[44px] rounded-full items-center justify-center"
            style={{ backgroundColor: p().card }}
            onPress={() => mobileView.set("settings")}
            activeStyle={{ opacity: 0.6 }}
            accessibilityLabel="Settings"
            role="button"
            testID="open-settings"
          >
            <Icon name="gear" size={20} color={p().text} />
          </View>
          <View
            class="flex-row items-center rounded-full"
            style={{ backgroundColor: p().card, height: 44 }}
          >
            <View
              class="w-[56px] h-[44px] items-center justify-center rounded-full"
              onPress={() => {
                searchOpen.update((v) => !v);
                if (!searchOpen()) query.set("");
              }}
              activeStyle={{ opacity: 0.5 }}
              accessibilityLabel="Search"
              role="button"
              testID="open-search"
            >
              <Icon name="search" size={19} color={p().text} />
            </View>
            <View class="w-px h-[20px]" style={{ backgroundColor: p().separator }} />
            <View
              class="w-[56px] h-[44px] items-center justify-center rounded-full"
              onPress={() => filterOpen.update((v) => !v)}
              activeStyle={{ opacity: 0.5 }}
              accessibilityLabel="Filter hosts"
              role="button"
              testID="open-filter"
            >
              <Icon name="filter" size={19} color={p().text} />
            </View>
          </View>
          <View
            class="w-[44px] h-[44px] rounded-full items-center justify-center"
            style={{ backgroundColor: activity() ? p().accent : p().accent }}
            onPress={() => activity.update((v) => !v)}
            activeStyle={{ opacity: 0.7 }}
            accessibilityLabel="Activity"
            role="button"
            testID="toggle-activity"
          >
            <Icon name={activity() ? "activity" : "eye"} size={20} color="#ffffff" />
          </View>
        </View>
      </View>
    </View>
  );
}
