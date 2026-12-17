// Themes on the phone: the desktop's theme rows as scrollable tile strips,
// a press picks the theme and a long press opens its actions (Edit,
// Duplicate, Delete) in a sheet — the desktop shows them in a context menu.

import { Scroll, Text, View } from "nsh";
import { ThemeEditor } from "../settings/ThemeEditor";
import { importThemes } from "../settings/ThemesPage";
import { customThemes } from "../state/appearance";
import { newTheme, savedThemes } from "../state/customThemes";
import { setSetting, settings } from "../state/settings";
import { builtInThemes, type TerminalTheme } from "../state/themes";
import { Button, Card, Row, Section, ThemeArt } from "../ui";
import { sheet } from "./ui";

const DEFAULT_ID = { light: "merino-light", dark: "merino-dark" } as const;

function ThemeTileM(props: { theme: TerminalTheme; mode: "light" | "dark" }) {
  const selected = () => (props.mode === "dark" ? settings().darkTheme : settings().lightTheme) === props.theme.id;
  const edge = () => (props.theme.appearance === "light" ? "border border-art-edge-light" : "border border-art-edge-dark");
  return (
    <View
      testID={`theme-tile-${props.theme.id}`}
      class="items-center gap-1"
      onPress={() => setSetting(props.mode === "dark" ? "darkTheme" : "lightTheme", props.theme.id)}
      onLongPress={() => sheet.set({ kind: "theme-actions", theme: props.theme.id })}
      activeStyle={{ opacity: 0.8 }}
      accessibilityLabel={props.theme.name}
      accessibilityHint="Hold for Edit, Duplicate or Delete"
    >
      <View class={`rounded-[14px] p-[2px] border-2 ${selected() ? "border-ring" : "border-transparent"}`}>
        <View class={`rounded-(--radius-card) overflow-hidden ${edge()}`} style={{ width: 112, height: 68 }}>
          <ThemeArt theme={props.theme} inverse={props.theme.id === DEFAULT_ID[props.mode]} />
        </View>
      </View>
      <Text class={`text-[11px] ${selected() ? "font-semibold text-foreground" : "text-fg-muted"}`}>{props.theme.name}</Text>
    </View>
  );
}

function TileGroup(props: { caption: string; themes: () => TerminalTheme[]; mode: "light" | "dark" }) {
  return (
    <View class="gap-1">
      <View class="px-1">
        <Text class="text-[11px] text-fg-muted">{props.caption}</Text>
      </View>
      <View class="flex-row gap-2.5">
        <Each of={props.themes()} key={(t: TerminalTheme) => t.id}>
          {(t: any) => <ThemeTileM theme={t()} mode={props.mode} />}
        </Each>
      </View>
    </View>
  );
}

function ThemeRow(props: { mode: "light" | "dark" }) {
  const of = (list: TerminalTheme[]) => list.filter((t) => t.appearance === props.mode);
  const defaults = () => builtInThemes.filter((t) => t.id === DEFAULT_ID[props.mode]);
  const custom = () => of(savedThemes());
  const builtIns = () => of(builtInThemes).filter((t) => t.id !== DEFAULT_ID[props.mode]);
  void customThemes;
  return (
    <Scroll horizontal scrollbar={false} class="py-2" contentClass="flex-row items-start gap-2.5 px-1" testID={`theme-row-${props.mode}`}>
      <TileGroup caption="Default" themes={defaults} mode={props.mode} />
      <If when={custom().length > 0}>
        <TileGroup caption="Custom" themes={custom} mode={props.mode} />
      </If>
      <TileGroup caption="Built-in" themes={builtIns} mode={props.mode} />
    </Scroll>
  );
}

function NewButton(props: { mode: "light" | "dark" }) {
  return (
    <Button
      testID={`theme-new-${props.mode}`}
      variant="link"
      icon="circlePlus"
      label="New"
      onPress={() => newTheme(props.mode)}
    />
  );
}

export function MobileThemesPage() {
  return (
    <View class="gap-4" testID="page-themes">
      <Section title="Light Mode" trailing={<NewButton mode="light" />}>
        <Card>
          <ThemeRow mode="light" />
        </Card>
      </Section>
      <Section title="Dark Mode" trailing={<NewButton mode="dark" />}>
        <Card>
          <ThemeRow mode="dark" />
        </Card>
      </Section>
      <Section title="Import Theme">
        <Card>
          <Row
            first
            label="Import a Ghostty or iTerm theme file"
            description="Themes are matched to an appearance based on their background color."
            control={<Button testID="theme-import" label="Import" onPress={() => void importThemes()} />}
          />
        </Card>
      </Section>
      <Text class="text-[12px] text-fg-muted px-1">Hold a theme tile to Edit, Duplicate or Delete it.</Text>
      <ThemeEditor />
    </View>
  );
}
