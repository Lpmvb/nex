// The key bar over the keyboard, as Rex for iOS has it: Esc, Tab, Ctrl and
// Alt (which latch for the next key), the arrow keys (hold to repeat),
// characters a phone keyboard hides, and a button that shows or hides the
// keyboard. Keys are encoded by libghostty through the terminal's `key`.

import { cleanup, keyboardFrame, Keyboard, Scroll, signal, Text, View } from "nsh";
import { Haptics } from "nsh/mobile";
import { terminalRef } from "../state/ui";
import { settings } from "../state/settings";
import { keyMods, resetKeyMods } from "./ui";

function haptic() {
  if (!settings().developerMode) {
    // Key bar feedback is subtle: a selection tick on every key.
  }
  try {
    Haptics.selection();
  } catch {
    // No haptics on this platform.
  }
}

/** A key bar key: a 34 pt capsule that repeats while held when `repeat` is
 * set (the arrows). */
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

export function KeyBar(props: { pane: number | null }) {
  // Pressing a view takes the focus from the terminal's hidden input, which
  // puts the keyboard away: the key bar hands the focus straight back so the
  // keyboard stays where it was (the key bar sits inside the keyboard's area).
  const refocus = () => terminalRef(props.pane)?.focus();
  const send = (stroke: string) => {
    haptic();
    resetIfSpent();
    terminalRef(props.pane)?.key(stroke);
    refocus();
  };
  const text = (s: string) => {
    haptic();
    terminalRef(props.pane)?.sendText(s);
    refocus();
  };
  const toggle = (k: "ctrl" | "alt") => {
    haptic();
    const m = keyMods();
    const on = !m[k];
    keyMods.set({ ctrl: k === "ctrl" ? on : false, alt: k === "alt" ? on : false });
    refocus();
  };
  // Typing a key on the bar spends the latch too (Ctrl then C via the soft
  // keyboard is the common case; Ctrl then a bar key is a handier one).
  const resetIfSpent = () => {
    if (keyMods().ctrl || keyMods().alt) resetKeyMods();
  };
  const keyboardOpen = () => keyboardFrame().height > 0;
  const toggleKeyboard = () => {
    haptic();
    if (keyboardOpen()) Keyboard.dismiss();
    else terminalRef(props.pane)?.focus();
  };
  const mods = keyMods;
  return (
    <View class="bg-chrome border-t border-pane-border" testID="key-bar">
      <View class="flex-row items-center">
        <Scroll horizontal scrollbar={false} keyboardShouldPersistTaps="handled" class="flex-1 min-w-0" contentClass="flex-row items-center gap-1.5 px-2 py-1.5">
          <Key label="Esc" onPress={() => send("escape")} testID="key-escape" />
          <Key label="Tab" onPress={() => send("tab")} testID="key-tab" />
          <Key label="Ctrl" active={mods().ctrl} onPress={() => toggle("ctrl")} testID="key-ctrl" />
          <Key label="Alt" active={mods().alt} onPress={() => toggle("alt")} testID="key-alt" />
          <Key label="←" repeat onPress={() => send("left")} testID="key-left" />
          <Key label="↑" repeat onPress={() => send("up")} testID="key-up" />
          <Key label="↓" repeat onPress={() => send("down")} testID="key-down" />
          <Key label="→" repeat onPress={() => send("right")} testID="key-right" />
          <Key label="~" onPress={() => text("~")} />
          <Key label="|" onPress={() => text("|")} />
          <Key label="/" onPress={() => text("/")} />
          <Key label="\" onPress={() => text("\\")} />
          <Key label="-" onPress={() => text("-")} />
          <Key label="_" onPress={() => text("_")} />
          <Key label=":" onPress={() => text(":")} />
          <Key label="Home" onPress={() => send("home")} />
          <Key label="End" onPress={() => send("end")} />
          <Key label="PgUp" onPress={() => send("pageup")} />
          <Key label="PgDn" onPress={() => send("pagedown")} />
          <Key label="⌫" repeat onPress={() => send("backspace")} testID="key-backspace" />
          <Key label="Del" onPress={() => send("delete")} />
        </Scroll>
        <View class="pl-1 pr-2">
          <Key label={keyboardOpen() ? "Hide ⌨" : "Show ⌨"} wide active={keyboardOpen()} onPress={toggleKeyboard} testID="key-keyboard" />
        </View>
      </View>
    </View>
  );
}
