// Sheets the phone opens from the palette, the menus and the theme tiles:
// the server's directories (Go to Directory… / Insert Path…), the composer
// that types a longer message into the terminal, and a theme's actions.

import { computed, effect, Scroll, signal, Text, untracked, View } from "nsh";
import { AlertDialog, Input } from "nsh/base";
import { Nex } from "nex-native";
import * as A from "../nex/actions";
import { paneInfo } from "../nex/client";
import type { DirEntry } from "../nex/types";
import { customThemes } from "../state/appearance";
import { deleteCustomTheme, duplicateTheme, editTheme } from "../state/customThemes";
import { fuzzyFilter } from "../state/fuzzy";
import { setSetting, settings } from "../state/settings";
import { builtInThemes, type TerminalTheme } from "../state/themes";
import { terminalRef } from "../state/ui";
import { Switch } from "../ui";
import { baseName, shortPath } from "../workspace/titles";
import { Separator, SheetRow, SheetShell } from "./sheet-parts";
import { closeSheet } from "./ui";

/** A path quoted for the shell: double quotes on Windows, single quotes
 * elsewhere (as the desktop palette quotes it). */
function quotePath(p: string): string {
  if (!/[\s'"$`()&;|<>*?#]/.test(p)) return p;
  if (/^[A-Za-z]:[\\/]/.test(p) || p.includes("\\")) return `"${p.replace(/"/g, '""')}"`;
  return `'${p.replace(/'/g, "'\\''")}'`;
}

/** The directory above `path`, or null at the root. */
function parentOf(path: string): string | null {
  const p = path.replace(/\\/g, "/").replace(/\/+$/, "");
  if (!p || p === "/" || /^[A-Za-z]:$/.test(p)) return null;
  const i = p.lastIndexOf("/");
  if (i < 0) return null;
  if (i === 0) return "/";
  const parent = p.slice(0, i);
  return /^[A-Za-z]:$/.test(parent) ? parent + "/" : parent;
}

export function DirSheet(props: { pane: number; insert: boolean }) {
  // Props are reactive: read the pane once, when the sheet opens, or the
  // expressions feeding them (the sheet signal) would turn them into 0 as
  // the sheet closes.
  const pane = props.pane;
  const insert = props.insert;
  const here = signal<{ path: string; entries: DirEntry[] } | null>(null);
  const query = signal("");
  const load = async (path: string | null) => {
    const listing = await A.listDir(pane, path);
    if (listing) {
      here.set({ path: listing.path, entries: listing.entries });
      query.set("");
    }
  };
  let started = false;
  effect(() => {
    if (started) return;
    started = true;
    untracked(() => {
      void load(paneInfo(pane)?.cwd ?? null);
    });
  });
  const entries = computed<DirEntry[]>(() => {
    const h = here();
    if (!h) return [];
    const q = query().trim();
    const list = h.entries.filter((e) => (e.is_dir || insert) && (q.startsWith(".") || !e.name.startsWith(".")));
    const sorted = [...list].sort((a, b) => Number(b.is_dir) - Number(a.is_dir) || a.name.localeCompare(b.name));
    return q ? fuzzyFilter(q, sorted, (e) => e.name).map((r) => r.item) : sorted;
  });
  const choose = (path: string) => {
    closeSheet();
    const native = path.match(/^\/[A-Za-z]:\//) ? path.slice(1) : path;
    const quoted = quotePath(native);
    // Typed without Enter: the person sees it and decides.
    if (insert) Nex.sendText(pane, quoted);
    else Nex.sendText(pane, `cd ${quoted}`);
    setTimeout(() => terminalRef(pane)?.focus(), 0);
  };
  const current = () => here()?.path ?? "";
  const parent = () => parentOf(current());
  return (
    <SheetShell title={insert ? "Insert Path" : "Go to Directory"} height="78%" testID="dir-sheet">
      <View class="px-3 pt-2 gap-1.5">
        <Text class="text-[12px] text-fg-muted px-1" testID="dir-path">
          {shortPath(current()) || "…"}
        </Text>
        <Input
          value={query()}
          onChange={(e) => query.set(e.value)}
          placeholder="Filter this folder"
          autoCorrect={false}
          autoCapitalize="none"
          class="h-[38px] text-[15px] px-3 rounded-[10px] bg-panel-field text-foreground placeholder:text-panel-placeholder"
          accessibilityLabel="Filter this folder"
        />
      </View>
      <Scroll class="flex-1" keyboardShouldPersistTaps="handled" contentClass="py-1" testID="dir-list">
        <If when={current() !== ""}>
          <SheetRow
            icon="folder"
            label={baseName(current()) || current()}
            detail="Use this folder"
            onPress={() => choose(current())}
            testID="dir-choose"
          />
        </If>
        <If when={parent() != null}>
          <SheetRow icon="arrowUp" label="Parent Folder" detail={shortPath(parent() ?? "")} onPress={() => void load(parent())} />
        </If>
        <Separator />
        <Each of={entries()} key={(e: DirEntry) => e.name}>
          {(e: any) => (
            <SheetRow
              icon={e().is_dir ? "folder" : "file"}
              label={e().name}
              testID={`dir-entry-${e().name}`}
              onPress={() => {
                const path = `${current().replace(/\/+$/, "")}/${e().name}`;
                if (e().is_dir) void load(path);
                else choose(path);
              }}
            />
          )}
        </Each>
        <If when={here() != null && entries().length === 0}>
          <View class="px-4 py-6 items-center">
            <Text class="text-[13px] text-fg-muted">{query().trim() ? "Nothing matches" : "This folder is empty"}</Text>
          </View>
        </If>
      </Scroll>
    </SheetShell>
  );
}

export function ComposerSheet(props: { pane: number }) {
  const pane = props.pane;
  const text = signal("");
  const sendEnter = signal(true);
  const target = () => paneInfo(pane)?.title || "terminal";
  const insert = () => {
    const t = terminalRef(pane);
    if (t && text()) t.paste(text());
    closeSheet();
    setTimeout(() => terminalRef(pane)?.focus(), 0);
  };
  const send = () => {
    const t = terminalRef(pane);
    if (t && text()) {
      t.paste(text());
      if (sendEnter()) t.sendText("\r");
    }
    closeSheet();
    setTimeout(() => terminalRef(pane)?.focus(), 0);
  };
  return (
    <SheetShell title="Compose" height="auto" testID="composer-sheet">
      <View class="px-3 pt-2.5 pb-3 gap-2.5">
        <Text class="text-[12px] text-fg-muted px-1">{`To ${target()}`}</Text>
        <Input
          value={text()}
          onChange={(e) => text.set(e.value)}
          multiline
          submitBehavior="newline"
          autoFocus
          autoCorrect={false}
          autoCapitalize="none"
          placeholder="Type, then Send to the terminal"
          class="text-[15px] px-3 py-2.5 rounded-[10px] border border-field-border bg-field text-foreground placeholder:text-fg-placeholder"
          style={{ height: 132 }}
          accessibilityLabel="Message"
          testID="composer-input"
        />
        <View class="flex-row items-center gap-2 px-1">
          <Switch label="Press Enter after" checked={sendEnter()} onChange={(v) => sendEnter.set(v)} />
          <Text class="text-[13px] text-foreground flex-1">Press Enter after</Text>
        </View>
        <View class="flex-row items-center justify-end gap-2">
          <View class="h-[36px] px-4 rounded-full bg-button items-center justify-center" onPress={closeSheet} role="button" accessibilityLabel="Cancel">
            <Text class="text-[14px] font-medium text-foreground">Cancel</Text>
          </View>
          <View class="h-[36px] px-4 rounded-full bg-button items-center justify-center" onPress={insert} role="button" accessibilityLabel="Insert" testID="composer-insert">
            <Text class="text-[14px] font-medium text-foreground">Insert</Text>
          </View>
          <View class="h-[36px] px-5 rounded-full bg-primary items-center justify-center" onPress={send} role="button" accessibilityLabel="Send" testID="composer-send">
            <Text class="text-[14px] font-semibold text-primary-foreground">Send</Text>
          </View>
        </View>
      </View>
    </SheetShell>
  );
}

export function ThemeActionsSheet(props: { theme: string }) {
  const themeId = props.theme;
  const found = (): TerminalTheme | undefined => [...builtInThemes, ...customThemes()].find((t) => t.id === themeId);
  const t = () => found();
  const confirmDelete = async (theme: TerminalTheme) => {
    closeSheet();
    const { action } = await AlertDialog.show({
      title: `Delete “${theme.name}”?`,
      description: "This theme will be removed. This can't be undone.",
      actions: [
        { id: "cancel", label: "Cancel", role: "cancel" },
        { id: "delete", label: "Delete", role: "destructive" },
      ],
    });
    if (action === "delete") deleteCustomTheme(theme.id);
  };
  return (
    <SheetShell title={t()?.name ?? "Theme"} height="auto" testID="theme-actions-sheet">
      <View class="py-1">
        <If when={!!t()}>
          <SheetRow
            icon="check"
            label={t()?.appearance === "dark" ? "Use as Dark Theme" : "Use as Light Theme"}
            onPress={() => {
              const theme = t();
              if (theme) setSetting(theme.appearance === "dark" ? "darkTheme" : "lightTheme", theme.id);
              closeSheet();
            }}
          />
          <If when={!t()?.builtIn}>
            <SheetRow
              icon="pencil"
              label="Edit…"
              onPress={() => {
                closeSheet();
                editTheme(themeId);
              }}
            />
          </If>
          <SheetRow
            icon="copyPlus"
            label="Duplicate…"
            onPress={() => {
              const theme = t();
              closeSheet();
              if (theme) duplicateTheme(theme);
            }}
          />
          <If when={!t()?.builtIn}>
            <Separator />
            <SheetRow icon="trash" danger label="Delete…" onPress={() => { const theme = t(); if (theme) void confirmDelete(theme); }} />
          </If>
        </If>
      </View>
    </SheetShell>
  );
}

/** Whether any theme in `list` is the one Settings uses for its appearance. */
export function isCurrentTheme(theme: TerminalTheme): boolean {
  const s = settings();
  return (theme.appearance === "dark" ? s.darkTheme : s.lightTheme) === theme.id;
}
