// The app's own Tailscale node (Android, native side in
// ext/nex-native/src/tailscale.rs): it joins the tailnet from this process,
// so tailnet addresses (100.64.0.0/10) are reachable without a system VPN.

import { signal } from "nsh";
import { Nex } from "nex-native";
import { settings } from "../state/settings";

export interface TailscalePeer {
  name: string;
  ip: string;
  exitNode: boolean;
}

export interface TailscaleStatus {
  /** `stopped`, `starting`, `needsLogin`, `running` or `error`. */
  state: "stopped" | "starting" | "needsLogin" | "running" | "error";
  /** This device's tailnet address once running. */
  ip?: string | null;
  /** Where to sign in while waiting for authorization. */
  loginUrl?: string | null;
  error?: string | null;
  hostname?: string | null;
  peers?: TailscalePeer[];
}

const STOPPED: TailscaleStatus = { state: "stopped", peers: [] };

/** The node's last known state. */
export const tailscale = signal<TailscaleStatus>(STOPPED);

/** Reads the native node's state. */
export function readTailscale(): TailscaleStatus {
  try {
    const raw = Nex.tailscaleStatus();
    const s = JSON.parse(raw) as TailscaleStatus;
    return { ...s, peers: s.peers ?? [] };
  } catch {
    return STOPPED;
  }
}

/** Copies the native node's state into the signal. */
export function refreshTailscale() {
  tailscale.set(readTailscale());
}

/** Starts (or restarts) the node with the settings' device name and auth key. */
export async function startTailscale(): Promise<void> {
  try {
    await Nex.tailscaleStart(settings().tailscaleHostname, settings().tailscaleAuthKey);
  } catch (e: any) {
    tailscale.set({ state: "error", error: String(e?.message ?? e), peers: [] });
    return;
  }
  refreshTailscale();
}

/** Stops the node. */
export function stopTailscale() {
  Nex.tailscaleStop();
  refreshTailscale();
}

/** Whether the settings want the node running. */
export function tailscaleWanted(): boolean {
  return settings().tailscaleEnabled;
}

let watching = false;

/** Polls the node's state and starts it on launch when it is switched on. */
export function watchTailscale() {
  if (watching) return;
  watching = true;
  let started = false;
  const tick = () => {
    refreshTailscale();
    // Start once after launch (not while it waits for sign-in or shows an error).
    if (!started && tailscaleWanted() && tailscale().state === "stopped") {
      started = true;
      void startTailscale();
    }
  };
  tick();
  setInterval(tick, 700);
}

/** Whether `address` (`host:port`) is on the tailnet's address range. */
export function isTailnetAddress(address: string): boolean {
  const host = address.trim().slice(0, address.lastIndexOf(":"));
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return a === 100 && (b & 0xc0) === 64;
}
