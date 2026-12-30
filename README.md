<div align="center">
  <img src="assets/logo.png" alt="MarkVault Logo" width="128" height="128" />

  <h1>MarkVault</h1>

  <p>
    <strong>A fast, local-first Markdown notes, AI memory &amp; integrated terminal app with native Git sync</strong><br />
    Built with Tauri v2 (Rust), React, Tailwind CSS, CodeMirror 6, and xterm.js — fast, lightweight, and 100% under your control.
  </p>

  <p>
    <a href="https://nopp.github.io/markvault/"><strong>Website &amp; Downloads</strong></a>
    &nbsp;·&nbsp;
    <a href="https://github.com/nopp/markvault/releases/latest"><strong>Latest Release</strong></a>
  </p>

  <p>
    <img src="https://img.shields.io/badge/macOS-Universal%20(.dmg)-ea580c?style=flat-square&logo=apple&logoColor=white" alt="macOS Universal" />
    <img src="https://img.shields.io/badge/Linux-.rpm%20%7C%20.deb%20%7C%20.AppImage-f97316?style=flat-square&logo=linux&logoColor=white" alt="Linux" />
    <img src="https://img.shields.io/badge/Windows-.exe%20%7C%20.msi-fb923c?style=flat-square&logo=windows&logoColor=white" alt="Windows" />
    <img src="https://img.shields.io/badge/Self--Hosted-markvault--server%20%7C%20Docker-ea580c?style=flat-square&logo=docker&logoColor=white" alt="Self-Hosted Server & Docker" />
    <img src="https://img.shields.io/badge/Tauri-v2-26262b?style=flat-square&logo=tauri&logoColor=fb923c" alt="Tauri v2" />
    <img src="https://img.shields.io/badge/Sync-Native%20Git-26262b?style=flat-square&logo=git&logoColor=f97316" alt="Git Sync" />
    <img src="https://img.shields.io/badge/License-PolyForm%20Noncommercial%201.0.0-ea580c?style=flat-square" alt="PolyForm Noncommercial 1.0.0" />
  </p>
</div>

---

## Features

- **Integrated Multi-Tab Split Terminal (`Ctrl/Cmd+\``) — Desktop:** Keep Notes, AI Memory (MCP), and a full Warp/iTerm2-style terminal in one uncluttered window with a unified macOS overlay titlebar and slim Activity Rail. Switch cleanly between **Notes**, **Split (Notes + Terminal)**, and full **Terminal** mode (or set Terminal/Split as your **Default Startup View**) while PTY sessions stay alive in the background. Features top tabs (double-click to rename), quick presets (**Vault Shell**, **Home**, **Claude Code**, **Codex CLI**), recursive **vertical & horizontal split panes** with mouse-resizable dividers (double-click divider to reset 50/50), **right-click selection → Create Note** (choose a vault folder or 1-click Quick Create Note), **real window transparency & native blur** (macOS Vibrancy / Windows Acrylic) with a live opacity slider (`35%–100%`), searchable **installed monospace & Nerd Font picker** with live typeface preview, 5 color themes, inline search (`Cmd+F`), and custom shell support.
- **Multiple Vaults & Per-Vault SSH Keys (`Ctrl/Cmd+Shift+V`):** Register and switch seamlessly between multiple local or cloned Markdown vaults (e.g. Personal, Work, Client), each with its own open tabs, pinned notes, Git sync schedule, and dedicated SSH private key (`IdentitiesOnly=yes` + `~/.ssh` key auto-discovery + built-in SSH connection tester + direct Git repository cloning).
- **Self-Hosted Headless Web Server (`markvault-server` & Docker):** Run MarkVault without a desktop GUI (zero GTK/WebKit/X11 dependencies) as a single embedded Rust binary or Docker container (`amd64`/`arm64`) on a VPS, homelab, or Raspberry Pi — serving the full MarkVault Web UI, live SSE updates, browser backup download/upload, Argon2id `HttpOnly; SameSite=Strict` session authentication, and a centralized `/mcp` endpoint.
- **Local Markdown Vault:** Open any local folder on disk; create, rename, organize, and delete notes & folders as plain `.md` files.
- **Live Preview + Source + Reading Modes + Split View (`Ctrl/Cmd+\`):** Clean Live Preview (hides Markdown syntax off the active line, interactive task checkboxes, clickable wikilinks, `#tag` pills) with `Ctrl/Cmd+E` to cycle modes and side-by-side Split View to read or edit two notes simultaneously.
- **Pinned Notes & Templates (`Ctrl/Cmd+Shift+N`):** Pin frequently used notes to the top of the sidebar and create notes from built-in or custom `Templates/*.md` files with `{{title}}`, `{{date}}`, and `{{time}}` placeholders.
- **Tags (`#tag`) & Wikilinks + Backlinks:** Dedicated Tags tab in the sidebar showing every `#tag` across the vault, plus `[[Note|Alias]]` autocomplete, auto-creation, and a collapsible Backlinks bar.
- **Quick Switcher (`Ctrl/Cmd+O`):** Fuzzy-find or create notes from anywhere.
- **Full-Text Vault Search (`Ctrl/Cmd+Shift+F`):** Fast search executed in Rust with direct jump to the matched line.
- **Native Git Sync (`Ctrl/Cmd+Shift+S` / `Ctrl/Cmd+G`):**
  - Uses your local `git` CLI and SSH/token credentials — zero third-party cloud lock-in.
  - Initialize Git repo with a sensible `.gitignore` and configure your private GitHub remote directly from the UI.
  - Safe sync flow (`git add -A` → `git commit` → `git pull --rebase --autostash` → `git push`).
  - Visual **Note History & Diff** (`Ctrl/Cmd+Shift+G`) with colorized diffs, full commit snapshots, and 1-click version restore.
  - Scheduled automatic sync (`5 min`, `15 min`, `30 min`, or `1 hr`) & optional sync-on-open.
  - Clear conflict detection, direct jump to conflicted notes, plus Continue/Abort Rebase controls.
- **Backup & Restore:** Export your vault to a standard `.zip` archive or an **AES-256-GCM encrypted `.mvbackup`** file (password-derived via Argon2id), and restore safely into a new folder or current vault.
- **Optional App Lock:** Protect app access on startup and after inactivity with an Argon2id-hashed password (`Ctrl/Cmd+L` to lock immediately).
- **Hidden Encrypted Notes (`Ctrl/Cmd+Shift+H`):** Store sensitive notes in an AES-256-GCM + Argon2id encrypted vault (`.vault-secrets/vault.mvsec`) that stays hidden from the file tree & search, decrypts only in memory, and syncs safely as ciphertext via Git.
- **Built-in MCP Server (AI Integration & Project Memory):** Expose your vault to AI assistants (Antigravity, Claude Code, Cursor, Claude Desktop, VS Code, Windsurf) via the **Model Context Protocol** — both as a localhost Streamable HTTP server (`http://127.0.0.1:27124/mcp` with optional Bearer token auth, configurable under **Settings → MCP (AI)**) and as a headless stdio server (`markvault --mcp --vault /path/to/vault`). Includes **1-Click Agent Setup** (in Settings or via `markvault --setup-mcp antigravity|claude-code|cursor|claude-desktop|all`) that safely merges the MCP config and global memory rule (`GEMINI.md` / `CLAUDE.md` / `.cursor/rules/markvault-memory.mdc`) with automatic backups. Read-only by default (`list_notes`, `read_note`, `read_notes`, `search_notes`, `list_tags`, `find_backlinks`, `get_vault_info`, and `markvault://note/{path}` resources), with optional opt-in **write access (no delete)** (`create_note`, `append_to_note`, `update_note`, `create_folder`) and folder-level write restrictions (e.g. `AI-Memory, Projects`). Hidden/encrypted notes are always excluded and MCP pauses automatically when App Lock is active.

## Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl/Cmd + O` | Quick Switcher |
| `Ctrl/Cmd + Shift + B` | Collapse / expand Vault Sidebar |
| `Ctrl/Cmd + \`` | Toggle Integrated Terminal (`Shift+\`` for Split Notes + Terminal) |
| `Cmd + T` *(Terminal)* | Open new terminal tab (`Ctrl+Shift+T` on Win/Linux) |
| `Cmd + D` / `Cmd + Shift + D` *(Terminal)* | Split terminal pane vertically / horizontally |
| `Cmd + ]` / `Cmd + [` *(Terminal)* | Cycle focus across split terminal panes |
| `Cmd + F` / `Cmd + K` *(Terminal)* | Search in terminal / Clear terminal buffer |
| `Cmd + =` / `-` / `0` *(Terminal)* | Increase / decrease / reset terminal font size |
| `Ctrl/Cmd + Shift + V` | Switch Vaults |
| `Ctrl/Cmd + Shift + F` | Search across vault |
| `Ctrl/Cmd + E` | Cycle Live Preview / Reading / Source |
| `Ctrl/Cmd + S` | Save note |
| `Ctrl/Cmd + Shift + S` | Sync vault with Git |
| `Ctrl/Cmd + G` | Open Git Sync modal |
| `Ctrl/Cmd + Shift + G` | Open Note History & Visual Diff |
| `Ctrl/Cmd + \` | Toggle Split View (2 notes side by side) |
| `Ctrl/Cmd + Shift + N` | New note from Template |
| `Ctrl/Cmd + ,` | Open Settings (Sync Schedule, Backup/Restore, Security) |
| `Ctrl/Cmd + L` | Lock MarkVault (when App Lock is enabled) |
| `Ctrl/Cmd + Shift + H` | Open Hidden Encrypted Notes |
| `Ctrl/Cmd + N` | New note |
| `Ctrl/Cmd + W` | Close current tab |
| `Ctrl/Cmd + B` / `I` / `K` | Bold / Italic / Insert `[[wikilink]]` |

## Integrated Terminal (Desktop)

MarkVault Desktop includes a native PTY terminal (powered by Rust `portable-pty` + `xterm.js`) designed both for running CLI AI agents alongside your vault's AI Memory and as a daily multi-tab split terminal:

- **Three Uncluttered Workspace Modes + Default Startup View:** switch instantly between **Notes**, **Split (Notes + Terminal)** (with a mouse-draggable divider and collapsible sidebar via `Cmd/Ctrl + Shift + B`), and full **Terminal** via the unified top bar or `Cmd/Ctrl + \``. Configure **Settings → Terminal → Default Startup View** to launch directly into **Terminal**, **Split**, or **Notes**. All shells and running agents stay alive in the background whenever you switch views.
- **Top Tabs & Recursive Mouse-Resizable Splits:** open multiple tabs, rename any tab with a double-click, and split any pane vertically (`Cmd+D`) or horizontally (`Cmd+Shift+D`) as deep as you like — drag any divider with the mouse (double-click to reset 50/50) without resetting or interrupting running sessions.
- **Right-Click Selection → Create Note:** highlight any command output or AI response in the terminal and right-click to **Create Note...** (auto-suggested title, choose Vault Root / any existing folder / new folder, optional code block fence, Create or Create & Open) or **Quick Create Note** in 1 click.
- **Real Window Transparency & Native Blur:** adjust background opacity live (`35%–100%`) directly from the top bar popover or **Settings → Terminal**, with native OS frosted-glass blur (macOS Vibrancy / Windows Acrylic). Notes mode always stays crisp and opaque for comfortable reading.
- **Visual Installed Font Picker & Themes:** searchable font picker showing only monospace & Nerd Fonts actually installed on your system with live typeface preview (plus `SF Mono` via `ui-monospace` on macOS), font size, line height, scrollback, cursor style, custom shell path, and 5 color palettes (MarkVault Dark, Carbon, Tokyo Night, Catppuccin Mocha, Dracula).
- **AI Agent Presets:** launch **Claude Code (`claude`)**, **Codex CLI (`codex`)**, **Shell in Active Vault**, or **Shell in Home (~)** straight from the `+ ▾` tab menu with `MARKVAULT_VAULT_PATH` automatically exported.
- **Desktop-Only by Design:** intentionally excluded from `markvault-server` so self-hosted web deployments never expose a remote shell over HTTP.

## Built-in MCP Server & Persistent AI Memory

MarkVault includes a native **Model Context Protocol (MCP)** server written in Rust so AI coding agents and assistants can read — and optionally write — Markdown memory notes directly inside your local vault, with full Git version history and zero third-party cloud lock-in.

### 1-Click Agent Setup (Automatic Memory in Every Chat)

You don't need to remember to paste prompts in every conversation. Configure your agents once via **Settings → MCP (AI) → 1-Click Agent Setup**, or directly from your terminal:

```bash
# Configure all detected agents automatically (with write access scoped to AI-Memory/)
markvault --setup-mcp all --allow-write --write-folders AI-Memory

# Or target a specific agent:
markvault --setup-mcp antigravity --allow-write --write-folders AI-Memory
markvault --setup-mcp claude-code --allow-write --write-folders AI-Memory
markvault --setup-mcp cursor --allow-write --write-folders AI-Memory
markvault --setup-mcp claude-desktop
```

What 1-Click Agent Setup configures safely (creating a `.markvault.bak` backup before modifying existing files, preserving all other MCP servers/rules, and supporting 1-click removal):

| Agent | MCP Config File | Automatic Global Memory Rule |
| --- | --- | --- |
| **Antigravity** | `~/.gemini/config/mcp_config.json` | `~/.gemini/config/GEMINI.md` (managed marker block) |
| **Claude Code** | `~/.claude.json` | `~/.claude/CLAUDE.md` (managed marker block) |
| **Cursor** | `~/.cursor/mcp.json` | `~/.cursor/rules/markvault-memory.mdc` (`alwaysApply: true`) |
| **Claude Desktop** | OS `claude_desktop_config.json` | Proactive MCP `initialize.instructions` |

You can also copy the **Memory Rule**, **HTTP JSON**, **Claude Code CLI**, or **Stdio** snippets directly from **Settings → MCP (AI)**.

### Transports, Tools & Security Guardrails

- **Two local transports:**
  - **Streamable HTTP (`http://127.0.0.1:27124/mcp`):** runs inside MarkVault (localhost-only, optional Bearer token auth with rotation, `Host`/`Origin` DNS-rebinding protection, and live UI updates via `mcp-vault-changed` events).
  - **Headless Stdio (`markvault --mcp`):** works even when the MarkVault GUI window is closed (`--vault`, `--allow-write`, `--write-folders`).
- **7 Read-Only Tools (enabled by default) + Resources & Prompts:**
  - `list_notes`, `read_note`, `read_notes`, `search_notes`, `list_tags`, `find_backlinks`, `get_vault_info`
  - Resources: `markvault://note/{path}` (with UTF-8 support) · Prompts: `summarize_note`, `vault_briefing`
- **4 Opt-In Write Tools (disabled by default, NO delete):**
  - `create_note`, `append_to_note`, `update_note` (full replace or targeted `find`/`replace`), `create_folder`
  - Optional folder allowlist (e.g. `AI-Memory, Projects`) restricts AI writes to dedicated folders.
- **Strict privacy boundaries:**
  - Deletion (`delete`/`remove`) is **never** exposed via MCP.
  - Hidden encrypted notes (`.vault-secrets/vault.mvsec`), dotfiles (`.git`, `.env`), non-Markdown files, and symlinks escaping the vault root are always blocked.
  - Embedded HTTP MCP access pauses automatically while **App Lock** is active.

## Self-Hosted Headless Web Server (`markvault-server` & Docker)

Run MarkVault on any Linux VPS, homelab, Raspberry Pi (`x86_64` / `arm64`), or Docker host — with **zero GTK/WebKit/X11 dependencies** and **100% Web UI + MCP parity** from any desktop or mobile browser.

### Quick Install on Linux (`x86_64` & `arm64`)

```bash
curl -fsSL https://github.com/nopp/markvault/releases/latest/download/install.sh | sh -s -- --server
```

Run locally on loopback:
```bash
markvault-server --vault /data/vault --host 127.0.0.1 --port 8787
```

Run with multiple vaults and remote access (requires an Argon2id password whenever bound beyond `127.0.0.1`):
```bash
markvault-server \
  --vault /data/personal \
  --vault /data/work \
  --host 0.0.0.0 \
  --port 8787 \
  --password "your-strong-password" \
  --mcp-allow-write \
  --mcp-write-folders AI-Memory
```

### Docker (Multi-Arch `amd64` / `arm64`)

```bash
docker build -t markvault-server .

docker run -d \
  --name markvault \
  -p 8787:8787 \
  -v /path/to/your/vault:/data/vault \
  -v markvault-config:/data/config \
  -v ~/.ssh:/home/markvault/.ssh:ro \
  -e MARKVAULT_PASSWORD="your-strong-password" \
  -e MARKVAULT_MCP_TOKEN="mv_replace_with_random_token" \
  -e MARKVAULT_MCP_ALLOW_WRITE=1 \
  -e MARKVAULT_MCP_WRITE_FOLDERS="AI-Memory" \
  markvault-server
```

### Security & Remote Access Notes
- **Enforced Argon2id Session Auth:** Whenever bound beyond `127.0.0.1`, `markvault-server` requires a login password (`--password` / `MARKVAULT_PASSWORD`) and issues `HttpOnly; SameSite=Strict` session cookies (with `; Secure` automatically added behind HTTPS proxies sending `X-Forwarded-Proto: https`).
- **Centralized MCP Endpoint:** Available at `http://<host>:8787/mcp` with Bearer token auth, folder-scoped write rules, and live **Server-Sent Events** (`GET /api/events`) updating connected browsers in real time.
- **Recommended Exposure:** Place behind **Tailscale** or an HTTPS reverse proxy (**Caddy**, **Nginx**, or **Cloudflare Tunnel**) rather than exposing plain HTTP directly on the public internet.

## Download Installers

### Quick Install (One-Line)

**macOS & Linux:**
```bash
curl -fsSL https://github.com/nopp/markvault/releases/latest/download/install.sh | sh
```
- On macOS, installs `/Applications/MarkVault.app`, clears unsigned Gatekeeper quarantine attributes, and links the `markvault` CLI so `markvault --mcp` works directly.
- On Linux, installs the native `.rpm` (Fedora/RHEL) or `.deb` (Ubuntu/Debian) automatically, pass `--appimage` for a no-`sudo` desktop install to `~/.local/bin/markvault`, or pass `--server` (`... | sh -s -- --server`) to install the headless `markvault-server` binary (`x86_64` and `arm64`).

**Windows (PowerShell):**
```powershell
irm https://github.com/nopp/markvault/releases/latest/download/install.ps1 | iex
```

### Manual Downloads

Pre-built installers for **macOS (Universal `.dmg`)**, **Linux (`.rpm`, `.deb`, `.AppImage`)**, and **Windows (`.exe` NSIS & `.msi`)** are published on the [Releases](https://github.com/nopp/markvault/releases) page via [`.github/workflows/release.yml`](.github/workflows/release.yml).

> **macOS note (unsigned build):** On first launch of an unsigned `.dmg`, macOS Gatekeeper may warn about an unidentified developer. Run `xattr -cr /Applications/MarkVault.app` once (or right-click → Open).
>
> **Windows note (unsigned build):** On SmartScreen warning, click **More info → Run anyway**. Install [Git for Windows](https://git-scm.com/download/win) to enable Git sync.

## Development & Building from Source

### Toolchain (`mise`)
```bash
mise install
```

### Linux (Fedora)
```bash
sudo dnf install -y \
  gcc gcc-c++ pkgconf-pkg-config \
  webkit2gtk4.1-devel gtk3-devel openssl-devel \
  librsvg2-devel libsoup3-devel \
  libayatana-appindicator-gtk3-devel patchelf
```

### macOS
```bash
xcode-select --install
```

### Run & Build
```bash
# Install frontend dependencies
npm install

# Run full desktop app in dev mode (Tauri + Vite)
npm run tauri dev

# Build native installer/binary (.AppImage/.rpm/.deb on Linux, .app/.dmg on macOS)
npm run tauri build

# Run frontend tests & typecheck
npm test
npm run build

# Run Rust backend unit tests (core, desktop, and headless server)
cargo test --manifest-path src-tauri/Cargo.toml -p markvault-core
cargo test --manifest-path crates/markvault-server/Cargo.toml

# Build standalone headless server with embedded dist/
npm run build
cargo build --release --manifest-path crates/markvault-server/Cargo.toml
```

### Cutting a Release
```bash
git tag v0.1.2
git push origin v0.1.2
```
You can also trigger a build manually via **GitHub → Actions → Build & Release Installers → Run workflow**.

## License

MarkVault is licensed under the **[PolyForm Noncommercial License 1.0.0](LICENSE)**.

- You may use, modify, and redistribute MarkVault freely for **personal and noncommercial purposes**.
- **Attribution is required:** any distribution or derivative must preserve the license and the required notice below.
- **Commercial use and selling are prohibited** without separate permission from the author.

```text
Required Notice: Copyright (c) 2026 Carlos Augusto Malucelli — MarkVault (https://github.com/nopp/markvault)
```
