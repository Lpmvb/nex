// Sheets the phone opens from the menus and tiles: the server's directories
// (Go to Directory… / Insert Path…), the composer (text and attachments,
// uploaded to the terminal's host), and a theme's actions.

import { computed, effect, Scroll, signal, Text, untracked, View } from "nsh";
import { AlertDialog, Input } from "nsh/base";
import { Nex } from "nex-native";
import { Picker } from "nsh";
import * as A from "../nex/actions";
import { paneInfo } from "../nex/client";
import type { DirEntry } from "../nex/types";
import { customThemes } from "../state/appearance";
import { deleteCustomTheme, duplicateTheme, editTheme } from "../state/customThemes";
import { fuzzyFilter } from "../state/fuzzy";
import { setSetting, settings } from "../state/settings";
import { builtInThemes, type TerminalTheme } from "../state/themes";
import { terminalRef } from "../state/ui";
import { showToast } from "../state/toasts";
import { Icon } from "../ui";
import { baseName, shortPath } from "../workspace/titles";
import { Separator, SheetRow, SheetShell } from "./sheet-parts";
import { appStyle, base64, palette, shortCwd } from "./theme";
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
    if (insert) Nex.sendText(pane, quoted);
    else Nex.sendText(pane, `cd ${quoted}`);
    setTimeout(() => terminalRef(pane)?.focus(), 0);
  };
  const current = () => here()?.path ?? "";
  const parent = () => parentOf(current());
  const p = palette;
  return (
    <SheetShell title={insert ? "Insert Path" : "Go to Directory"} height="78%" testID="dir-sheet">
      <View class="px-4 pt-1 gap-2">
        <Text class="text-[12px]" style={{ color: p().secondary }} testID="dir-path">
          {shortPath(current()) || "…"}
        </Text>
        <Input
          value={query()}
          onChange={(e) => query.set(e.value)}
          placeholder="Filter this folder"
          autoCorrect={false}
          autoCapitalize="none"
          class="h-[40px] text-[15px] px-3 rounded-[11px]"
          style={{ backgroundColor: p().card, color: p().text }}
          accessibilityLabel="Filter this folder"
        />
      </View>
      <Scroll class="flex-1" keyboardShouldPersistTaps="handled" contentClass="pt-2 pb-6 gap-2" testID="dir-list">
        <View class="rounded-[16px] overflow-hidden" style={{ backgroundColor: p().card }}>
          <If when={current() !== ""}>
            <SheetRow icon="folder" label={baseName(current()) || current()} detail="Use this folder" onPress={() => choose(current())} testID="dir-choose" />
            <Separator inset={52} />
          </If>
          <If when={parent() != null}>
            <SheetRow icon="arrowUp" label="Parent Folder" detail={shortPath(parent() ?? "")} onPress={() => void load(parent())} />
            <Separator inset={52} />
          </If>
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
        </View>
        <If when={here() != null && entries().length === 0}>
          <View class="py-6 items-center">
            <Text class="text-[14px]" style={{ color: p().secondary }}>
              {query().trim() ? "Nothing matches" : "This folder is empty"}
            </Text>
          </View>
        </If>
      </Scroll>
    </SheetShell>
  );
}

interface Attachment {
  id: number;
  name: string;
  bytes: Uint8Array;
}

let nextAttachment = 1;

/** The composer, as Rex for iOS has it: a message and attachments; Send
 * uploads the files to the terminal's host (it types their paths) and then
 * types the message and Return. */
export function ComposerSheet(props: { pane: number }) {
  const pane = props.pane;
  const p = palette;
  const text = signal("");
  const attachments = signal<Attachment[]>([]);
  const addOpen = signal(false);
  const sending = signal(false);
  const info = () => paneInfo(pane);
  const app = () => appStyle(info());
  const addImages = async () => {
    addOpen.set(false);
    try {
      const picked = await Picker.pickImages({ maxDimension: 2048 } as any);
      const next = attachments().slice();
      for (const img of picked) {
        const bytes = new Uint8Array(await (img.file as any).arrayBuffer());
        const name = (img.file as any).name || `photo-${nextAttachment}.jpg`;
        next.push({ id: nextAttachment++, name, bytes });
      }
      attachments.set(next);
    } catch (e) {
      showToast({ kind: "error", title: "Couldn't pick photos", body: String((e as any)?.message ?? e) });
    }
  };
  const addFiles = async () => {
    addOpen.set(false);
    try {
      const picked = await Picker.pickFiles({ multiple: true } as any);
      const next = attachments().slice();
      for (const f of picked) {
        if (!f.file || f.status !== "read") continue;
        const bytes = new Uint8Array(await (f.file as any).arrayBuffer());
        next.push({ id: nextAttachment++, name: f.name, bytes });
      }
      attachments.set(next);
    } catch (e) {
      showToast({ kind: "error", title: "Couldn't pick files", body: String((e as any)?.message ?? e) });
    }
  };
  const removeAttachment = (id: number) => attachments.set(attachments().filter((a) => a.id !== id));
  const finish = () => {
    closeSheet();
    setTimeout(() => terminalRef(pane)?.focus(), 0);
  };
  const send = async (withEnter: boolean) => {
    if (sending()) return;
    const body = text();
    const files = attachments();
    if (!body.trim() && files.length === 0) return;
    sending.set(true);
    try {
      for (const f of files) {
        await Nex.rexUpload(pane, f.name, base64(f.bytes));
      }
      const t = terminalRef(pane);
      if (t) {
        if (body) t.paste(body);
        if (withEnter && (body || files.length > 0)) t.sendText("\r");
      }
      finish();
    } catch (e) {
      showToast({ kind: "error", title: "Couldn't send", body: String((e as any)?.message ?? e) });
    } finally {
      sending.set(false);
    }
  };
  return (
    <View class="absolute inset-0" style={{ zIndex: 25 }} testID="composer-sheet">
      <View class="absolute inset-0" style={{ backgroundColor: p().scrim }} onPress={finish} />
      <View
        class="absolute left-0 right-0 bottom-0 rounded-t-[18px] px-3 pt-3 gap-2"
        style={{
          backgroundColor: p().page,
          marginBottom: "env(keyboard-inset-height)",
          paddingBottom: "calc(env(safe-area-inset-bottom) + 10px)",
        }}
      >
        <View class="flex-row items-center gap-2 px-1">
          <View class="w-[22px] h-[22px] rounded-[6px] items-center justify-center" style={{ backgroundColor: app().bg }}>
            <Icon name={app().icon} size={12} color={app().fg} />
          </View>
          <Text class="text-[12px] truncate flex-1" style={{ color: p().secondary }}>
            {`${app().name} ${shortCwd(info()?.cwd ?? "")}`}
          </Text>
        </View>
        <If when={attachments().length > 0}>
          <View class="flex-row flex-wrap gap-1.5 px-1">
            <Each of={attachments()} key={(a: Attachment) => a.id}>
              {(a: any) => (
                <View class="flex-row items-center gap-1.5 h-[30px] pl-2.5 pr-1.5 rounded-full" style={{ backgroundColor: p().card }}>
                  <Icon name="paperclip" size={12} color={p().secondary} />
                  <Text class="text-[12px] max-w-[120px] truncate" style={{ color: p().text }}>
                    {a().name}
                  </Text>
                  <View
                    class="w-[20px] h-[20px] rounded-full items-center justify-center"
                    onPress={() => removeAttachment(a().id)}
                    role="button"
                    accessibilityLabel={`Remove ${a().name}`}
                  >
                    <Icon name="close" size={11} color={p().secondary} />
                  </View>
                </View>
              )}
            </Each>
          </View>
        </If>
        <Input
          value={text()}
          onChange={(e) => text.set(e.value)}
          multiline
          autoFocus
          autoCorrect={false}
          autoCapitalize="sentences"
          placeholder="Type a message in every pane"
          class="text-[16px] px-3 py-2.5 rounded-[14px]"
          style={{ backgroundColor: p().card, color: p().text, height: 96 }}
          accessibilityLabel="Message"
          testID="composer-input"
        />
        <If when={addOpen()}>
          <View class="rounded-[14px] overflow-hidden" style={{ backgroundColor: p().card }}>
            <SheetRow icon="image" label="Photo Library" onPress={() => void addImages()} testID="composer-photos" />
            <Separator inset={48} />
            <SheetRow icon="paperclip" label="Files" onPress={() => void addFiles()} testID="composer-files" />
          </View>
        </If>
        <View class="flex-row items-center gap-2 pt-0.5">
          <View
            class="w-[38px] h-[38px] rounded-full items-center justify-center"
            style={{ backgroundColor: p().card }}
            onPress={() => addOpen.update((v) => !v)}
            activeStyle={{ opacity: 0.5 }}
            role="button"
            accessibilityLabel="Add attachment"
            testID="composer-add"
          >
            <Icon name="plus" size={19} color={p().text} />
          </View>
          <View
            class="h-[38px] px-3 rounded-full items-center justify-center"
            style={{ backgroundColor: p().card }}
            onPress={() => void send(false)}
            activeStyle={{ opacity: 0.5 }}
            role="button"
            accessibilityLabel="Insert"
            testID="composer-insert"
          >
            <Text class="text-[14px] font-medium" style={{ color: p().text }}>
              Insert
            </Text>
          </View>
          <View class="flex-1" />
          <View
            class="h-[38px] px-5 rounded-full flex-row items-center gap-1.5"
            style={{ backgroundColor: p().accent, opacity: sending() ? 0.5 : 1 }}
            onPress={() => void send(true)}
            activeStyle={{ opacity: 0.7 }}
            role="button"
            accessibilityLabel="Send"
            testID="composer-send"
          >
            <If when={sending()} else={<Icon name="arrowUp" size={15} color="#ffffff" />}>
              <Icon name="spinner" size={14} color="#ffffff" />
            </If>
            <Text class="text-[15px] font-semibold" style={{ color: "#ffffff" }}>
              Send
            </Text>
          </View>
        </View>
      </View>
    </View>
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
      <View class="px-4 pb-6 gap-2">
        <View class="rounded-[16px] overflow-hidden" style={{ backgroundColor: palette().card }}>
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
              <Separator inset={48} />
              <SheetRow
                icon="pencil"
                label="Edit…"
                onPress={() => {
                  closeSheet();
                  editTheme(themeId);
                }}
              />
            </If>
            <Separator inset={48} />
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
              <Separator inset={48} />
              <SheetRow
                icon="trash"
                danger
                label="Delete…"
                onPress={() => {
                  const theme = t();
                  if (theme) void confirmDelete(theme);
                }}
              />
            </If>
          </If>
        </View>
      </View>
    </SheetShell>
  );
}

/** Whether any theme in `list` is the one Settings uses for its appearance. */
export function isCurrentTheme(theme: TerminalTheme): boolean {
  const s = settings();
  return (theme.appearance === "dark" ? s.darkTheme : s.lightTheme) === theme.id;
}
