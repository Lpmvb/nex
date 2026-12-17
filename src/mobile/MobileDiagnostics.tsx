// Diagnostics on the phone (Developer mode): the terminal traffic trace the
// desktop's Diagnostics window shows — totals, round trips, kinds, requests
// and the latest messages — in a scrolling page.

import { cleanup, effect, Scroll, Text, View } from "nsh";
import { clearNet, clockMs, ms, net, refreshNet, setRecording, shortBytes } from "../diagnostics/state";
import { Card, Icon, IconButton, Section, Switch, color } from "../ui";
import { mobileView } from "./ui";

function Stat(props: { label: string; value: string; detail?: string }) {
  return (
    <View class="flex-row items-center gap-3 px-3 py-2">
      <Text class="text-[13px] text-foreground flex-1">{props.label}</Text>
      {props.detail ? <Text class="text-[12px] text-fg-muted">{props.detail}</Text> : null}
      <Text class="text-[13px] font-medium text-foreground font-mono">{props.value}</Text>
    </View>
  );
}

function Head(props: { title: string }) {
  return (
    <View class="flex-row items-center gap-1 px-2 h-[48px] border-b border-pane-border">
      <IconButton icon="chevronLeft" variant="toolbar" label="Back" onPress={() => mobileView.set("workspace")} testID="diagnostics-back" />
      <Text class="flex-1 text-[16px] font-bold text-foreground">{props.title}</Text>
      <IconButton icon="clear" variant="toolbar" label="Clear Trace" onPress={() => clearNet()} testID="diagnostics-clear" />
    </View>
  );
}

export function MobileDiagnostics() {
  effect(() => {
    refreshNet();
    const timer = setInterval(refreshNet, 500);
    cleanup(() => clearInterval(timer));
  });
  const snap = () => net();
  const totals = () => snap()?.totals;
  const kinds = () => snap()?.kinds ?? [];
  const methods = () => snap()?.methods ?? [];
  const recent = () => (snap()?.messages ?? []).slice(-60).reverse();
  return (
    <View class="flex-1 bg-chrome" testID="mobile-diagnostics">
      <Head title="Diagnostics" />
      <Scroll class="flex-1" contentClass="px-4 py-4 pb-10 gap-4">
        <Section title="Network">
          <Card>
            <If
              when={!!snap()}
              else={
                <View class="px-3 py-3">
                  <Text class="text-[13px] text-fg-muted">No trace yet.</Text>
                </View>
              }
            >
              <Stat label="In" value={shortBytes(totals()?.inBytes ?? 0)} detail={`${totals()?.inCount ?? 0} messages`} />
              <View class="h-px bg-separator mx-3" />
              <Stat label="Out" value={shortBytes(totals()?.outBytes ?? 0)} detail={`${totals()?.outCount ?? 0} messages`} />
              <View class="h-px bg-separator mx-3" />
              <Stat label="Round trip (median / p95)" value={`${ms(snap()?.rtt.median)} / ${ms(snap()?.rtt.p95)}`} />
              <View class="h-px bg-separator mx-3" />
              <Stat label="Requests waiting" value={`${snap()?.waiting ?? 0}`} />
              <View class="h-px bg-separator mx-3" />
              <View class="flex-row items-center gap-3 px-3 py-2">
                <Text class="text-[13px] text-foreground flex-1">Record trace</Text>
                <Switch label="Record trace" checked={!!snap()?.recording} onChange={(v) => setRecording(v)} />
              </View>
            </If>
          </Card>
        </Section>
        <If when={kinds().length > 0}>
          <Section title="By Kind">
            <Card>
              <Each of={kinds()} key={(k: any) => `${k.dir}-${k.kind}`}>
                {(k: any) => (
                  <View class="flex-row items-center gap-2 px-3 py-2">
                    <Icon name={k().dir === "in" ? "arrowDown" : "arrowUp"} size={13} tone="toolbar-icon" />
                    <Text class="flex-1 text-[13px] text-foreground">{k().kind}</Text>
                    <Text class="text-[12px] text-fg-muted">{`${k().count}`}</Text>
                    <Text class="text-[12px] text-fg-muted font-mono w-[70px] text-right">{shortBytes(k().bytes)}</Text>
                  </View>
                )}
              </Each>
            </Card>
          </Section>
        </If>
        <If when={methods().length > 0}>
          <Section title="Requests">
            <Card>
              <Each of={methods()} key={(m: any) => m.method}>
                {(m: any) => (
                  <View class="flex-row items-center gap-2 px-3 py-2">
                    <View class="flex-1 gap-0.5">
                      <Text class="text-[13px] text-foreground font-mono truncate">{m().method}</Text>
                      <Text class="text-[11px] text-fg-muted">
                        {`${m().count} sent${m().errors ? ` · ${m().errors} errors` : ""}${m().waiting ? ` · ${m().waiting} waiting` : ""}`}
                      </Text>
                    </View>
                    <View class="items-end gap-0.5">
                      <Text class="text-[12px] text-foreground font-mono">{`${ms(m().median)} / ${ms(m().p95)}`}</Text>
                      <Text class="text-[11px] text-fg-muted">{`${shortBytes(m().bytesOut)} out · ${shortBytes(m().bytesIn)} in`}</Text>
                    </View>
                  </View>
                )}
              </Each>
            </Card>
          </Section>
        </If>
        <If when={recent().length > 0}>
          <Section title="Recent Messages">
            <Card>
              <Each of={recent()} key={(m: any) => m.seq}>
                {(m: any) => (
                  <View class="flex-row items-center gap-2 px-3 py-1.5">
                    <Icon name={m().dir === "in" ? "arrowDown" : "arrowUp"} size={12} tone="toolbar-icon" />
                    <View class="flex-1">
                      <Text class="text-[12px] text-foreground truncate">{`${m().kind}${m().detail ? ` · ${m().detail}` : ""}`}</Text>
                    </View>
                    <Text class="text-[11px] text-fg-muted font-mono">{clockMs(m().t)}</Text>
                    <Text class="text-[11px] text-fg-muted font-mono w-[54px] text-right">{shortBytes(m().bytes)}</Text>
                  </View>
                )}
              </Each>
            </Card>
          </Section>
        </If>
      </Scroll>
    </View>
  );
}
