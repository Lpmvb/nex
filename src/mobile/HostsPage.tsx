// The hosts page: the Nex servers this phone can connect to (nexd on a
// computer). Add a host from its address and token, or paste a connect
// link (`nex://<token>@<host>:<port>`), then tap it to connect.

import { computed, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import * as A from "../nex/actions";
import { status } from "../nex/client";
import { AppMark, Button, Card, Icon, IconButton, Section, Segmented, color } from "../ui";
import { settingsPage } from "../state/ui";
import { activeHost, connectHost, hostKind, hostLabel, hosts, newHostId, normalizeAddress, normalizeRexAddress, parseConnectLink, removeHost, saveHost, type Host, type HostKind } from "./hosts";
import { hostForm, mobileView } from "./ui";

/** A large touch field for the phone (16 pt text, 42 pt tall). */
export function Field(props: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  mono?: boolean;
  onSubmit?: () => void;
  testID?: string;
}) {
  const focused = signal(false);
  return (
    <View class="gap-1.5">
      <Text class="text-[12px] text-fg-secondary">{props.label}</Text>
      <Input
        testID={props.testID}
        accessibilityLabel={props.label}
        value={props.value}
        placeholder={props.placeholder}
        autoCorrect={false}
        autoCapitalize="none"
        onSubmit={() => props.onSubmit?.()}
        onFocus={() => focused.set(true)}
        onBlur={() => focused.set(false)}
        onChange={(e) => props.onChange(e.value)}
        class={`h-[42px] text-[15px] px-3 rounded-[10px] border bg-field text-foreground placeholder:text-fg-placeholder ${props.mono ? "font-mono" : ""}`}
        style={{ borderColor: focused() ? color("ring") : color("field-border") }}
      />
    </View>
  );
}

function HostRow(props: { host: Host }) {
  const st = () => status();
  const isActive = () => activeHost()?.id === props.host.id;
  const state = () => (isActive() ? st().state : "idle");
  const statusText = () => {
    const s = state();
    if (s === "connected") return "Connected";
    if (s === "connecting") return "Connecting…";
    if (s === "disconnected") return "Disconnected";
    return props.host.lastConnectedAt ? `Last connected ${new Date(props.host.lastConnectedAt).toLocaleDateString()}` : "Not connected yet";
  };
  const dotColor = () => (state() === "connected" ? "status-done" : state() === "connecting" ? "status-working" : state() === "disconnected" ? "status-error" : "fg-placeholder");
  return (
    <View
      class="flex-row items-center gap-3 px-3 py-2.5"
      onPress={() => void connectHost(props.host.id).then(() => { if (status().state === "connected") mobileView.set("workspace"); })}
      activeStyle={{ backgroundColor: color("tab-hover") }}
      testID={`host-row-${props.host.id}`}
    >
      <View class="w-[34px] h-[34px] rounded-[9px] bg-tab items-center justify-center border border-tab-border">
        <Icon name="server" size={16} tone="toolbar-icon" />
      </View>
      <View class="flex-1 gap-0.5">
        <Text class="text-[15px] font-semibold text-foreground truncate">{hostLabel(props.host)}</Text>
        <View class="flex-row items-center gap-1.5">
          <View class="w-[7px] h-[7px] rounded-full" style={{ backgroundColor: color(dotColor() as any) }} />
          <Text class="text-[12px] text-fg-muted truncate">{statusText()}</Text>
        </View>
      </View>
      <IconButton icon="pencil" label={`Edit ${hostLabel(props.host)}`} onPress={() => hostForm.set({ id: props.host.id })} />
    </View>
  );
}

/** The hosts list. With a host connected it is a page over the workspace
 * (Done goes back); with none it is the app's first screen. */
export function HostsPage() {
  const st = () => status();
  const hasActive = () => !!activeHost();
  return (
    <View class="flex-1 bg-chrome" testID="hosts-page">
      <View class="flex-row items-center gap-2 px-4 h-[52px]">
        <AppMark size={26} />
        <Text class="text-[18px] font-bold text-foreground flex-1">Nex</Text>
        <If when={hasActive()}>
          <Button variant="tinted" size="md" label="Done" onPress={() => mobileView.set("workspace")} />
        </If>
        <IconButton
          icon="gear"
          variant="toolbar"
          label="Settings"
          onPress={() => {
            settingsPage.set("index");
            mobileView.set("settings");
          }}
          testID="hosts-settings"
        />
        <Button variant="primary" size="md" label="Add Host" onPress={() => hostForm.set({ id: null })} testID="add-host" />
      </View>
      <Scroll class="flex-1" contentClass="px-4 pb-8 gap-4">
        <If
          when={hosts().length === 0}
          else={
            <View class="pt-2">
              <Section title="Hosts">
                <Card>
                  <Each of={hosts()} key={(h: Host) => h.id}>
                    {(h: any, i: any) => (
                      <View>
                        {i() > 0 ? <View class="h-px bg-separator mx-3" /> : null}
                        <HostRow host={h()} />
                      </View>
                    )}
                  </Each>
                </Card>
              </Section>
            </View>
          }
        >
          <View class="items-center gap-3 pt-16 px-4">
            <AppMark size={64} />
            <Text class="text-[20px] font-bold text-foreground">Connect to a Nex server</Text>
            <Text class="text-[14px] text-fg-secondary text-center">
              Run nexd on your computer (nexd --listen 0.0.0.0:7000), then add its address and token here.
            </Text>
            <View class="pt-2">
              <Button variant="primary" size="lg" label="Add Host" onPress={() => hostForm.set({ id: null })} />
            </View>
          </View>
        </If>
        <If when={hasActive() && st().state === "disconnected"}>
          <View class="rounded-[10px] border border-destructive-bg bg-destructive-bg/40 px-3 py-2.5 gap-1">
            <Text class="text-[13px] font-semibold text-destructive">Can't reach {hostLabel(activeHost())}</Text>
            {st().message ? <Text class="text-[12px] text-fg-secondary">{st().message}</Text> : null}
          </View>
        </If>
      </Scroll>
    </View>
  );
}

/** Adding or editing a host: a full-screen form. */
export function HostForm() {
  const editing = hostForm()?.id ? hosts().find((h) => h.id === hostForm()!.id) : undefined;
  const initial = hostForm()?.link ? parseConnectLink(hostForm()!.link!) : null;
  const name = signal(editing?.name ?? initial?.name ?? hostForm()?.name ?? "");
  const kind = signal<HostKind>(editing ? hostKind(editing) : "nex");
  const address = signal(editing?.address ?? initial?.address ?? hostForm()?.address ?? "");
  const token = signal(editing?.token ?? initial?.token ?? "");
  const link = signal(hostForm()?.link ?? "");
  const error = signal<string | null>(null);

  const applyLink = (text: string) => {
    link.set(text);
    const parsed = parseConnectLink(text);
    if (parsed) {
      address.set(parsed.address);
      token.set(parsed.token);
      if (parsed.name) name.set(parsed.name);
      error.set(null);
    }
  };

  const onAddress = (v: string) => {
    const parsed = parseConnectLink(v);
    if (parsed) {
      address.set(parsed.address);
      token.set(parsed.token);
      if (parsed.name) name.set(parsed.name);
    } else {
      address.set(v);
    }
    error.set(null);
  };

  const save = () => {
    const isRex = kind() === "rex";
    const a = isRex ? normalizeRexAddress(address()) : normalizeAddress(address());
    const t = isRex ? "" : token().trim();
    if (!a) {
      error.set(
        isRex
          ? "Enter the Rex server's address, such as https://moon-rex.tail7ba961.ts.net."
          : "Enter the server's address, such as 192.168.1.20:7000.",
      );
      return;
    }
    if (isRex && !/^https?:\/\/[^/\s]+/i.test(a)) {
      error.set("Enter a full address such as https://moon-rex.tail7ba961.ts.net.");
      return;
    }
    if (!isRex && !t) {
      error.set("Enter the server's token (its server.json's \"token\").");
      return;
    }
    const id = hostForm()?.id ?? newHostId();
    const host: Host = {
      id,
      name: name().trim(),
      kind: kind(),
      address: a,
      token: t,
      lastConnectedAt: editing?.lastConnectedAt ?? null,
    };
    saveHost(host);
    hostForm.set(null);
    void connectHost(id).then(() => { if (status().state === "connected") mobileView.set("workspace"); });
  };

  const remove = () => {
    const id = hostForm()?.id;
    if (!id) return;
    removeHost(id);
    hostForm.set(null);
  };

  return (
    <View class="absolute inset-0 bg-chrome" style={{ zIndex: 10, paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" }} testID="host-form">
      <View class="flex-row items-center gap-2 px-4 h-[52px] border-b border-pane-border">
        <Button variant="link" size="md" label="Cancel" onPress={() => hostForm.set(null)} />
        <Text class="text-[16px] font-bold text-foreground flex-1 text-center">{editing ? "Edit Host" : "Add Host"}</Text>
        <Button variant="primary" size="md" label="Save" onPress={save} testID="host-save" />
      </View>
      <View class="flex-1" style={{ paddingBottom: "env(keyboard-inset-height)" }}>
      <Scroll class="flex-1" keyboardShouldPersistTaps="handled" contentClass="px-4 py-4 gap-4">
        <View class="gap-1.5">
          <Text class="text-[12px] text-fg-secondary">Server type</Text>
          <Segmented
            label="Server type"
            testID="host-kind"
            value={kind()}
            options={[
              { value: "nex" as HostKind, label: "Nex server" },
              { value: "rex" as HostKind, label: "Rex server" },
            ]}
            onChange={(v) => {
              kind.set(v);
              error.set(null);
            }}
          />
        </View>
        <If when={kind() === "nex"}>
          <Field label="Connect link (optional)" value={link()} onChange={applyLink} placeholder="nex://token@192.168.1.20:7000" mono />
        </If>
        <Field label="Name (optional)" value={name()} onChange={(v) => { name.set(v); }} placeholder="Mac mini" />
        <If
          when={kind() === "rex"}
          else={
            <Field label="Address" value={address()} onChange={onAddress} placeholder="192.168.1.20:7000" mono testID="host-address" />
          }
        >
          <Field
            label="Address"
            value={address()}
            onChange={(v) => { address.set(v); error.set(null); }}
            placeholder="https://moon-rex.tail7ba961.ts.net"
            mono
            testID="host-address"
          />
        </If>
        <If when={kind() === "nex"}>
          <Field label="Token" value={token()} onChange={(v) => { token.set(v); error.set(null); }} placeholder="From server.json on the server" mono testID="host-token" onSubmit={save} />
        </If>
        <If when={error() != null}>
          <Text class="text-[13px] text-destructive">{error()}</Text>
        </If>
        <If
          when={kind() === "rex"}
          else={
            <Text class="text-[12px] text-fg-muted">
              On the computer, run: nexd --listen 0.0.0.0:7000. Its token is in server.json where nexd keeps it (~/Library/Application Support/nex on macOS, ~/.local/share/nex on Linux). Both machines must reach each other on the network: on the same Wi-Fi, or over Tailscale with its switch on in Settings.
            </Text>
          }
        >
          <Text class="text-[12px] text-fg-muted">
            The Rex server's address as it shows on your tailnet, such as https://moon-rex.tail7ba961.ts.net (Rex for Mac: Settings ▸ Serve over Tailscale, or rex server status on the machine). Rex admits devices signed in to your tailnet, so there is no token: turn on Tailscale in Settings ▸ Tailscale on this phone first.
          </Text>
        </If>
        <If when={editing != null}>
          <View class="pt-4">
            <Button variant="destructive" size="lg" label="Forget This Host" onPress={remove} />
          </View>
        </If>
      </Scroll>
      </View>
    </View>
  );
}
