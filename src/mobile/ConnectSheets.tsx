// The Connect to Remote Host sheet and the host menus, in Rex for iOS's
// style.

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import * as A from "../nex/actions";
import { currentSessionId, status as connStatus } from "../nex/client";
import { settingsPage } from "../state/ui";
import { Icon } from "../ui";
import { activeHost, connectHost, disconnectHost, hostById, hostLabel, reconnectHost, removeHost } from "./hosts";
import { Group, Separator, SheetBody, SheetShell, SheetRow } from "./sheet-parts";
import { palette } from "./theme";
import { closeSheet, hostForm, mobileView, sheet } from "./ui";

export function ConnectSheet() {
  const p = palette;
  return (
    <View class="absolute inset-0" style={{ zIndex: 20 }} testID="connect-sheet">
      <View class="absolute inset-0" style={{ backgroundColor: p().scrim }} onPress={closeSheet} />
      <View
        class="absolute left-0 right-0 bottom-0 rounded-t-[24px] px-5 pt-7 pb-4 gap-4"
        style={{ backgroundColor: p().page, paddingBottom: "calc(env(safe-area-inset-bottom) + 16px)" }}
      >
        <View class="items-center gap-2 px-2">
          <Text class="text-[22px] font-bold text-center" style={{ color: p().text }}>
            Connect to Remote Host
          </Text>
          <Text class="text-[15px] text-center leading-[21px]" style={{ color: p().secondary }}>
            Enter your Rex server's address or scan its pairing code.
          </Text>
        </View>
        <View class="gap-2.5 pt-1">
          <View
            class="h-[52px] rounded-[14px] items-center justify-center"
            style={{ backgroundColor: p().card }}
            onPress={() => {
              closeSheet();
              hostForm.set({ id: null });
            }}
            activeStyle={{ opacity: 0.6 }}
            role="button"
            accessibilityLabel="Set Up Manually"
            testID="connect-manual"
          >
            <Text class="text-[17px] font-semibold" style={{ color: p().text }}>
              Set Up Manually
            </Text>
          </View>
          <View
            class="h-[52px] rounded-[14px] flex-row items-center justify-center gap-2"
            style={{ backgroundColor: p().accent }}
            onPress={() => sheet.set({ kind: "pair" })}
            activeStyle={{ opacity: 0.7 }}
            role="button"
            accessibilityLabel="Pair via QR Code"
            testID="connect-pair"
          >
            <Icon name="qr" size={19} color="#ffffff" />
            <Text class="text-[17px] font-semibold" style={{ color: "#ffffff" }}>
              Pair via QR Code
            </Text>
          </View>
        </View>
      </View>
    </View>
  );
}

export function PairSheet() {
  const p = palette;
  const link = signal("");
  const note = signal("");
  const open = () => {
    const s = link().trim();
    if (!s) {
      note.set("Paste the rex://pair link from Rex on your computer.");
      return;
    }
    note.set("Pairing links need a Rex server that supports pairing. For now, add the server with Set Up Manually using the address from rex server status.");
  };
  return (
    <SheetShell title="Pair via QR Code" height="auto" testID="pair-sheet">
      <View class="px-4 pb-6 gap-4">
        <Text class="text-[14px] text-center" style={{ color: p().secondary }}>
          Scan the pairing QR code from Rex on your computer, or paste its rex://pair link below.
        </Text>
        <Input
          value={link()}
          onChange={(e) => {
            link.set(e.value);
            note.set("");
          }}
          placeholder="rex://pair?…"
          autoCorrect={false}
          autoCapitalize="none"
          class="h-[44px] text-[15px] px-3.5 rounded-[12px] font-mono"
          style={{ backgroundColor: p().card, color: p().text }}
          accessibilityLabel="Pairing link"
          testID="pair-link"
        />
        <If when={!!note()}>
          <Text class="text-[13px]" style={{ color: "#ff9500" }}>
            {note()}
          </Text>
        </If>
        <View
          class="h-[48px] rounded-[13px] items-center justify-center"
          style={{ backgroundColor: p().accent }}
          onPress={open}
          role="button"
          accessibilityLabel="Continue"
        >
          <Text class="text-[16px] font-semibold" style={{ color: "#ffffff" }}>
            Continue
          </Text>
        </View>
        <View
          class="h-[48px] rounded-[13px] items-center justify-center"
          style={{ backgroundColor: p().card }}
          onPress={() => {
            closeSheet();
            hostForm.set({ id: null });
          }}
          role="button"
          accessibilityLabel="Set Up Manually"
        >
          <Text class="text-[16px] font-medium" style={{ color: p().text }}>
            Set Up Manually
          </Text>
        </View>
      </View>
    </SheetShell>
  );
}

export function HostMenuSheet() {
  const p = palette;
  const go = (fn: () => void) => {
    closeSheet();
    fn();
  };
  const toSettings = (page: string) =>
    go(() => {
      settingsPage.set(page);
      mobileView.set("settings");
    });
  return (
    <SheetShell title={activeHost() ? hostLabel(activeHost()) : "Rex"} testID="host-menu-sheet">
      <SheetBody>
        <Group>
          <SheetRow
            icon="circlePlus"
            label="New Session"
            testID="menu-new-session"
            onPress={() =>
              go(() => {
                void A.newSession().then((id) => {
                  if (id != null) {
                    currentSessionId.set(id);
                    mobileView.set("workspace");
                  }
                });
              })
            }
          />
          <Separator inset={52} />
          <SheetRow icon="plus" label="Add Remote Host…" testID="menu-add-host" onPress={() => go(() => sheet.set({ kind: "connect" }))} />
        </Group>
        <Group>
          <SheetRow icon="laptop" label="Remote Hosts" onPress={() => toSettings("hosts")} />
          <Separator inset={52} />
          <SheetRow icon="globe" label="Tailscale" value={undefined} onPress={() => toSettings("tailscale")} />
          <Separator inset={52} />
          <SheetRow icon="refresh" label="Reconnect" onPress={() => go(() => void reconnectHost())} />
          <Separator inset={52} />
          <SheetRow
            icon="plug"
            label="Disconnect"
            danger
            onPress={() =>
              go(() => {
                disconnectHost();
                mobileView.set("sessions");
              })
            }
          />
        </Group>
        <Group>
          <SheetRow icon="gear" label="Settings" onPress={() => toSettings("index")} />
          <Separator inset={52} />
          <SheetRow icon="activity" label="Diagnostics" onPress={() => go(() => mobileView.set("diagnostics"))} />
          <Separator inset={52} />
          <SheetRow icon="info" label="About" onPress={() => toSettings("about")} />
        </Group>
        <Text class="text-[12px] text-center px-4" style={{ color: p().secondary }}>
          {connStatus().state === "connected" ? `Connected · ${activeHost()?.address ?? ""}` : connStatus().state}
        </Text>
      </SheetBody>
    </SheetShell>
  );
}

export function HostActionsSheet(props: { host: string }) {
  const h = () => hostById(props.host);
  const go = (fn: () => void) => {
    closeSheet();
    fn();
  };
  return (
    <SheetShell title={hostLabel(h())} subtitle={h()?.address?.replace(/^https?:\/\//, "")} testID="host-actions-sheet">
      <SheetBody>
        <Group>
          <SheetRow
            icon="plug"
            label="Connect"
            onPress={() =>
              go(() => {
                mobileView.set("sessions");
                void connectHost(props.host);
              })
            }
          />
          <Separator inset={52} />
          <SheetRow
            icon="pencil"
            label="Edit Host…"
            onPress={() => go(() => hostForm.set({ id: props.host }))}
          />
        </Group>
        <Group>
          <SheetRow icon="trash" label="Remove Host" danger onPress={() => go(() => removeHost(props.host))} />
        </Group>
      </SheetBody>
    </SheetShell>
  );
}
