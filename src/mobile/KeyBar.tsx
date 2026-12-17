// The key bar over the keyboard, as Rex for iOS has it: Esc, Tab, Ctrl and
// Alt (which latch for the next key), one arrow joystick, Compose and a
// button that hides the keyboard. Swiping up on the bar opens the composer.
// Keys are encoded by libghostty through the terminal's `key`.

import { cleanup, computed, Keyboard, PanResponder, Scroll, signal, Text, View } from "nsh";
import { Haptics } from "nsh/mobile";
import { terminalRef } from "../state/ui";
import { settings } from "../state/settings";
import { barKeyLabel, barKeys, type BarKey } from "./key-catalog";
import { closeSheet, keyMods, resetKeyMods, sheet } from "./ui";
import { isLight } from "./theme";

function haptic() {
  if (!settings().keyBarHaptics) return;
  try {
    Haptics.selection();
  } catch {
    // No haptics on this platform.
  }
}

interface KeyColors {
  bg: string;
  border: string;
  text: string;
}

function keyColors(terminalBg: string | undefined): KeyColors {
  if (isLight(terminalBg)) return { bg: "#0000000f", border: "#0000001c", text: "#111111" };
  return { bg: "#ffffff1f", border: "#ffffff2b", text: "#ffffff" };
}

/** One keycap; repeats while held when `repeat` is set. */
function Key(props: {
  label: string;
  active?: boolean;
  repeat?: boolean;
  wide?: boolean;
  colors: KeyColors;
  onPress: () => void;
  onHold?: () => void;
  testID?: string;
}) {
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
      class={`h-[36px] ${props.wide ? "min-w-[48px]" : "min-w-[36px]"} px-2 items-center justify-center rounded-[7px]`}
      style={{
        backgroundColor: props.active ? "#0a84ff" : props.colors.bg,
        borderWidth: 1,
        borderColor: props.active ? "#0a84ff" : props.colors.border,
      }}
      focusable={false}
      accessibilityLabel={props.label}
      role="button"
      onPressDown={() => {
        repeated = false;
        if (!props.repeat && !props.onHold) return;
        stop();
        delay = setTimeout(() => {
          repeated = true;
          if (props.onHold) props.onHold();
          else if (props.repeat) timer = setInterval(() => props.onPress(), 65);
        }, 360);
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
      activeStyle={{ opacity: 0.5 }}
    >
      <Text class="text-[14px] font-medium" style={{ color: props.active ? "#ffffff" : props.colors.text }}>
        {props.label}
      </Text>
    </View>
  );
}

type Dir = "up" | "down" | "left" | "right";
const ARROW: Record<Dir, string> = { up: "↑", down: "↓", left: "←", right: "→" };

/** The arrow joystick: hold and slide toward an arrow to send it, keep
 * holding to repeat; a quick flick sends one arrow. */
function Joystick(props: { colors: KeyColors; onDir: (d: Dir) => void }) {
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
    if (Math.hypot(dx, dy) < 10) {
      set(null);
      return;
    }
    set(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up");
  };
  return (
    <View
      testID="key-joystick"
      class="w-[52px] h-[36px] rounded-[7px] items-center justify-center"
      style={{ backgroundColor: props.colors.bg, borderWidth: 1, borderColor: props.colors.border }}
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
      <Text class="text-[14px] font-medium" style={{ color: dir() ? "#0a84ff" : props.colors.text }}>
        {dir() ? ARROW[dir()!] : "✛"}
      </Text>
    </View>
  );
}

export function KeyBar(props: { pane: number | null; terminalBg?: string }) {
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
  const press = (k: BarKey) => {
    haptic();
    if (k.id === "ctrl" || k.id === "alt") return toggle(k.id);
    if (keyMods().ctrl || keyMods().alt) resetKeyMods();
    if (k.key) return key(k.key);
    if (k.text != null) return text(k.text);
  };
  const openComposer = () => {
    haptic();
    if (props.pane != null) sheet.set({ kind: "composer", pane: props.pane });
  };
  // Swipe up on the bar opens the composer (Rex for iOS's gesture).
  const pan = PanResponder.create({
    onMoveShouldSetPanResponder: (_e: any, g: any) => g.dy < -12 && Math.abs(g.dy) > Math.abs(g.dx) * 1.4,
    onPanResponderRelease: (_e: any, g: any) => {
      if (g.dy < -34) openComposer();
    },
  });
  const colors = keyColors(props.terminalBg);
  const keys = computed(() => barKeys(settings().keyBarKeys));
  const showJoystick = computed(() => settings().keyBarJoystick && keys().some((k) => k.arrow));
  const symbols = () => settings().keyBarSymbols;
  return (
    <View testID="key-bar" {...pan.panHandlers} class="pt-1.5 pb-1.5">
      <Scroll horizontal scrollbar={false} keyboardShouldPersistTaps="handled" contentClass="flex-row items-center gap-1 px-2" class="min-h-[38px]">
        <Each of={keys()} key={(k: BarKey) => k.id}>
          {(k: any) => {
            const it = () => k();
            if (it().arrow && showJoystick()) {
              return (
                <If when={it().id === keys().find((x) => x.arrow)!.id}>
                  <Joystick colors={colors} onDir={(d) => { haptic(); key(d); }} />
                </If>
              );
            }
            return (
              <Key
                testID={`key-${it().id}`}
                label={barKeyLabel(it(), symbols())}
                colors={colors}
                active={it().id === "ctrl" ? keyMods().ctrl : it().id === "alt" ? keyMods().alt : false}
                repeat={!!it().repeat}
                onPress={() => press(it())}
              />
            );
          }}
        </Each>
        <Key testID="key-compose" label="Compose" wide colors={colors} onPress={openComposer} />
        <Key
          testID="key-keyboard"
          label="⌨"
          colors={colors}
          onPress={() => {
            haptic();
            Keyboard.dismiss();
          }}
        />
      </Scroll>
    </View>
  );
}
