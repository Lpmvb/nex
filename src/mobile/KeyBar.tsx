// The key bar over the keyboard, as Rex for iOS has it: Esc, Tab, Ctrl and
// Alt (which latch for the next key), the arrow keys (or a joystick to drag,
// Settings ▸ Keyboard), characters a phone keyboard hides, and a button
// that shows or hides the keyboard. Keys are encoded by libghostty through
// the terminal's `key`.

import { cleanup, computed, keyboardFrame, Keyboard, Scroll, signal, Text, View } from "nsh";
import { Haptics } from "nsh/mobile";
import { terminalRef } from "../state/ui";
import { settings } from "../state/settings";
import { barKeyLabel, barKeys, type BarKey } from "./key-catalog";
import { keyMods, resetKeyMods } from "./ui";

function haptic() {
  if (!settings().keyBarHaptics) return;
  try {
    Haptics.selection();
  } catch {
    // No haptics on this platform.
  }
}

/** A key bar key: a 34 pt capsule that repeats while held when `repeat` is
 * set (the arrows, Backspace). */
function Key(props: { label: string; active?: boolean; repeat?: boolean; wide?: boolean; onPress: () => void; testID?: string }) {
  let delay: ReturnType<typeof setTimeout> | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let repeated = false;
  const stop = () => {
    if (delay) clearTimeout(delay);
    if (timer) clearInterval(timer);
    delay = null;
    timer = null;
  };
  cleanup(stop);
  return (
    <View
      testID={props.testID}
      class={`h-[34px] ${props.wide ? "min-w-[54px]" : "min-w-[40px]"} px-2.5 items-center justify-center rounded-[8px] border ${
        props.active ? "bg-primary border-primary" : "bg-tab border-tab-border"
      }`}
      focusable={false}
      accessibilityLabel={props.label}
      role="button"
      onPressDown={() => {
        repeated = false;
        if (!props.repeat) return;
        stop();
        delay = setTimeout(() => {
          repeated = true;
          timer = setInterval(() => props.onPress(), 60);
        }, 380);
      }}
      onPressUp={stop}
      onPress={() => {
        stop();
        if (repeated) {
          repeated = false;
          return;
        }
        props.onPress();
      }}
      activeStyle={{ opacity: 0.55 }}
    >
      <Text class={`text-[13px] font-medium ${props.active ? "text-primary-foreground" : "text-foreground"}`}>{props.label}</Text>
    </View>
  );
}

type Dir = "up" | "down" | "left" | "right";
const ARROW: Record<Dir, string> = { up: "↑", down: "↓", left: "←", right: "→" };

/** The joystick: drag from the middle toward a direction to send that arrow
 * key, again and again while the finger stays that way. It claims its
 * touches so the bar's scroll view does not take a horizontal drag. */
function Joystick(props: { onDir: (d: Dir) => void }) {
  const dir = signal<Dir | null>(null);
  let origin = { x: 0, y: 0 };
  let timer: ReturnType<typeof setInterval> | null = null;
  let active: Dir | null = null;
  const stop = () => {
    if (timer) clearInterval(timer);
    timer = null;
    active = null;
    dir.set(null);
  };
  cleanup(stop);
  const set = (d: Dir | null) => {
    if (d === active) return;
    active = d;
    dir.set(d);
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    if (!d) return;
    props.onDir(d);
    timer = setInterval(() => {
      if (active) props.onDir(active);
    }, 75);
  };
  const move = (e: any) => {
    const dx = (e.pageX ?? 0) - origin.x;
    const dy = (e.pageY ?? 0) - origin.y;
    if (Math.hypot(dx, dy) < 8) {
      set(null);
      return;
    }
    set(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up");
  };
  return (
    <View
      testID="key-joystick"
      class="w-[64px] h-[34px] rounded-[8px] border border-tab-border bg-tab items-center justify-center"
      accessibilityLabel="Arrow joystick"
      onStartShouldSetResponder={() => true}
      onResponderGrant={(e: any) => {
        stop();
        origin = { x: e.pageX ?? 0, y: e.pageY ?? 0 };
        return true;
      }}
      onResponderMove={move}
      onResponderRelease={stop}
      onResponderTerminate={stop}
      onResponderTerminationRequest={() => false}
    >
      <Text class={`text-[13px] font-medium ${dir() ? "text-primary" : "text-foreground"}`}>{dir() ? ARROW[dir()!] : "✥"}</Text>
    </View>
  );
}

export function KeyBar(props: { pane: number | null }) {
  // Pressing a view takes the focus from the terminal's hidden input, which
  // puts the keyboard away: the key bar hands the focus straight back so the
  // keyboard stays where it was (the key bar sits inside the keyboard's area).
  const refocus = () => terminalRef(props.pane)?.focus();
  const key = (stroke: string) => {
    terminalRef(props.pane)?.key(stroke);
    refocus();
  };
  const text = (s: string) => {
    terminalRef(props.pane)?.sendText(s);
    refocus();
  };
  const toggle = (k: "ctrl" | "alt") => {
    const m = keyMods();
    const on = !m[k];
    keyMods.set({ ctrl: k === "ctrl" ? on : false, alt: k === "alt" ? on : false });
    refocus();
  };
  // Typing a key on the bar spends the latch too (Ctrl then C via the soft
  // keyboard is the common case; Ctrl then a bar key is a handier one).
  const press = (k: BarKey) => {
    haptic();
    if (k.id === "ctrl" || k.id === "alt") return toggle(k.id);
    if (keyMods().ctrl || keyMods().alt) resetKeyMods();
    if (k.key) return key(k.key);
    if (k.text != null) return text(k.text);
  };
  const keyboardOpen = () => keyboardFrame().height > 0;
  const toggleKeyboard = () => {
    haptic();
    if (keyboardOpen()) Keyboard.dismiss();
    else terminalRef(props.pane)?.focus();
  };
  const mods = keyMods;
  const keys = computed(() => barKeys(settings().keyBarKeys));
  const joystick = () => settings().keyBarJoystick;
  const symbols = () => settings().keyBarSymbols;
  // The arrow keys the bar holds, for the joystick to replace; it takes the
  // place of the first one shown.
  const showJoystick = computed(() => joystick() && keys().some((k) => k.arrow));
  return (
    <View class="bg-chrome border-t border-pane-border" testID="key-bar">
      <View class="flex-row items-center">
        <Scroll horizontal scrollbar={false} keyboardShouldPersistTaps="handled" class="flex-1 min-w-0" contentClass="flex-row items-center gap-1.5 px-2 py-1.5">
          <Each of={keys()} key={(k: BarKey) => k.id}>
            {(k: any) => {
              const it = () => k();
              if (it().arrow && showJoystick()) {
                return <If when={it().id === keys().find((x) => x.arrow)!.id}>{<Joystick onDir={(d) => { haptic(); key(d); }} />}</If>;
              }
              return (
                <Key
                  testID={`key-${it().id}`}
                  label={barKeyLabel(it(), symbols())}
                  active={it().id === "ctrl" ? mods().ctrl : it().id === "alt" ? mods().alt : false}
                  repeat={!!it().repeat}
                  onPress={() => press(it())}
                />
              );
            }}
          </Each>
        </Scroll>
        <View class="pl-1 pr-2">
          <Key label={keyboardOpen() ? "Hide ⌨" : "Show ⌨"} wide active={keyboardOpen()} onPress={toggleKeyboard} testID="key-keyboard" />
        </View>
      </View>
    </View>
  );
}
