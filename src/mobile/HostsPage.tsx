// The Remote Host form (Set Up Manually): its name and Rex server address.

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Icon } from "../ui";
import { connectHost, hostById, hostLabel, newHostId, normalizeRexAddress, saveHost } from "./hosts";
import { palette } from "./theme";
import { closeSheet, hostForm, mobileView, sheet } from "./ui";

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
  const p = palette;
  return (
    <View class="gap-1.5">
      <Text class="text-[13px] font-medium px-1" style={{ color: p().secondary }}>
        {props.label}
      </Text>
      <Input
        testID={props.testID}
        accessibilityLabel={props.label}
        value={props.value}
        placeholder={props.placeholder}
        autoCorrect={false}
        autoCapitalize="none"
        keyboardType="url"
        onSubmit={() => props.onSubmit?.()}
        onFocus={() => focused.set(true)}
        onBlur={() => focused.set(false)}
        onChange={(e) => props.onChange(e.value)}
        class={`h-[46px] text-[16px] px-3.5 rounded-[12px] ${props.mono ? "font-mono" : ""}`}
        style={{ backgroundColor: p().card, color: p().text, borderWidth: 1, borderColor: focused() ? p().accent : "transparent" }}
      />
    </View>
  );
}

export function HostForm() {
  const p = palette;
  const editing = () => hostById(hostForm()?.id);
  const name = signal(hostForm()?.name ?? editing()?.name ?? "");
  const address = signal(hostForm()?.address ?? editing()?.address ?? "");
  const error = signal("");
  const cancel = () => {
    hostForm.set(null);
    if (!editing() && hostForm()?.id === null) {
      // Back to the connect choice when adding.
    }
  };
  const save = () => {
    const addr = normalizeRexAddress(address());
    if (!addr) {
      error.set("Enter the Rex server's address.");
      return;
    }
    const id = hostForm()?.id ?? newHostId();
    const host = { id, name: name().trim(), address: addr, lastConnectedAt: editing()?.lastConnectedAt ?? null };
    saveHost(host);
    hostForm.set(null);
    mobileView.set("sessions");
    void connectHost(id);
  };
  return (
    <View class="absolute inset-0" style={{ zIndex: 30, backgroundColor: p().page }} testID="host-form">
      <View class="flex-row items-center h-[48px] px-2">
        <View class="px-2 h-[36px] items-center justify-center" onPress={cancel} role="button" accessibilityLabel="Cancel">
          <Text class="text-[16px]" style={{ color: p().accent }}>
            Cancel
          </Text>
        </View>
        <Text class="flex-1 text-center text-[17px] font-bold" style={{ color: p().text }}>
          Remote Host
        </Text>
        <View
          class="px-3 h-[34px] rounded-full items-center justify-center"
          style={{ backgroundColor: p().accent }}
          onPress={save}
          role="button"
          accessibilityLabel="Save"
          testID="host-save"
        >
          <Text class="text-[15px] font-semibold" style={{ color: "#ffffff" }}>
            Save
          </Text>
        </View>
      </View>
      <View class="px-4 pt-4 gap-4">
        <Field label="Name (optional)" value={name()} onChange={(v) => name.set(v)} placeholder="Studio" />
        <Field
          label="Address"
          value={address()}
          onChange={(v) => {
            address.set(v);
            error.set("");
          }}
          placeholder="https://moon-rex.tail7ba961.ts.net"
          onSubmit={save}
          testID="host-address"
        />
        <If when={!!error()}>
          <Text class="text-[13px] px-1" style={{ color: "#ff3b30" }}>
            {error()}
          </Text>
        </If>
        <View class="flex-row gap-3 rounded-[14px] p-3.5" style={{ backgroundColor: p().card }}>
          <Icon name="info" size={18} color={p().secondary} />
          <Text class="flex-1 text-[13px] leading-[18px]" style={{ color: p().secondary }}>
            {`Use the host name or address Rex shows under Serve over Tailscale, or run rex server status on the computer. Rex admits devices signed in to your tailnet, so there is no token. If the host is on a tailnet, turn on Settings ▸ Tailscale first.`}
          </Text>
        </View>
      </View>
    </View>
  );
}
