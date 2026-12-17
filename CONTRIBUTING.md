# Contributing to Nex

Nex is a TSX app on [NSH](https://nsh.dev) with Rust of its own: a session server and a libghostty terminal view.

## Layout

```text
App.tsx                 the app root: windows, shortcuts, overlays
src/ui/                 the design system: tokens, icons, buttons, controls, forms, popover chrome, marks, dialogs
src/nex/                the session server's model and typed requests (TSX side)
src/state/              settings, themes, commands (every action and its shortcut), closing rules, notices
src/workspace/          toolbar (session pill, tabs), panes placed from the layout, titles
src/overlays/           command palette and its pages, session switcher, activity, find bar, notices
src/settings/           the Settings window and its pages, the theme editor
src/onboarding/         first-run onboarding
src/diagnostics/        the Diagnostics window (Developer mode): the terminal traffic trace
ext/nex-native/         the app's Rust (nshm): the connection, NexTerminal (the libghostty terminal view), stats
src/mobile/             the Android app: hosts, workspace, key bar, sheets, settings
vendor/                 ghostty-vt and ghostty-vt-sys with Android Zig targets
crates/nex-core/        protocol, libghostty emulator wrapper, split layouts, the session server, the client
crates/nexd/            the session server as its own process
website/                the website, and the address the installers are served from
docs/design/            Rex's design, measured from its screenshots
docs/DESIGN.md          the design system and motion inventory
docs/performance.md     benchmarks and how to rerun them
```

## How it works

- **Session server** (`nex-core::server`). It runs inside the app, or as `nexd` when installed, so programs outlive
  the window. Each pane is a program in a pseudo-terminal (ConPTY on Windows) with an emulator thread owning its
  libghostty terminal: it answers the program's queries, records title, directory (OSC 7), prompts (OSC 133),
  notifications (OSC 9/777), progress (OSC 9;4) and activity (OSC 7501), and streams output to the app. Attaching
  sends a libghostty snapshot ordered before the live stream, so every byte arrives once.
- **Terminal view** (`ext/nex-native`). Output feeds a libghostty terminal on the engine thread; at most once per
  display frame its render state says which rows changed, and only those rows' canvases are drawn again. Text is
  placed by cell; box drawing is drawn as shapes. Keys, mouse and paste are encoded by libghostty; selection uses
  its gestures and search its incremental search. Terminal bytes never reach JavaScript.
- **Interface** (TSX). Built only from `src/ui` and the theme tokens in `theme.json`; see `docs/DESIGN.md`.

## Commands

```sh
nsh check                    # cargo check + TypeScript
nsh run                      # the app (Win32 on Windows)
scripts/demo.sh              # demo mode for recording (scripts/demo.ps1 on Windows), see below
NEX_HOME=$TMP/nex NEX_NO_DAEMON=1 nsh test        # headless behavior tests, isolated from your own sessions
nsh test tests/visual.test.tsx --target windows   # screenshots of the real window
cd crates/nex-core && cargo test                  # core: protocol, emulator, layout, server
cd ext/nex-native && cargo test                   # terminal view: paint, keys
cd crates/nexd && cargo build --release           # the session server; put nexd beside the app or on PATH
```

Demo mode (`scripts/demo.sh`, `scripts/demo.ps1`) builds `crates/nex-demo` and starts Nex with `NEX_DEMO` naming it,
on a throwaway `NEX_HOME` and server: three sessions of scripted work around NSH (an agent working on it beside an
introduction to it and its example app hot reloading, packaging for six platforms, git), an agent waiting for a
permission (Enter answers it), a deploy. Nothing of your own sessions, paths or host name shows.

Environment: `NEX_HOME` (where the server writes its endpoint), `NEX_NO_DAEMON` (never start `nexd`),
`NEX_SHELL` (the shell new panes start), `NEX_SERVER_BIN` (where `nexd` is).

On Windows MSVC, libghostty-vt's prebuilt library links with `rust-lld` (`.cargo/config.toml`); no Zig is needed.

On Windows, Nex runs shells through the current ConPTY (Microsoft's `conpty.dll` and `OpenConsole.exe`), not the one
Windows ships, which mangles a prompt's OSC 133 marks (Nushell then scrolls the screen a line per key typed).
`scripts/fetch-conpty.sh <dir>` puts it beside a program: the release does it for `Nex.exe`; do it once for the
development host (`.nsh/rust/target/debug`) and beside `nexd.exe` when you install it.

## Android

The Android app (`src/mobile`, chosen when `platform.os === "android"`) is a client of a remote `nexd`: `nex-native`
connects to an address and token instead of a local server, and the phone UI follows Rex for iOS (hosts, sessions,
tabs, one pane at a time with a pane switcher, touch scroll and selection, the key bar, sheets, settings). The key
bar's keys live in `src/mobile/key-catalog.ts` and are arranged in Settings ▸ Keyboard; `src/mobile/sheets-extra.tsx`
holds the directory browser, the composer and a theme's actions; `MobileThemesPage.tsx` and `MobileDiagnostics.tsx`
are the phone's Themes and Diagnostics; `nsh.json`'s `"schemes": ["nex"]` makes `nex://<token>@<host>:<port>` links
open the Add Host form. System notifications (`src/state/notify.ts`) name each notification `nex:pane:<id>:<kind>` so
a press opens its pane. Tailscale is the app's own node (`ext/nex-native/src/tailscale.rs`, Android-only dependency on
`geiserx_tailscale`, the Rust port of Go's `tsnet`): a worker thread runs it, `Nex.tailscaleStart/Stop/Status` drive it
from `src/mobile/tailscale.ts`, and `store.rs` sends a connection to a tailnet address (`100.64.0.0/10`) or a
`*.ts.net` name through a local forwarding listener when the node runs. The node honors a tailnet's own DERP server
(`insecure-derp`, for a self-signed derper); `vendor/geiserx_ts_control` is a copy of the crate that also names such a
server by its IP when its DERP map entry has no host name, wired in with `.cargo/config.toml`'s `paths` override.

A **Rex server** is a second kind of host (Android): `crates/rex-client` speaks Rex's own API — the control WebSocket
(`/api/control`, `rex.control.v1`, JSON hello/request/event) and a block's terminal data stream (`/api/data`,
`rex.data.terminal.v1`: a Ghostty snapshot then the program's output, with `rex1` APC resize/theme/exit messages
filtered out). `adapter.rs` in that crate presents a Rex server as a Nex server: Rex sessions, windows and blocks
become `Model` sessions, tabs and panes, terminal streams become `Snapshot` + `Output`, and the app's requests become
Rex method calls (`session.bootstrap`, `session.new_split`, `terminal.write`, …). `ext/nex-native/src/rex_host.rs`
connects it (tailnet hosts through the embedded Tailscale node) and `store.rs` keeps either a Nex or a Rex link.
Hosts carry `kind: "nex" | "rex"`; `src/mobile/HostsPage.tsx` has the server type picker.

Builds need `nsh` 0.10, the Android SDK/NDK, a JDK (`JAVA_HOME` for `apksigner`) and Zig 0.17 (`ZIG`), and only the
arm64 ABI unless the other Rust targets are installed:

```sh
ZIG=... JAVA_HOME=... nsh package App.tsx --target android --abi arm64-v8a
```

`crates/nexd` keeps its token in `NEX_HOME/token` (and `server.json`), so a phone's saved host reconnects after the
server restarts.

## Releases

A tag `vX.Y.Z` builds the packages and publishes the release (`.github/workflows/release.yml`), with the updater's
manifest: `latest.json`, signed with the key whose public half is `nsh.json`'s `updater.publicKey`. Installed apps
check it at `releases/latest/download/latest.json` and refuse an unsigned or altered one. The secret half is the
repository secret `NEX_UPDATE_KEY` (the text of `nsh keygen`'s `.secret` file); keep a copy offline: a new key means
installed apps stop updating until they are reinstalled.

## Website

`website/` is https://huacnlee.github.io/nex/ (Astro, with [Bun](https://bun.sh)): `bun install`, then `bun run dev`,
`bun run build` and `bun run test`. `.github/workflows/website.yml` publishes it from `main`. It serves the repository's
own `install.sh` and `install.ps1`.

## Rules

- Build interfaces from `src/ui`; a missing look becomes a `ui` variant first. File names in `src/ui` are lowercase.
- Colours come from theme tokens; never raw hex in presentation code (a theme's own colours are data).
- Show only what works: no controls that do nothing.
- Every action is a command in `src/state/commands.ts`, with a shortcut where Rex has one, and in the palette.
- Don't copy code from other Rex clients; Rex's screenshots and the specs in `docs/design` are the reference.

## Pull requests

Every change goes through a topic branch and a pull request, releases and CI fixes included. Never push to `main`
directly or bypass the required checks.

Submit **one pull request that does one thing**: it is easier to review and faster to merge. A refactor needed to
fix a fault at its root is part of that one thing (reproduce the defect, trace the faulty state to its origin,
migrate the callers and remove the paths it made obsolete); unrelated refactors, clean-up and formatting are not.
Don't paper over a fault with retries, swallowed errors or guards you can't explain.

AI-assisted contributions are welcome, including pull requests whose code was entirely generated. What matters is
that the change is needed, follows the existing patterns and the rules above, and is tested; the contributor is
responsible for the result. Before opening one:

- The problem is real and the change is necessary.
- It is tested at the layer that owns the behavior: `nsh test` for the interface (`tests/`, `App.test.tsx`),
  `cargo test` for `crates/nex-core` and `ext/nex-native`.
- A visible change has before / after screenshots of the real window (`--target windows` or `macos`), and, where it
  follows Rex's design, the screenshot in `docs/screenshots` it was measured against.
- `CHANGELOG.md` says what changed for someone using Nex.

The description follows `.github/pull_request_template.md`. A change to the session server's protocol
(`crates/nex-core/src/proto.rs`) says so: new requests are appended at the end of `Request` (postcard numbers them by
position), and a running `nexd` must be restarted for the app to use them.

## Commits and pull request titles

Commit subjects and pull request titles name the area first, then say what changed as an imperative sentence:

```
<area>: <What the change does>
```

- The area is the part of Nex the change is mostly about, in lower case: `panes`, `sidebar`, `toolbar`, `palette`,
  `settings`, `onboarding`, `keymap` (commands and shortcuts), `theme` (tokens and colours), `ui` (the design
  system in `src/ui`), `terminal` (`ext/nex-native`), `server` (`crates/nex-core`, `nexd`), `windows`, `macos`,
  `update`, `docs`, `ci`. Name one area only: when a change spans several, name the part it is mostly about.
- The sentence starts with a capital letter, uses the imperative mood, has no trailing period and fits in about 72
  characters with its area. It says what the change does for someone using Nex, not which files moved:
  `panes: Dock a pane dragged onto another's edge`, not `panes: Update Panes.tsx`.
- No conventional prefixes (`fix:`, `feat:`, `chore:`). Pull requests are squash merged and GitHub appends their
  number: `sidebar: Resize by dragging its edge (#12)`.
- The body (optional for small changes) explains why, wrapped at 72 columns: the problem, the approach and what it
  costs.

Examples:

```
panes: Dock a pane dragged onto another's edge, or swap with its middle
sidebar: Slide open and closed, and resize by dragging its edge
keymap: Show Super in Omarchy's shortcuts whatever key stands in for it
terminal: Drag the pane when Super is held instead of selecting text
server: Add DockPane to move a pane beside another
windows: Toggle full screen with the window's own mode
```
