// Settings on the phone: the categories as a list, each page the desktop's
// own page in a phone column (the controls in them already open sheets on
// mobile), plus the phone's Hosts and About pages.

import { Scroll, Text, View } from "nsh";
import { Nex } from "nex-native";
import { status as connStatus } from "../nex/client";
import { setSetting, settings, type CloseConfirm } from "../state/settings";
import { settingsPage } from "../state/ui";
import { Button, Card, Icon, IconButton, PopupSelect, Row, Section, Segmented, Switch, color, type IconName } from "../ui";
import { PAGES } from "../settings/SettingsWindow";
import { ThemesPage } from "../settings/ThemesPage";
import { AdvancedFontPage, TerminalPage } from "../settings/TerminalPage";
import { NotificationsPage, StatusPage } from "../settings/NotificationsPages";
import { activeHost, connectHost, disconnectHost, hostLabel, hosts, removeHost } from "./hosts";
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
  { id: "notifications", title: "Notifications", detail: "Activity, sounds and system notifications", icon: "bell" },
  { id: "hosts", title: "Hosts", detail: "Nex servers this device connects to", icon: "server" },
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

function Page() {
  const page = () => settingsPage();
  return (
    <>
      {page() === "interface" ? <MobileInterfacePage /> : null}
      {page() === "themes" ? <ThemesPage /> : null}
      {page() === "terminal" ? <TerminalPage /> : null}
      {page() === "terminal:font" ? <AdvancedFontPage /> : null}
      {page() === "notifications" ? <NotificationsPage /> : null}
      {page().startsWith("status:") ? <StatusPage kind={page().slice(7) as any} /> : null}
      {page() === "hosts" ? <HostsSettings /> : null}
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
