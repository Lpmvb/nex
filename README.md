<p align="center"><img src="assets/icons/nex-icon-green-black.svg" alt="Nex" width="128"></p>

<h1 align="center">Nex</h1>

<p align="center">
  <b>A cross-platform terminal for macOS, Windows and Linux.</b><br>
  English · <a href="README.zh-CN.md">简体中文</a>
</p>

<table>
  <tr><td colspan="2"><img src="website/public/screenshot.webp" alt="Nex: sessions in the sidebar, and a tab split into three panes"></td></tr>
  <tr>
    <td width="50%"><img src="website/public/screenshot-toolbar.webp" alt="The tabs along the top of the window"></td>
    <td width="50%"><img src="website/public/screenshot-light.webp" alt="A light theme"></td>
  </tr>
</table>

Nex is an open-source clone of [Rex](https://www.superlogical.com/rex), built to try out what [NSH](https://nsh.dev) can
do.

## Install

macOS (Apple silicon) and Linux (x86_64):

```sh
curl -fsSL https://huacnlee.github.io/nex/install.sh | sh
```

Windows (x86_64), in PowerShell:

```powershell
irm https://huacnlee.github.io/nex/install.ps1 | iex
```

Nex then updates itself.

## Features

- **Your programs keep running** when you close the window. Open Nex again and they are where you left them.
- **Sessions, tabs and splits** to keep each project together.
- **Command Palette** for every action: type a few letters of its name.
- **Agent activity**: see which coding agents are working, waiting for you or done.
- **Themes**: built-in ones, a theme editor, and your Ghostty or iTerm2 themes.
- **Ghostty's terminal engine** inside.

## Shortcuts

| Action | macOS | Windows / Linux |
|---|---|---|
| Command Palette | ⇧⌘P | Ctrl+Shift+P |
| New tab | ⌘T | Ctrl+Shift+T |
| Split right / down | ⌘D / ⇧⌘D | Ctrl+Shift+D / Ctrl+Shift+E |
| Zoom pane | ⇧⌘Enter | Ctrl+Shift+Z |
| Change session | ⌘K | Ctrl+Shift+K |
| Find | ⌘F | Ctrl+Shift+F |

See and change all of them in Settings → Shortcuts, where you can also choose the [Omarchy](https://omarchy.org) keymap
(the default on Linux).

## Android

An Android build is a client of a remote Nex server: sessions and programs run in `nexd` on a computer, and the phone
shows them with touch interaction, following Rex for iOS:

- **Hosts**: a list of servers, an Add Host form (address and token, or a pasted connect link), and `nex://` links that
  open the app with the form filled in. Switching hosts is in the sessions sheet.
- **Sessions, tabs, panes**: sessions with filter and new-session, tabs with their activity marks, one pane at a time
  with a pane switcher (split, zoom, close, rename, move to a tab), touch scroll and long-press selection with
  Copy / Select All / Paste.
- **Key bar** over the keyboard: Esc, Tab, Ctrl and Alt (latched for the next key), arrows (or a joystick to drag),
  symbols a phone keyboard hides, a keyboard toggle, in the order Settings ▸ Keyboard puts them, with symbols or names
  and haptics.
- **Composer**: type a longer message in a sheet and insert or send it with Enter; Go to Directory and Insert Path
  browse the server's folders.
- **Tailscale** in Settings: the app joins your tailnet from inside itself (a userspace node, no system VPN), so a
  computer's tailnet address (`100.x.y.z`) works from any network; sign in with an auth key or the link the app shows,
  and add a tailnet device as a host from its list.
- **Rex servers**: Add Host has a server type for a Rex server too. Point it at the Rex server's tailnet address
  (`https://<computer>.<tailnet>.ts.net`, as Rex for Mac shows with its Tailscale on); its sessions, windows and
  blocks show as this app's sessions, tabs and panes, with the terminal, typing, splits, renames and directory
  browsing working through Rex's own API. No token: Rex admits devices signed in to your tailnet.
- **Command palette**, Themes (pick, Edit, Duplicate, Delete, Import), Settings (Interface, Themes, Terminal, Keyboard,
  Notifications, Hosts, Tailscale, Developer, About), Diagnostics (the network trace, in Developer mode), and system
  notifications from programs that ask (OSC 9 / 777), opening the pane they came from.

On the computer, start a server other devices can reach (its address and token are written to `server.json` and
`token` in `NEX_HOME`, or the default data directory):

```sh
cargo build --release --manifest-path crates/nexd/Cargo.toml
./crates/nexd/target/release/nexd --listen 0.0.0.0:7000
```

Build the APK (needs `nsh` 0.10, the Android SDK and NDK, a JDK for `apksigner`, and Zig 0.17 for libghostty-vt's
Android targets, which `vendor/ghostty-vt-sys` adds):

```sh
ZIG=/path/to/zig JAVA_HOME=/path/to/jdk nsh package App.tsx --target android --abi arm64-v8a
adb install -r .nsh/out/Nex.apk
```

In the app, **Add Host** and enter the server's address (`192.168.1.20:7000`) and token, or paste a connect link
`nex://<token>@<address>`.

## Privacy

Nex counts, anonymously, which of its screens are opened and a few actions such as splitting a pane, with its version and
your system's. It never sends what is in a terminal, nor names or paths. Turn it off in Settings → General → Share
anonymous usage.

## Uninstall

macOS and Linux:

```sh
curl -fsSL https://huacnlee.github.io/nex/install.sh | sh -s -- --uninstall
```

Windows:

```powershell
& ([scriptblock]::Create((irm https://huacnlee.github.io/nex/install.ps1))) -Uninstall
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Credits

[Native Shell](https://nsh.dev), [Ghostty](https://ghostty.org)'s libghostty-vt, [Lucide](https://lucide.dev) icons, and
the design of [Rex](https://www.superlogical.com/rex).

Nex is an independent project, not affiliated with, endorsed by or supported by Superlogical or the authors of Rex.
