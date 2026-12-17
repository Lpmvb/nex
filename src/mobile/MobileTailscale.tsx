// Settings ▸ Tailscale on the phone: the app's own Tailscale node (see
// tailscale.rs on the native side), the device's tailnet address, the
// sign-in link when it needs one, and the tailnet's other devices as hosts.

import { Clipboard, openUrl, Text, View } from "nsh";
import { setSetting, settings } from "../state/settings";
import { showToast } from "../state/toasts";
import { Button, Card, Row, Section, Switch } from "../ui";
import { Field } from "./HostsPage";
import { startTailscale, stopTailscale, tailscale, type TailscaleStatus } from "./tailscale";
import { hostForm, mobileView } from "./ui";

function stateLabel(s: TailscaleStatus): string {
  switch (s.state) {
    case "starting":
      return "Starting…";
    case "needsLogin":
      return "Waiting for sign-in";
    case "running":
      return s.ip ? `Connected · ${s.ip}` : "Connected";
    case "error":
      return "Failed";
    default:
      return "Off";
  }
}

export function MobileTailscalePage() {
  const s = settings;
  const ts = tailscale;
  const onToggle = (on: boolean) => {
    setSetting("tailscaleEnabled", on);
    if (on) {
      if (ts().state === "stopped" || ts().state === "error") void startTailscale();
    } else {
      stopTailscale();
    }
  };
  const start = () => {
    if (!s().tailscaleEnabled) setSetting("tailscaleEnabled", true);
    void startTailscale();
  };
  const stop = () => {
    setSetting("tailscaleEnabled", false);
    stopTailscale();
  };
  const usePeer = (p: { name: string; ip: string }) => {
    mobileView.set("hosts");
    hostForm.set({ id: null, name: p.name, address: `${p.ip}:7391` });
  };
  return (
    <View class="gap-4" testID="tailscale-page">
      <Section
        title="Tailscale"
        footnote="Nex joins your tailnet from inside the app: only Nex's own connections use it, and no system VPN is needed."
      >
        <Card>
          <Row
            first
            label="Use Tailscale"
            description="Keep this app's own Tailscale node running."
            control={<Switch label="Use Tailscale" checked={s().tailscaleEnabled} onChange={onToggle} testID="tailscale-enabled" />}
          />
        </Card>
      </Section>
      <Section title="This Device">
        <View class="gap-3">
          <Field
            label="Device name"
            value={s().tailscaleHostname}
            onChange={(v) => setSetting("tailscaleHostname", v)}
            placeholder="nex-android"
            testID="tailscale-hostname"
          />
          <Field
            label="Auth key (optional)"
            value={s().tailscaleAuthKey}
            onChange={(v) => setSetting("tailscaleAuthKey", v)}
            placeholder="tskey-auth-…"
            mono
            testID="tailscale-authkey"
          />
          <Text class="text-[12px] text-fg-muted px-1">
            The name this device takes on your tailnet. An auth key (Tailscale admin console ▸ Settings ▸ Keys) signs it in
            without a browser; leave it empty and the app shows a sign-in link instead.
          </Text>
          <View class="flex-row gap-2">
            <Button
              variant="primary"
              size="lg"
              label={ts().state === "running" ? "Reconnect" : "Start"}
              onPress={start}
              testID="tailscale-start"
            />
            <If when={ts().state !== "stopped"}>
              <Button variant="secondary" size="lg" label="Stop" onPress={stop} testID="tailscale-stop" />
            </If>
          </View>
        </View>
      </Section>
      <Section title="Status">
        <Card>
          <Row first label="State" control={<Text class="text-[13px] text-fg-secondary">{stateLabel(ts())}</Text>} />
          <If when={!!ts().ip}>
            <Row
              label="This device's address"
              control={<Text class="text-[13px] font-mono text-foreground">{ts().ip}</Text>}
            />
          </If>
        </Card>
        <If when={ts().state === "needsLogin" && !!ts().loginUrl}>
          <View class="gap-2 pt-3">
            <Text class="text-[12px] text-fg-muted px-1">
              Open the link and sign in to your tailnet; this device is ready once you authorize it.
            </Text>
            <Text class="text-[11px] font-mono text-fg-secondary px-1">{ts().loginUrl}</Text>
            <View class="flex-row gap-2">
              <Button
                variant="primary"
                size="lg"
                label="Open Sign-in Link"
                onPress={() => void openUrl(ts().loginUrl!)}
                testID="tailscale-login"
              />
              <Button
                variant="secondary"
                size="lg"
                label="Copy Link"
                onPress={() => {
                  Clipboard.writeText(ts().loginUrl!);
                  showToast({ kind: "info", title: "Sign-in link copied" });
                }}
              />
            </View>
          </View>
        </If>
        <If when={ts().state === "error" && !!ts().error}>
          <View class="rounded-[10px] border border-destructive-bg bg-destructive-bg/40 px-3 py-2.5 mt-3">
            <Text class="text-[13px] text-destructive">{ts().error}</Text>
          </View>
        </If>
      </Section>
      <If when={(ts().peers ?? []).length > 0}>
        <Section title="Devices on Your Tailnet" footnote="Use a device's address as a host, then enter nexd's token.">
          <Card>
            <Each of={ts().peers ?? []} key={(p: any) => p().ip}>
              {(p: any, i: any) => (
                <View>
                  {i() > 0 ? <View class="h-px bg-separator mx-3" /> : null}
                  <View class="flex-row items-center gap-3 px-3 py-2.5">
                    <View class="flex-1 gap-0.5">
                      <Text class="text-[14px] font-semibold text-foreground truncate">{p().name}</Text>
                      <Text class="text-[12px] font-mono text-fg-muted">{p().ip}</Text>
                    </View>
                    <Button variant="tinted" size="md" label="Use" onPress={() => usePeer(p())} testID={`tailscale-peer-${p().ip}`} />
                  </View>
                </View>
              )}
            </Each>
          </Card>
        </Section>
      </If>
    </View>
  );
}
