// The pieces every sheet is made of: the sheet frame rising from the bottom
// over a scrim, a row, and a hairline between rows.

import { Text, View } from "nsh";
import { Icon, IconButton, StatusDot, color, type IconName } from "../ui";
import { closeSheet } from "./ui";

export function SheetShell(props: { title: string; children?: any; testID?: string; height?: string }) {
  return (
    <View class="absolute inset-0" style={{ zIndex: 20 }} testID={props.testID}>
      <View class="absolute inset-0" style={{ backgroundColor: color("scrim") }} onPress={closeSheet} />
      <View
        class="absolute left-0 right-0 bottom-0 bg-panel rounded-t-[16px] border-t border-panel-border overflow-hidden"
        style={{
          height: (props.height === "auto" ? undefined : (props.height ?? "70%")) as any,
          // A sheet rises above the software keyboard (and clears the home
          // indicator), so a field in it stays visible while typing.
          marginBottom: "env(keyboard-inset-height)",
          paddingBottom: "env(safe-area-inset-bottom)",
        }}
      >
        <View class="flex-row items-center h-[48px] px-2 border-b border-panel-separator">
          <View class="w-[40px]" />
          <Text class="flex-1 text-center text-[15px] font-bold text-foreground">{props.title}</Text>
          <IconButton icon="close" variant="toolbar" label="Close" onPress={closeSheet} />
        </View>
        {props.children}
      </View>
    </View>
  );
}

export function SheetRow(props: {
  icon?: IconName;
  label: string;
  detail?: string;
  selected?: boolean;
  danger?: boolean;
  activity?: any;
  onPress: () => void;
  onTrailing?: () => void;
  trailingIcon?: IconName;
  trailingLabel?: string;
  testID?: string;
}) {
  return (
    <View
      testID={props.testID}
      class="flex-row items-center gap-3 px-4 min-h-[48px] py-2"
      onPress={props.onPress}
      activeStyle={{ backgroundColor: color("panel-hover") }}
      role="button"
      accessibilityLabel={props.label}
    >
      {props.icon ? <Icon name={props.icon} size={16} tone={props.danger ? "status-error" : "toolbar-icon"} /> : null}
      {props.activity && props.activity !== "Idle" ? <StatusDot activity={props.activity} size={8} /> : null}
      <View class="flex-1 gap-0.5">
        <Text class={`text-[15px] truncate ${props.danger ? "text-destructive" : "text-foreground"}`}>{props.label}</Text>
        {props.detail ? <Text class="text-[12px] text-fg-muted truncate">{props.detail}</Text> : null}
      </View>
      {props.selected ? <Icon name="check" size={15} tone="link" /> : null}
      {props.onTrailing ? (
        <IconButton icon={props.trailingIcon ?? "dots"} variant="toolbar" label={props.trailingLabel ?? "More"} onPress={props.onTrailing} />
      ) : null}
    </View>
  );
}

export function Separator() {
  return <View class="h-px bg-panel-separator mx-4" />;
}

