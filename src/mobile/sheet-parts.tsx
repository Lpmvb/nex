// The pieces every phone sheet is made of, in the Rex (iOS) style: a sheet
// rising from the bottom over a scrim, grouped cards and rows, hairlines.

import { Scroll, Text, View } from "nsh";
import { Icon, IconButton, type IconName } from "../ui";
import { closeSheet } from "./ui";
import { palette } from "./theme";

export function SheetShell(props: {
  title: string;
  children?: any;
  testID?: string;
  height?: string;
  /** A close (X) button in the top-right corner (default on). */
  close?: boolean;
  subtitle?: string;
}) {
  const p = palette;
  return (
    <View class="absolute inset-0" style={{ zIndex: 20 }} testID={props.testID}>
      <View class="absolute inset-0" style={{ backgroundColor: p().scrim }} onPress={closeSheet} />
      <View
        class="absolute left-0 right-0 bottom-0 rounded-t-[20px] overflow-hidden"
        style={{
          backgroundColor: p().page,
          height: (props.height === "auto" ? undefined : (props.height ?? "70%")) as any,
          maxHeight: "92%",
          marginBottom: "env(keyboard-inset-height)",
          paddingBottom: "env(safe-area-inset-bottom)",
        }}
      >
        <View class="flex-row items-center h-[54px] px-3">
          <View class="w-[36px]" />
          <View class="flex-1 items-center">
            <Text class="text-[17px] font-bold text-center" style={{ color: p().text }}>
              {props.title}
            </Text>
            {props.subtitle ? (
              <Text class="text-[12px] text-center" style={{ color: p().secondary }}>
                {props.subtitle}
              </Text>
            ) : null}
          </View>
          <View class="w-[36px] items-center justify-center">
            <If when={props.close !== false}>
              <View
                class="w-[30px] h-[30px] rounded-full items-center justify-center"
                style={{ backgroundColor: p().pill }}
                onPress={closeSheet}
                activeStyle={{ opacity: 0.5 }}
                accessibilityLabel="Close"
                role="button"
                testID="sheet-close"
              >
                <Icon name="close" size={15} color={p().secondary} />
              </View>
            </If>
          </View>
        </View>
        {props.children}
      </View>
    </View>
  );
}

/** A row inside a grouped card. */
export function SheetRow(props: {
  icon?: IconName;
  /** A coloured tile behind the icon, as Settings' categories have. */
  tile?: { bg: string; fg?: string };
  label: string;
  detail?: string;
  value?: string;
  selected?: boolean;
  danger?: boolean;
  disabled?: boolean;
  onPress?: () => void;
  testID?: string;
}) {
  const p = palette;
  return (
    <View
      testID={props.testID}
      class="flex-row items-center gap-3 px-4 min-h-[48px] py-2"
      onPress={props.onPress}
      activeStyle={props.onPress ? { backgroundColor: p().cardPressed } : undefined}
      role={props.onPress ? "button" : undefined}
      accessibilityLabel={props.label}
      style={props.disabled ? { opacity: 0.4 } : undefined}
    >
      {props.icon ? (
        props.tile ? (
          <View class="w-[30px] h-[30px] rounded-[8px] items-center justify-center shrink-0" style={{ backgroundColor: props.tile.bg }}>
            <Icon name={props.icon} size={17} color={props.tile.fg ?? "#ffffff"} />
          </View>
        ) : (
          <Icon name={props.icon} size={19} color={props.danger ? "#ff3b30" : p().text} />
        )
      ) : null}
      <View class="flex-1 min-w-0">
        <Text class="text-[16px] truncate" style={{ color: props.danger ? "#ff3b30" : p().text }}>
          {props.label}
        </Text>
        {props.detail ? (
          <Text class="text-[12px]" style={{ color: p().secondary }}>
            {props.detail}
          </Text>
        ) : null}
      </View>
      {props.value ? (
        <Text class="text-[15px]" style={{ color: p().secondary }}>
          {props.value}
        </Text>
      ) : null}
      {props.selected ? <Icon name="check" size={16} color={p().accent} /> : null}
      {props.onPress ? <Icon name="chevronRight" size={14} color={p().tertiary} /> : null}
    </View>
  );
}

/** A grouped card of rows with inset hairlines between them. */
export function Group(props: { children?: any; testID?: string }) {
  return (
    <View class="rounded-[16px] overflow-hidden" style={{ backgroundColor: palette().card }} testID={props.testID}>
      {props.children}
    </View>
  );
}

export function Separator(props: { inset?: number }) {
  return <View class="h-px" style={{ backgroundColor: palette().separator, marginLeft: props.inset ?? 0 }} />;
}

/** A scrolling sheet body with padding. */
export function SheetBody(props: { children?: any; testID?: string; class?: string }) {
  return (
    <Scroll class={`flex-1 min-h-0 ${props.class ?? ""}`} contentClass="px-4 pt-1 pb-6 gap-4" testID={props.testID}>
      {props.children}
    </Scroll>
  );
}

export function SheetFootnote(props: { children?: any }) {
  return (
    <View class="px-4 pt-1">
      <Text class="text-[12px]" style={{ color: palette().secondary }}>
        {props.children}
      </Text>
    </View>
  );
}
