// The Rex servers this phone connects to: the app is a client of a Rex
// server running on a computer. Hosts are kept in Storage; one is active at
// a time and the app reconnects to it when it opens.

import { Storage, signal } from "nsh";
import { Nex } from "nex-native";

export interface Host {
  id: string;
  /** A name the person gave it; empty: the address is shown. */
  name: string;
  /** Its address, `https://host[:port]` (a tailnet name or an IP). */
  address: string;
  /** Milliseconds since the epoch of the last connection, or null. */
  lastConnectedAt: number | null;
}

const HOSTS_KEY = "nex.hosts.v1";
const ACTIVE_KEY = "nex.activeHost.v1";

/** Saved hosts, in the order they were added. */
export const hosts = signal<Host[]>([]);
/** The host the app connects to (the last one connected). */
export const activeHostId = signal<string | null>(null);
export const hostsLoaded = signal(false);

export function hostById(id: string | null | undefined): Host | undefined {
  return id == null ? undefined : hosts().find((h) => h.id === id);
}

export const activeHost = () => hostById(activeHostId());

export async function loadHosts(): Promise<void> {
  try {
    const raw = await Storage.getItem(HOSTS_KEY);
    const list = raw ? JSON.parse(raw) : [];
    if (Array.isArray(list)) {
      // Keep only Rex hosts (the Rex-only app dropped Nex server hosts).
      hosts.set(
        list
          .filter((h: any) => {
            if (!h || typeof h.address !== "string") return false;
            if (h.kind === "rex") return true;
            if (h.kind === "nex") return false;
            // Hosts saved before the server-type field: Rex hosts used https.
            return /^https:\/\//i.test(h.address) && !/:7391\/?$/i.test(h.address);
          })
          .map((h: any) => ({
            id: typeof h.id === "string" ? h.id : newHostId(),
            name: typeof h.name === "string" ? h.name : "",
            address: normalizeRexAddress(String(h.address)),
            lastConnectedAt: typeof h.lastConnectedAt === "number" ? h.lastConnectedAt : null,
          })),
      );
    }
  } catch {
    // A damaged file keeps no hosts.
  }
  try {
    const active = await Storage.getItem(ACTIVE_KEY);
    if (active) activeHostId.set(active);
  } catch {
    // None chosen yet.
  }
  hostsLoaded.set(true);
}

function persistHosts() {
  Storage.setItem(HOSTS_KEY, JSON.stringify(hosts().map((h) => ({ ...h, kind: "rex" })))).catch(() => {});
}

function persistActive() {
  Storage.setItem(ACTIVE_KEY, activeHostId() ?? "").catch(() => {});
}

export function newHostId(): string {
  return Math.random().toString(36).slice(2, 10);
}

/** Adds `host` or saves the changes of one with its id. */
export function saveHost(host: Host) {
  const all = hosts();
  hosts.set(all.some((h) => h.id === host.id) ? all.map((h) => (h.id === host.id ? host : h)) : [...all, host]);
  persistHosts();
}

/** Forgets a host; disconnects when it was the active one. */
export function removeHost(id: string) {
  hosts.set(hosts().filter((h) => h.id !== id));
  persistHosts();
  if (activeHostId() === id) {
    activeHostId.set(null);
    persistActive();
    Nex.disconnect();
  }
}

/** Makes `id` the active host and connects to it. */
export async function connectHost(id: string): Promise<void> {
  const h = hostById(id);
  if (!h) return;
  activeHostId.set(id);
  persistActive();
  saveHost({ ...h, lastConnectedAt: Date.now() });
  await Nex.connectRex(h.address);
}

/** Connects to the active host again. */
export async function reconnectHost(): Promise<void> {
  const id = activeHostId();
  if (id) await connectHost(id);
}

export function disconnectHost() {
  Nex.disconnect();
}

/** A host's display name: its given name, else its address. */
export function hostLabel(h: Host | undefined): string {
  if (!h) return "";
  return h.name.trim() || h.address.replace(/^https?:\/\//, "").replace(/\/+$/, "");
}

/** A Rex server's address: `https://host[:port][/path]`; no scheme means https. */
export function normalizeRexAddress(address: string): string {
  let a = address.trim().replace(/\/+$/, "");
  if (!a) return "";
  if (!/^https?:\/\//i.test(a)) a = `https://${a}`;
  return a;
}

/** A `rex://pair?...` link: its advertised server host (`n`), or the whole
 * link when it isn't one. */
export function parsePairLink(text: string): { address: string; name?: string } | null {
  const s = text.trim();
  if (!/^rex:\/\/pair/i.test(s)) return null;
  return { address: "", name: undefined };
}
