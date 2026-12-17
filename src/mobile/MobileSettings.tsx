// Settings on the phone: the categories as a list, each page the desktop's
// own page in a phone column (the controls in them already open sheets on
// mobile), plus the phone's Hosts and About pages.

import { computed, Scroll, Text, View } from "nsh";
import { Nex } from "nex-native";
import { status as connStatus } from "../nex/client";
import { setSetting, settings, type CloseConfirm } from "../state/settings";
import { diagnosticsOpen, settingsPage } from "../state/ui";
import { showToast } from "../state/toasts";
import { Button, Card, Icon, IconButton, PopupSelect, Row, Section, Segmented, Switch, color, type IconName } from "../ui";
import { PAGES } from "../settings/SettingsWindow";
import { AdvancedFontPage, TerminalPage } from "../settings/TerminalPage";
import { NotificationsPage, StatusPage } from "../settings/NotificationsPages";
import { activeHost, connectHost, disconnectHost, hostLabel, hosts, removeHost } from "./hosts";
import { KEY_CATALOG, barKeyLabel, barKeys } from "./key-catalog";
import { MobileThemesPage } from "./MobileThemesPage";
import { MobileTailscalePage } from "./MobileTailscale";
import { hostForm, mobileView } from "./ui";

interface Category {
  id: string;
  title: string;
  detail: string;
  icon: IconName;
}

const CATEGORIES: Category[] = [
  { id: "interface", title: "Interface", detail: "Color scheme, tint with theme, animation", icon: "window" },
  { id: "themes", title: "Themes", detail: "Terminal colors for light and dark", icon: "palette" },
  { id: "terminal", title: "Terminal", detail: "Font, size, cursor, colors, selection", icon: "terminal" },
  { id: "keyboard", title: "Keyboard", detail: "Key bar keys, symbols, joystick, haptics", icon: "keyboard" },
  { id: "notifications", title: "Notifications", detail: "Activity, sounds and system notifications", icon: "bell" },
  { id: "hosts", title: "Hosts", detail: "Nex servers this device connects to", icon: "server" },
  { id: "tailscale", title: "Tailscale", detail: "Join your tailnet from this app", icon: "globe" },
  { id: "developer", title: "Developer", detail: "Developer mode and Diagnostics", icon: "hammer" },
  { id: "about", title: "About", detail: "Version and the connected server", icon: "info" },
];

const TOP_IDS = CATEGORIES.map((c) => c.id);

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

function CategoryRow(props: { category: Category }) {
  return (
    <View
      testID={`settings-cat-${props.category.id}`}
      class="flex-row items-center gap-3 px-3 py-3"
      onPress={() => settingsPage.set(props.category.id)}
      activeStyle={{ backgroundColor: color("tab-hover") }}
      role="button"
      accessibilityLabel={props.category.title}
    >
      <View class="w-[32px] h-[32px] rounded-[8px] bg-tab border border-tab-border items-center justify-center">
        <Icon name={props.category.icon} size={15} tone="toolbar-icon" />
      </View>
      <View class="flex-1 gap-0.5">
        <Text class="text-[15px] font-semibold text-foreground">{props.category.title}</Text>
        <Text class="text-[12px] text-fg-muted">{props.category.detail}</Text>
      </View>
      <Icon name="chevronRight" size={14} tone="pane-icon" />
    </View>
  );
}

function HostsSettings() {
  const st = () => connStatus();
  return (
    <View class="gap-4">
      <Section title="Servers">
        <Card>
          <If
            when={hosts().length > 0}
            else={
              <View class="px-3 py-4 items-center">
                <Text class="text-[13px] text-fg-muted">No hosts yet. Add the computer running nexd.</Text>
              </View>
            }
          >
            <Each of={hosts()} key={(h: any) => h.id}>
              {(h: any) => (
                <View>
                  <View
                    class="flex-row items-center gap-3 px-3 py-2.5"
                    onPress={() => void connectHost(h().id)}
                    activeStyle={{ backgroundColor: color("tab-hover") }}
                    role="button"
                    accessibilityLabel={hostLabel(h())}
                  >
                    <View class="flex-1 gap-0.5">
                      <Text class="text-[14px] font-semibold text-foreground truncate">{hostLabel(h())}</Text>
                      <Text class="text-[12px] text-fg-muted truncate">{h().address}</Text>
                    </View>
                    <If when={activeHost()?.id === h().id && st().state === "connected"}>
                      <Text class="text-[12px] text-success">Connected</Text>
                    </If>
                    <IconButton icon="pencil" label={`Edit ${hostLabel(h())}`} onPress={() => hostForm.set({ id: h().id })} />
                    <IconButton icon="trash" label={`Forget ${hostLabel(h())}`} onPress={() => removeHost(h().id)} />
                  </View>
                </View>
              )}
            </Each>
          </If>
        </Card>
      </Section>
      <View class="flex-row gap-2 px-1">
        <Button variant="primary" size="lg" label="Add Host" onPress={() => hostForm.set({ id: null })} />
        <If when={!!activeHost() && st().state !== "idle"}>
          <Button variant="secondary" size="lg" label="Disconnect" onPress={() => disconnectHost()} />
        </If>
      </View>
      <Text class="text-[12px] text-fg-muted px-1">
        The server runs on your computer: nexd --listen 0.0.0.0:7000. Find its token in server.json (~/Library/Application Support/nex on macOS, ~/.local/share/nex on Linux).
      </Text>
    </View>
  );
}

function AboutPage() {
  const st = () => connStatus();
  const info = () => st().server;
  let version = "";
  try {
    version = Nex.version();
  } catch {
    version = "";
  }
  return (
    <View class="gap-4">
      <Section title="Nex">
        <Card>
          <View class="px-3 py-2.5 gap-0.5">
            <Text class="text-[14px] font-semibold text-foreground">Nex for Android</Text>
            <Text class="text-[12px] text-fg-muted">{version ? `Version ${version}` : "Version unknown"}</Text>
          </View>
        </Card>
      </Section>
      <Section title="Server" subtitle={info() ? `${hostLabel(activeHost())} · ${st().address ?? ""}` : "Not connected"}>
        <If
          when={!!info()}
          else={
            <Card>
              <View class="px-3 py-2.5">
                <Text class="text-[13px] text-fg-muted">Connect to a host to see its server here.</Text>
              </View>
            </Card>
          }
        >
          <Card>
            <View class="px-3 py-2.5 gap-1">
              <Text class="text-[13px] text-foreground">{`Version ${info()?.version} · protocol ${info()?.protocol}`}</Text>
              <Text class="text-[12px] text-fg-muted">{`${info()?.host_name} · ${info()?.os}`}</Text>
              <Text class="text-[12px] text-fg-muted">{`Default shell: ${info()?.default_shell || "unknown"}`}</Text>
              <Text class="text-[12px] text-fg-muted">{`${info()?.clients ?? 0} client(s) connected`}</Text>
            </View>
          </Card>
        </If>
      </Section>
    </View>
  );
}

/** The desktop's Interface page, without the settings the phone does not
 * have: the toolbar layout, panes' headers and fade, Interface style. */
function MobileInterfacePage() {
  const s = settings;
  return (
    <View class="gap-4">
      <Section title="Appearance">
        <Card>
          <Row
            first
            label="Color scheme"
            control={
              <Segmented
                label="Color scheme"
                testID="scheme"
                value={s().colorScheme}
                options={[
                  { value: "auto" as const, label: "Auto" },
                  { value: "light" as const, label: "Light" },
                  { value: "dark" as const, label: "Dark" },
                ]}
                onChange={(v) => setSetting("colorScheme", v)}
              />
            }
          />
          <Row
            label="Tint with theme"
            description="Match terminal colors or use standard app colors."
            control={<Switch label="Tint with theme" checked={s().tintWithTheme} onChange={(v) => setSetting("tintWithTheme", v)} />}
          />
        </Card>
      </Section>
      <Section title="Closing" footnote="Programs keep running on the server; closing a pane, tab or session ends its programs.">
        <Card>
          <Row
            first
            label="Ask before closing"
            control={
              <PopupSelect
                label="Ask before closing"
                value={s().closeConfirm}
                options={[
                  { value: "always" as CloseConfirm, label: "Always" },
                  { value: "ifRunning" as CloseConfirm, label: "If a program is running" },
                  { value: "never" as CloseConfirm, label: "Never" },
                ]}
                onChange={(v) => setSetting("closeConfirm", v)}
              />
            }
          />
        </Card>
      </Section>
    </View>
  );
}

/** Settings ▸ Keyboard: the key bar's look, its haptics, and the keys it
 * shows in the order they show (the phone's answer to Rex's Key Bar Layout). */
function MobileKeyboardPage() {
  const s = settings;
  const ids = computed(() => barKeys(s().keyBarKeys).map((k) => k.id));
  const write = (list: string[]) => setSetting("keyBarKeys", list);
  const enabled = computed(() => ids().map((id) => KEY_CATALOG.find((k) => k.id === id)!).filter(Boolean));
  const rest = computed(() => KEY_CATALOG.filter((k) => !ids().includes(k.id)));
  const rows = computed(() => [...enabled(), ...rest()]);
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
      <Section title="Key Bar">
        <Card>
          <Row
            first
            label="Use symbols"
            description="Show ⌃ ⌥ ⇥ instead of Ctrl, Alt, Tab."
            control={<Switch label="Use symbols" checked={s().keyBarSymbols} onChange={(v) => setSetting("keyBarSymbols", v)} />}
          />
          <Row
            label="Arrow joystick"
            description="Drag one control to send the arrows, instead of four keys."
            control={<Switch label="Arrow joystick" checked={s().keyBarJoystick} onChange={(v) => setSetting("keyBarJoystick", v)} />}
          />
          <Row
            label="Haptic feedback"
            description="Feel a light tap on each key bar press."
            control={<Switch label="Haptic feedback" checked={s().keyBarHaptics} onChange={(v) => setSetting("keyBarHaptics", v)} />}
          />
        </Card>
      </Section>
      <Section title="Keys" subtitle="The keys the bar shows, in its order. Turn one off to hide it, or move it with the arrows.">
        <Card>
          <Each of={rows()} key={(k: any) => k.id}>
            {(k: any, i: any) => {
              const on = () => ids().includes(k().id);
              const pos = () => ids().indexOf(k().id);
              return (
                <View class="flex-row items-center gap-1.5 px-3 py-2" testID={`keybar-key-${k().id}`}>
                  <Text class="flex-1 text-[14px] text-foreground">
                    {k().label}
                    <If when={!!k().symbol && k().symbol !== k().label}>
                      <Text class="text-fg-muted">{`  ${k().symbol}`}</Text>
                    </If>
                  </Text>
                  <IconButton icon="arrowUp" label="Move up" disabled={!on() || pos() <= 0} onPress={() => move(k().id, -1)} />
                  <IconButton icon="arrowDown" label="Move down" disabled={!on() || pos() >= ids().length - 1} onPress={() => move(k().id, 1)} />
                  <Switch label={k().label} checked={on()} onChange={(v) => toggleKey(k().id, v)} />
                </View>
              );
            }}
          </Each>
        </Card>
      </Section>
      <View class="px-1">
        <Button variant="secondary" size="lg" label="Reset Key Bar" onPress={() => write([])} testID="keybar-reset" />
      </View>
      <Text class="text-[12px] text-fg-muted px-1">
        Ctrl and Alt latch for the next key, whether it comes from the keyboard or the bar. With the arrow joystick on, the four arrow keys fold into one control.
      </Text>
    </View>
  );
}

/** Settings ▸ Developer: the switch, then Diagnostics while it is on. */
function MobileDeveloperPage() {
  const on = () => settings().developerMode;
  return (
    <View class="gap-4" testID="page-developer">
      <Section title="Developer Mode" footnote="Enables Diagnostics: the client's terminal traffic trace.">
        <Card>
          <Row
            first
            label="Developer mode"
            control={<Switch label="Developer mode" checked={on()} onChange={(v) => setSetting("developerMode", v)} />}
          />
        </Card>
      </Section>
      <If when={on()}>
        <Section title="Diagnostics">
          <Card>
            <Row
              first
              label="Network trace"
              description="Messages, requests, round trips and throughput."
              control={<Button label="Open" onPress={() => mobileView.set("diagnostics")} testID="open-diagnostics" />}
            />
          </Card>
        </Section>
      </If>
    </View>
  );
}

function Page() {
  const page = () => settingsPage();
  return (
    <>
      {page() === "interface" ? <MobileInterfacePage /> : null}
      {page() === "themes" ? <MobileThemesPage /> : null}
      {page() === "terminal" ? <TerminalPage /> : null}
      {page() === "terminal:font" ? <AdvancedFontPage /> : null}
      {page() === "keyboard" ? <MobileKeyboardPage /> : null}
      {page() === "notifications" ? <NotificationsPage /> : null}
      {page().startsWith("status:") ? <StatusPage kind={page().slice(7) as any} /> : null}
      {page() === "hosts" ? <HostsSettings /> : null}
      {page() === "tailscale" ? <MobileTailscalePage /> : null}
      {page() === "developer" ? <MobileDeveloperPage /> : null}
      {page() === "about" ? <AboutPage /> : null}
    </>
  );
}

/** Settings: the category list at `settingsPage` "index" (or any page that is
 * no category), else the page with a back button. */
export function MobileSettings() {
  const page = () => settingsPage();
  const atRoot = () => !TOP_IDS.includes(page()) && !parentOf(page());
  const title = () => (atRoot() ? "Settings" : pageTitle(page()));
  const scrollToTop = () => {};
  const back = () => {
    if (atRoot()) {
      mobileView.set(activeHost() ? "workspace" : "hosts");
      return;
    }
    const parent = parentOf(page());
    settingsPage.set(parent ?? "index");
  };
  return (
    <View class="flex-1 bg-chrome" testID="mobile-settings">
      <View class="flex-row items-center gap-1 px-2 h-[48px] border-b border-pane-border">
        <IconButton icon="chevronLeft" variant="toolbar" label="Back" onPress={back} testID="settings-back" />
        <Text class="flex-1 text-[16px] font-bold text-foreground">{title()}</Text>
      </View>
      <Scroll class="flex-1" contentClass="px-4 py-4 pb-10" testID="settings-scroll">
        <If
          when={atRoot()}
          else={<Page />}
        >
          <View class="gap-3">
            <Card>
              <Each of={CATEGORIES} key={(c: Category) => c.id}>
                {(c: any, i: any) => (
                  <View>
                    {i() > 0 ? <View class="h-px bg-separator mx-3" /> : null}
                    <CategoryRow category={c()} />
                  </View>
                )}
              </Each>
            </Card>
            <Text class="text-[12px] text-fg-muted px-1">
              These settings are kept on this device. Terminal, theme and font settings apply to the terminals this device shows.
            </Text>
          </View>
        </If>
      </Scroll>
    </View>
  );
}
