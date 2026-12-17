// Settings on the phone, in Rex for iOS's shape: grouped cards with
// coloured icon tiles, values at the right, a search field at the bottom,
// and pages for General, Remote Hosts, Interface, Themes, Terminal,
// Keyboard, Tailscale, Developer and About.

import { computed, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Nex } from "nex-native";
import { status as connStatus } from "../nex/client";
import { setSetting, settings, type CloseConfirm } from "../state/settings";
import { diagnosticsOpen, settingsPage } from "../state/ui";
import { showToast } from "../state/toasts";
import { Button, Card, Icon, PopupSelect, Row, Section, Segmented, Switch, color, type IconName } from "../ui";
import { PAGES } from "../settings/SettingsWindow";
import { AdvancedFontPage, TerminalPage } from "../settings/TerminalPage";
import { NotificationsPage, StatusPage } from "../settings/NotificationsPages";
import { activeHost, connectHost, disconnectHost, hostLabel, hosts, removeHost } from "./hosts";
import { hostForm, mobileView, settingsFrom, sheet } from "./ui";
import { KEY_CATALOG, barKeys } from "./key-catalog";
import { MobileThemesPage } from "./MobileThemesPage";
import { MobileTailscalePage } from "./MobileTailscale";
import { Group, Separator, SheetBody, SheetRow } from "./sheet-parts";
import { palette } from "./theme";

interface Category {
  id: string;
  title: string;
  icon: IconName;
  tile: string;
  value?: () => string;
  badge?: () => string;
}

function pageTitle(page: string): string {
  return PAGES.find((p) => p.id === page)?.title ?? CATEGORIES.find((c) => c.id === page)?.title ?? "Settings";
}

function parentOf(page: string): string | null {
  const p = PAGES.find((x) => x.id === page);
  if (p?.parent) return p.parent;
  if (page === "terminal:font") return "terminal";
  if (page.startsWith("status:")) return "notifications";
  return null;
}

const CATEGORIES: Category[] = [
  { id: "general", title: "General", icon: "gear", tile: "#8e8e93" },
  { id: "hosts", title: "Remote Hosts", icon: "globe", tile: "#af52de", badge: () => (hosts().length ? String(hosts().length) : "") },
  { id: "interface", title: "Interface", icon: "sidebar", tile: "#007aff", value: () => (settings().colorScheme === "auto" ? "Auto" : settings().colorScheme === "light" ? "Light" : "Dark") },
  { id: "themes", title: "Themes", icon: "palette", tile: "#ff2d55", value: () => displayThemeName(settings().colorScheme === "dark" ? settings().darkTheme : settings().lightTheme) },
  { id: "terminal", title: "Terminal", icon: "terminal", tile: "#1c1c1e", value: () => `${settings().fontSize} pt` },
  { id: "keyboard", title: "Keyboard", icon: "keyboard", tile: "#8e8e93" },
  { id: "tailscale", title: "Tailscale", icon: "globe", tile: "#0a84ff" },
  { id: "developer", title: "Developer", icon: "hammer", tile: "#8e8e93" },
  { id: "about", title: "About", icon: "info", tile: "#ff9500", value: () => appVersion() },
];

const GROUPS: Category[][] = [
  CATEGORIES.filter((c) => c.id === "general" || c.id === "hosts"),
  CATEGORIES.filter((c) => c.id === "interface" || c.id === "themes"),
  CATEGORIES.filter((c) => c.id === "terminal" || c.id === "keyboard"),
  CATEGORIES.filter((c) => c.id === "tailscale" || c.id === "developer"),
  CATEGORIES.filter((c) => c.id === "about"),
];

function appVersion(): string {
  try {
    return Nex.version();
  } catch {
    return "";
  }
}

function displayThemeName(id: string): string {
  // Theme ids are lower-case slugs; show them as words ("merino-light").
  return id
    .split(/[-_]/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");
}

function ToggleRow(props: { label: string; detail?: string; checked: boolean; onChange: (v: boolean) => void; testID?: string }) {
  const p = palette;
  return (
    <View class="flex-row items-center gap-3 px-4 min-h-[48px] py-2" testID={props.testID}>
      <View class="flex-1 min-w-0">
        <Text class="text-[16px]" style={{ color: p().text }}>
          {props.label}
        </Text>
        {props.detail ? (
          <Text class="text-[12px]" style={{ color: p().secondary }}>
            {props.detail}
          </Text>
        ) : null}
      </View>
      <Switch label={props.label} checked={props.checked} onChange={props.onChange} />
    </View>
  );
}

function ChoiceRow(props: { label: string; value: string; testID?: string }) {
  const p = palette;
  return (
    <View class="flex-row items-center gap-3 px-4 min-h-[48px] py-2" testID={props.testID}>
      <Text class="flex-1 text-[16px]" style={{ color: p().text }}>
        {props.label}
      </Text>
      <Text class="text-[15px]" style={{ color: p().secondary }}>
        {props.value}
      </Text>
    </View>
  );
}

function GeneralPage() {
  const st = () => connStatus();
  const p = palette;
  return (
    <View class="gap-4" testID="page-general">
      <Group>
        <SheetRow icon="info" label="Version" value={appVersion() || "—"} />
        <Separator inset={52} />
        <SheetRow icon="laptop" label="Host" value={activeHost() ? hostLabel(activeHost()) : "Not connected"} />
        <Separator inset={52} />
        <SheetRow icon="globe" label="Address" value={activeHost()?.address?.replace(/^https?:\/\//, "") ?? "—"} />
        <Separator inset={52} />
        <SheetRow icon="plug" label="Server" value={st().server ? `${st().server?.version ?? ""}` : st().state} />
      </Group>
      <Text class="text-[12px] px-4" style={{ color: p().secondary }}>
        Rex on this phone is a client of a Rex server on your computer. Sessions keep running there when the phone disconnects.
      </Text>
    </View>
  );
}

function HostsSettings() {
  const st = () => connStatus();
  const p = palette;
  return (
    <View class="gap-4" testID="page-hosts">
      <Group>
        <If
          when={hosts().length > 0}
          else={
            <View class="px-4 py-5 items-center">
              <Text class="text-[14px]" style={{ color: p().secondary }}>
                No hosts yet. Add the computer running Rex.
              </Text>
            </View>
          }
        >
          <Each of={hosts()} key={(h: any) => h.id}>
            {(h: any, i: any) => (
              <View>
                {i() > 0 ? <Separator inset={52} /> : null}
                <View class="flex-row items-center gap-2 pl-4 pr-2 min-h-[52px] py-2">
                  <View class="w-[30px] h-[30px] rounded-[8px] items-center justify-center shrink-0" style={{ backgroundColor: "#af52de" }}>
                    <Icon name="laptop" size={16} color="#ffffff" />
                  </View>
                  <View class="flex-1 min-w-0" onPress={() => void connectHost(h().id)} role="button" accessibilityLabel={hostLabel(h())}>
                    <View class="flex-row items-center gap-1.5">
                      <Text class="text-[16px] font-medium truncate" style={{ color: p().text }}>
                        {hostLabel(h())}
                      </Text>
                      <If when={activeHost()?.id === h().id && st().state === "connected"}>
                        <View class="w-[7px] h-[7px] rounded-full" style={{ backgroundColor: "#34c759" }} />
                      </If>
                    </View>
                    <Text class="text-[12px] truncate" style={{ color: p().secondary }}>
                      {h().address.replace(/^https?:\/\//, "")}
                    </Text>
                  </View>
                  <View
                    class="w-[36px] h-[36px] items-center justify-center"
                    onPress={() => hostForm.set({ id: h().id })}
                    activeStyle={{ opacity: 0.5 }}
                    accessibilityLabel={`Edit ${hostLabel(h())}`}
                    role="button"
                  >
                    <Icon name="pencil" size={17} color={p().accent} />
                  </View>
                  <View
                    class="w-[36px] h-[36px] items-center justify-center"
                    onPress={() => removeHost(h().id)}
                    activeStyle={{ opacity: 0.5 }}
                    accessibilityLabel={`Remove ${hostLabel(h())}`}
                    role="button"
                  >
                    <Icon name="trash" size={17} color="#ff3b30" />
                  </View>
                </View>
              </View>
            )}
          </Each>
        </If>
      </Group>
      <Group>
        <SheetRow
          icon="plus"
          label="Add Remote Host…"
          onPress={() => {
            mobileView.set("sessions");
            setTimeout(() => sheet.set({ kind: "connect" }), 0);
          }}
          testID="hosts-add"
        />
        <If when={!!activeHost() && st().state === "connected"}>
          <Separator inset={52} />
          <SheetRow icon="plug" label="Disconnect" danger onPress={() => disconnectHost()} />
        </If>
      </Group>
      <Text class="text-[12px] px-4" style={{ color: p().secondary }}>
        A Rex server is identified by its address (for example https://studio.tail7ba961.ts.net). It admits devices signed in to your tailnet.
      </Text>
    </View>
  );
}

function InterfacePage() {
  const s = settings;
  const p = palette;
  return (
    <View class="gap-4" testID="page-interface">
      <View class="gap-1.5">
        <Text class="text-[13px] font-medium px-4" style={{ color: p().secondary }}>
          Color Scheme
        </Text>
        <View class="flex-row gap-2 px-4">
          <Each of={[{ v: "auto", label: "Auto" }, { v: "light", label: "Light" }, { v: "dark", label: "Dark" }]} key={(x: any) => x.v}>
            {(x: any) => (
              <View
                class="flex-1 h-[58px] rounded-[14px] items-center justify-center"
                style={{
                  backgroundColor: p().card,
                  borderWidth: 2,
                  borderColor: s().colorScheme === x().v ? p().accent : "transparent",
                }}
                onPress={() => setSetting("colorScheme", x().v as any)}
                role="button"
                accessibilityLabel={x().label}
              >
                <Text class="text-[15px] font-medium" style={{ color: p().text }}>
                  {x().label}
                </Text>
              </View>
            )}
          </Each>
        </View>
      </View>
      <Group>
        <ToggleRow label="Tint with Theme" detail="Match terminal colors or use standard app colors." checked={s().tintWithTheme} onChange={(v) => setSetting("tintWithTheme", v)} />
        <Separator inset={16} />
        <ChoiceRow label="Closing Last Tab" value={s().closeConfirm === "never" ? "Close Session" : "Ask"} />
        <Separator inset={16} />
        <ChoiceRow label="Animation" value={s().animationStyle} />
      </Group>
    </View>
  );
}

function KeyboardPage() {
  const s = settings;
  const p = palette;
  const ids = computed(() => barKeys(s().keyBarKeys).map((k) => k.id));
  const write = (list: string[]) => setSetting("keyBarKeys", list);
  const rows = computed(() => {
    const on = ids().map((id) => KEY_CATALOG.find((k) => k.id === id)!).filter(Boolean);
    const off = KEY_CATALOG.filter((k) => !ids().includes(k.id));
    return [...on, ...off];
  });
  const toggleKey = (id: string, on: boolean) => {
    const list = ids().slice();
    if (on) {
      if (!list.includes(id)) list.push(id);
    } else {
      const next = list.filter((x) => x !== id);
      if (next.length === 0) {
        showToast({ kind: "info", title: "The key bar keeps at least one key" });
        return;
      }
      write(next);
      return;
    }
    write(list);
  };
  const move = (id: string, delta: number) => {
    const list = ids().slice();
    const i = list.indexOf(id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= list.length) return;
    list[i] = list[j];
    list[j] = id;
    write(list);
  };
  return (
    <View class="gap-4" testID="page-keyboard">
      <Group>
        <ToggleRow label="Key Bar" detail="Show the row of keys above the keyboard." checked={ids().length > 0} onChange={() => write([])} />
        <Separator inset={16} />
        <ToggleRow label="Use Symbols" detail="Show ⌃ ⌥ ⇥ instead of Ctrl, Alt, Tab." checked={s().keyBarSymbols} onChange={(v) => setSetting("keyBarSymbols", v)} />
        <Separator inset={16} />
        <ToggleRow label="Haptic Feedback" detail="Feel a light tap on each key bar press." checked={s().keyBarHaptics} onChange={(v) => setSetting("keyBarHaptics", v)} />
        <Separator inset={16} />
        <ToggleRow label="Joystick" detail="Hold and slide one control to send the arrows." checked={s().keyBarJoystick} onChange={(v) => setSetting("keyBarJoystick", v)} />
      </Group>
      <View class="gap-1.5">
        <Text class="text-[13px] font-medium px-4" style={{ color: p().secondary }}>
          Key Bar Layout
        </Text>
        <Group>
          <Each of={rows()} key={(k: any) => k.id}>
            {(k: any) => {
              const on = () => ids().includes(k().id);
              const pos = () => ids().indexOf(k().id);
              return (
                <View class="flex-row items-center gap-1 pl-4 pr-2 min-h-[46px]" testID={`keybar-key-${k().id}`}>
                  <Text class="flex-1 text-[16px]" style={{ color: p().text }}>
                    {k().label}
                    <If when={!!k().symbol && k().symbol !== k().label}>
                      <Text style={{ color: p().secondary }}>{`  ${k().symbol}`}</Text>
                    </If>
                  </Text>
                  <If when={on()}>
                    <View
                      class="w-[34px] h-[34px] items-center justify-center"
                      onPress={() => move(k().id, -1)}
                      activeStyle={{ opacity: 0.4 }}
                      role="button"
                      accessibilityLabel="Move up"
                    >
                      <Icon name="arrowUp" size={15} color={pos() <= 0 ? p().tertiary : p().accent} />
                    </View>
                    <View
                      class="w-[34px] h-[34px] items-center justify-center"
                      onPress={() => move(k().id, 1)}
                      activeStyle={{ opacity: 0.4 }}
                      role="button"
                      accessibilityLabel="Move down"
                    >
                      <Icon name="arrowDown" size={15} color={pos() >= ids().length - 1 ? p().tertiary : p().accent} />
                    </View>
                  </If>
                  <Switch label={k().label} checked={on()} onChange={(v) => toggleKey(k().id, v)} />
                </View>
              );
            }}
          </Each>
        </Group>
      </View>
      <View class="px-4">
        <View
          class="h-[46px] rounded-[13px] items-center justify-center"
          style={{ backgroundColor: p().card }}
          onPress={() => write([])}
          role="button"
          accessibilityLabel="Reset Key Bar"
          testID="keybar-reset"
        >
          <Text class="text-[16px] font-medium" style={{ color: p().accent }}>
            Reset Key Bar
          </Text>
        </View>
      </View>
    </View>
  );
}

function DeveloperPage() {
  const on = () => settings().developerMode;
  return (
    <View class="gap-4" testID="page-developer">
      <Group>
        <ToggleRow label="Developer Mode" detail="Enables Diagnostics: the client's terminal traffic trace." checked={on()} onChange={(v) => setSetting("developerMode", v)} />
      </Group>
      <If when={on()}>
        <Group>
          <SheetRow icon="activity" label="Diagnostics" detail="Messages, requests, round trips and throughput." onPress={() => mobileView.set("diagnostics")} testID="open-diagnostics" />
        </Group>
      </If>
    </View>
  );
}

function AboutPage() {
  const st = () => connStatus();
  const info = () => st().server;
  const p = palette;
  return (
    <View class="gap-4" testID="page-about">
      <Group>
        <SheetRow icon="info" label="Rex for Android" value={appVersion() ? `${appVersion()}` : "—"} />
        <Separator inset={52} />
        <SheetRow icon="laptop" label="Device" value={Nex.hostName()} />
        <Separator inset={52} />
        <SheetRow icon="server" label="Server" value={info() ? `${info()?.version ?? ""}` : "Not connected"} />
      </Group>
      <If when={!!info()}>
        <Group>
          <SheetRow icon="info" label="Protocol" value={String(info()?.protocol ?? "")} />
          <Separator inset={52} />
          <SheetRow icon="globe" label="Host" value={info()?.host_name ?? ""} />
          <Separator inset={52} />
          <SheetRow icon="terminal" label="Platform" value={info()?.os ?? ""} />
        </Group>
      </If>
    </View>
  );
}

function Page() {
  const page = () => settingsPage();
  return (
    <>
      <If when={page() === "general"}>
        <GeneralPage />
      </If>
      <If when={page() === "themes"}>
        <MobileThemesPage />
      </If>
      <If when={page() === "terminal"}>
        <MobileTerminalPage />
      </If>
      <If when={page() === "keyboard"}>
        <KeyboardPage />
      </If>
      <If when={page() === "interface"}>
        <InterfacePage />
      </If>
      <If when={page() === "hosts"}>
        <HostsSettings />
      </If>
      <If when={page() === "tailscale"}>
        <View class="gap-4">
          <MobileTailscalePage />
        </View>
      </If>
      <If when={page() === "developer"}>
        <DeveloperPage />
      </If>
      <If when={page() === "about"}>
        <AboutPage />
      </If>
    </>
  );
}

/** The terminal settings as iOS-like rows, wrapping the desktop's controls. */
function MobileTerminalPage() {
  const p = palette;
  const s = settings;
  return (
    <View class="gap-4" testID="page-terminal-mobile">
      <Group>
        <ChoiceRow label="Font" value={s().fontFamily || "System"} />
        <Separator inset={16} />
        <View class="flex-row items-center gap-3 px-4 min-h-[48px] py-2">
          <Text class="flex-1 text-[16px]" style={{ color: p().text }}>
            Font Size
          </Text>
          <View
            class="w-[34px] h-[34px] rounded-full items-center justify-center"
            style={{ backgroundColor: p().pill }}
            onPress={() => setSetting("fontSize", Math.max(6, s().fontSize - 1))}
            role="button"
            accessibilityLabel="Decrease font size"
          >
            <Icon name="minus" size={15} color={p().text} />
          </View>
          <Text class="text-[15px] w-[46px] text-center" style={{ color: p().secondary }}>
            {`${s().fontSize} pt`}
          </Text>
          <View
            class="w-[34px] h-[34px] rounded-full items-center justify-center"
            style={{ backgroundColor: p().pill }}
            onPress={() => setSetting("fontSize", Math.min(30, s().fontSize + 1))}
            role="button"
            accessibilityLabel="Increase font size"
          >
            <Icon name="plus" size={15} color={p().text} />
          </View>
        </View>
        <Separator inset={16} />
        <ChoiceRow label="Line Height" value={`${s().lineHeight}%`} />
        <Separator inset={16} />
        <ChoiceRow label="Cursor" value={s().cursorStyle} />
      </Group>
      <Group>
        <ToggleRow label="Improve Text Contrast" checked={s().improveContrast} onChange={(v) => setSetting("improveContrast", v)} />
        <Separator inset={16} />
        <ToggleRow label="Smooth Scrolling" checked={s().smoothScrolling} onChange={(v) => setSetting("smoothScrolling", v)} />
        <Separator inset={16} />
        <ToggleRow label="Copy on Select" checked={s().copyOnSelect} onChange={(v) => setSetting("copyOnSelect", v)} />
      </Group>
      <View class="px-4">
        <TerminalPage />
      </View>
    </View>
  );
}

export function MobileSettings() {
  const p = palette;
  const page = () => settingsPage();
  const atRoot = () => ![...CATEGORIES.map((c) => c.id), ...PAGES.map((x) => x.id)].includes(page()) || page() === "index";
  const title = () => (atRoot() ? "Settings" : pageTitle(page()));
  const query = signal("");
  const shown = computed(() => {
    const q = query().trim().toLowerCase();
    if (!q) return GROUPS;
    return GROUPS.map((g) => g.filter((c) => c.title.toLowerCase().includes(q))).filter((g) => g.length > 0);
  });
  const back = () => {
    if (atRoot()) {
      mobileView.set(settingsFrom());
      return;
    }
    settingsPage.set("index");
  };
  return (
    <View class="flex-1" style={{ backgroundColor: p().page }} testID="mobile-settings">
      <View class="flex-row items-center h-[52px] px-3">
        <View class="w-[52px] items-start">
          <If when={!atRoot()}>
            <View
              class="w-[38px] h-[38px] rounded-full items-center justify-center"
              style={{ backgroundColor: p().card }}
              onPress={back}
              activeStyle={{ opacity: 0.5 }}
              accessibilityLabel="Back"
              role="button"
              testID="settings-back"
            >
              <Icon name="chevronLeft" size={19} color={p().text} />
            </View>
          </If>
        </View>
        <Text class="flex-1 text-center text-[17px] font-bold" style={{ color: p().text }}>
          {title()}
        </Text>
        <View class="w-[52px] items-end">
          <View
            class="w-[38px] h-[38px] rounded-full items-center justify-center"
            style={{ backgroundColor: p().card }}
            onPress={back}
            activeStyle={{ opacity: 0.5 }}
            accessibilityLabel="Close"
            role="button"
            testID="settings-close"
          >
            <Icon name="close" size={17} color={p().text} />
          </View>
        </View>
      </View>
      <Scroll class="flex-1" contentClass="px-4 pt-2 pb-24 gap-4" testID="settings-scroll">
        <If
          when={atRoot()}
          else={
            <View class="gap-4">
              <Page />
            </View>
          }
        >
          <View class="gap-4">
            <Each of={shown()} key={(g: any) => g.map((c: Category) => c.id).join("-")}>
              {(g: any) => (
                <View class="rounded-[16px] overflow-hidden" style={{ backgroundColor: p().card }}>
                  <Each of={g()} key={(c: Category) => c.id}>
                    {(c: any, i: any) => (
                      <View>
                        {i() > 0 ? <View class="h-px ml-[54px]" style={{ backgroundColor: p().separator }} /> : null}
                        <View
                          testID={`settings-cat-${c().id}`}
                          class="flex-row items-center gap-3 px-3 h-[52px]"
                          onPress={() => settingsPage.set(c().id)}
                          activeStyle={{ backgroundColor: p().cardPressed }}
                          role="button"
                          accessibilityLabel={c().title}
                        >
                          <View class="w-[30px] h-[30px] rounded-[8px] items-center justify-center shrink-0" style={{ backgroundColor: c().tile }}>
                            <Icon name={c().icon} size={17} color="#ffffff" />
                          </View>
                          <Text class="flex-1 text-[17px]" style={{ color: p().text }}>
                            {c().title}
                          </Text>
                          <If when={!!c().value?.()}>
                            <Text class="text-[15px]" style={{ color: p().secondary }}>
                              {c().value ? c().value!() : ""}
                            </Text>
                          </If>
                          <If when={!!c().badge?.()}>
                            <View class="min-w-[24px] h-[22px] px-1.5 rounded-[11px] items-center justify-center" style={{ backgroundColor: p().pill }}>
                              <Text class="text-[13px] font-medium" style={{ color: p().secondary }}>
                                {c().badge!()}
                              </Text>
                            </View>
                          </If>
                          <Icon name="chevronRight" size={14} color={p().tertiary} />
                        </View>
                      </View>
                    )}
                  </Each>
                </View>
              )}
            </Each>
          </View>
        </If>
      </Scroll>
      <If when={atRoot()}>
        <View class="absolute left-4 right-4 bottom-0" style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 8px)" }}>
          <View class="flex-row items-center gap-2 h-[42px] px-3 rounded-[12px]" style={{ backgroundColor: p().card }}>
            <Icon name="search" size={16} color={p().secondary} />
            <Input
              value={query()}
              onChange={(e) => query.set(e.value)}
              placeholder="Search Settings"
              autoCorrect={false}
              autoCapitalize="none"
              class="flex-1 text-[16px]"
              style={{ color: p().text }}
              accessibilityLabel="Search Settings"
              testID="settings-search"
            />
          </View>
        </View>
      </If>
    </View>
  );
}
