// Remote Nex servers the phone connects to: the server runs on the
// computer (nexd), the app is its client. Hosts are kept in Storage; one is
// active at a time and the app reconnects to it when it opens.

import { Storage, signal } from "nsh";
import { Nex } from "nex-native";

export type HostKind = "nex" | "rex";

export interface Host {
  id: string;
  name: string;
  /** `nex` (a nexd server, with a token) or `rex` (a Rex server, over Tailscale). */
  kind?: HostKind;
  address: string;
  /** The nexd token; empty for a Rex host. */
  token: string;
  /** Milliseconds since the epoch of the last connection, or null. */
  lastConnectedAt: number | null;
}

export function hostKind(h: Host | undefined): HostKind {
  return h?.kind === "rex" ? "rex" : "nex";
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
      hosts.set(
        list
          .filter((h: any) => h && typeof h.address === "string")
          .map((h: any) => ({ ...h, token: typeof h.token === "string" ? h.token : "" })) as Host[],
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
  Storage.setItem(HOSTS_KEY, JSON.stringify(hosts())).catch(() => {});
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
  if (hostKind(h) === "rex") await Nex.connectRex(h.address);
  else await Nex.connectRemote(h.address, h.token);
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
  return h.name.trim() || h.address;
}

/** Reads a connect link or an `address token` pair:
 * `nex://<token>@<host>:<port>`, `nex://<host>:<port>/<token>`, or
 * `host:port token`. Returns null when `text` is none of them. */
export function parseConnectLink(text: string): { address: string; token: string; name?: string } | null {
  const s = text.trim();
  if (!s) return null;
  let m = /^nex:\/\/([^@\s]+)@([^/?#\s]+)(?:\/([^?#\s]*))?/i.exec(s);
  if (m) {
    const out: { address: string; token: string; name?: string } = {
      address: m[2],
      token: decodeURIComponent(m[1]),
    };
    if (m[3]) out.name = decodeURIComponent(m[3]);
    return out;
  }
  m = /^nex:\/\/([^/?#\s]+)\/([^?#\s]+)/i.exec(s);
  if (m) return { address: m[1], token: decodeURIComponent(m[2]) };
  m = /^([A-Za-z0-9_.\-[\]:]+:\d+)\s+([0-9a-fA-F]{16,}|[A-Za-z0-9_\-]{16,})$/.exec(s);
  if (m) return { address: m[1], token: m[2] };
  return null;
}

/** A Rex server's address: `https://host[:port][/path]`; no scheme means https. */
export function normalizeRexAddress(address: string): string {
  let a = address.trim().replace(/\/+$/, "");
  if (!a) return "";
  if (!/^https?:\/\//i.test(a)) a = `https://${a}`;
  return a;
}

/** An address as the socket takes it: a port is 7000 when none is given. */
export function normalizeAddress(address: string): string {
  let a = address.trim().replace(/^[a-z]+:\/\//i, "").replace(/\/.*$/, "");
  if (!a) return "";
  if (!/:\d+$/.test(a) && !a.startsWith("[")) a = `${a}:7000`;
  return a;
}
