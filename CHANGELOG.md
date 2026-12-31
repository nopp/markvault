# Changelog

All notable changes to MarkVault are documented in this file.

## [v0.5.2] - 2026-12-30

### Fixed
- **Terminal Popovers Z-Index / Stacking Context:** Portaled **Terminal Appearance (Fonts & Transparency)**, the `+ ▾` preset dropdown, and the terminal right-click context menu directly to `document.body` (`z-[100]`) so they always render cleanly above the terminal canvas when translucent backdrop-blur is active on the unified top bar.

## [v0.5.1] - 2026-12-30

### Fixed & Improved
- **Instant Startup — Eliminated Main-Thread UI Freezes:**
  - Moved all Rust Git & SSH subprocess commands (`git_status`, `git_sync`, `git_test_ssh`, `git_clone_vault`, `git_file_history`, `git_file_diff`, etc.) and the system font scanner (`list_monospace_fonts`, now cached with `OnceLock`) onto background worker threads (`tauri::async_runtime::spawn_blocking`) so the UI thread never blocks on startup or during Git sync.
  - Non-blocking parallel `git_status` check and deferred background font scanning on startup so Notes and Terminal open immediately.
- **Startup Git Sync Opt-In & Clear Sync Reminder:**
  - Kept **Sync automatically on startup** (`syncOnOpen`) disabled by default for instant launch, with clear controls in **Settings → Sync Schedule** and the **Git Sync** modal.
  - Added a clear, non-blocking **"Vault not synced yet"** startup reminder card (with 1-click **Sync Now** and **Auto-sync settings** buttons) plus an amber **Sync now** highlight in the StatusBar whenever a Git-connected vault has not been synced in the current session.

## [v0.5.0] - 2026-12-30

### Added
- **Integrated Multi-Tab Split Terminal (Desktop):**
  - Native Rust PTY backend (`portable-pty`) + `xterm.js` frontend with persistent session registry so splitting panes or switching modes never interrupts running shells or AI agents.
  - Three clean workspace modes: **Notes** (opaque), **Split (Notes + Terminal)** with a mouse-draggable divider, and full **Terminal** mode (`Cmd/Ctrl+\`` to toggle, `Cmd/Ctrl+Shift+\`` for Split), plus a **Default Startup View** setting under **Settings → Terminal** to launch directly into Terminal, Split, or Notes.
  - Top terminal tab bar with double-click rename, active pane count badges, and `+ ▾` quick-launch presets (**Shell in Active Vault**, **Shell in Home (~)**, **Claude Code**, **Codex CLI**), exporting `MARKVAULT_VAULT_PATH`.
  - Recursive **vertical (`Cmd+D`) and horizontal (`Cmd+Shift+D`) split panes** inside every tab with mouse-draggable resize dividers (double-click divider to reset 50/50), inline search (`Cmd+F`), clickable links, and clean keyboard shortcut isolation.
  - **Right-Click Context Menu & Create Note from Selection:** select any text in the terminal and right-click to **Create Note...** (auto-suggested title, choose destination folder or vault root, optional code-block wrap, Create or Create & Open) or 1-click **Quick Create Note**, alongside Copy, Paste, Split, Clear, and Fonts & Transparency.
  - **Real window transparency & native OS blur** (`transparent: true` + macOS Vibrancy / Windows Acrylic) controlled via a live opacity slider (`35%–100%`) and vibrancy toggle, keeping Notes mode opaque for readability.
  - **Visual Installed Font Picker & Themes:** searchable font picker scanning actually installed system monospace & Nerd Fonts (`ttf-parser`, with native `ui-monospace` SF Mono mapping on macOS) with live typeface preview, font size, line height, scrollback, cursor style, custom shell path, and 5 color themes (MarkVault Dark, Carbon, Tokyo Night, Catppuccin Mocha, Dracula).
  - Desktop-only (Tauri) by design so `markvault-server` web deployments remain hardened with zero remote shell exposure.
- **Unified Minimal UI Redesign:**
  - Single 40px unified top bar with macOS native Overlay titlebar (`titleBarStyle: "Overlay"`, `hiddenTitle: true`, draggable window region) and one single-source-of-truth `Notes | Split | Terminal` switcher.
  - Slim `44px` **Activity Rail** on the left with collapsible Sidebar (`Cmd/Ctrl+Shift+B`), Files/Search/Tags navigation, Hidden Notes, MCP indicator, Backup, Lock, and Settings — eliminating duplicated controls from the Sidebar header and StatusBar.

### Fixed
- **GitHub Pages Downloads Layout & Fresh Screenshots:** Fixed uneven 3-column download card widths caused by long unbroken `curl` URLs, and refreshed all landing-page screenshots (including a new **Integrated Terminal & Split** showcase tab).

## [v0.4.5] - 2026-12-28

### Added
- **Multiple Vaults & Per-Vault SSH Keys (`#2`):**
  - Persistent multi-vault registry (`vaults.json`) with quick switching from the Sidebar popover (`Ctrl/Cmd+Shift+V`), **Settings → Vaults**, or the Welcome Screen.
  - Dedicated SSH private key per vault (`GIT_SSH_COMMAND` + local `.git/config` `core.sshCommand` with `IdentitiesOnly=yes`), `~/.ssh` key auto-discovery (displaying key type and `.pub` comment), built-in **Test SSH** diagnostics, and direct **Clone Git Vault** modal.
  - Per-vault open tabs restoration, pinned notes, sync schedule settings, and dynamic window title.
- **Self-Hosted Headless Web Server (`markvault-server` & Docker) (`#1`):**
  - Extracted shared Rust core crate (`crates/markvault-core`) shared by the Tauri desktop app and the new standalone headless binary (`crates/markvault-server`, zero GTK/WebKit/X11 dependencies) with the built frontend (`dist/`) embedded directly inside the binary.
  - Full Web UI parity over HTTP (`POST /api/<command>`) with real-time **Server-Sent Events** (`GET /api/events`) for live MCP vault updates, plus browser-native `.mvbackup`/`.zip` download and upload restore.
  - Centralized `/mcp` Streamable HTTP endpoint (Bearer token auth + folder-scoped write rules) served alongside the web workspace.
  - Enforced **Argon2id** login with `HttpOnly; SameSite=Strict` session cookies whenever bound beyond `127.0.0.1`.
  - Added multi-stage/multi-arch `Dockerfile` (`amd64`/`arm64`), Linux `x86_64` & `arm64` server binaries in GitHub Releases, and `install.sh --server`.

## [v0.4.0] - 2026-12-23

### Added
- **1-Click AI Agent Setup (UI & CLI):**
  - Automatically detects and configures **Antigravity** (`~/.gemini/config/mcp_config.json` + `GEMINI.md`), **Claude Code** (`~/.claude.json` + `CLAUDE.md`), **Cursor** (`~/.cursor/mcp.json` + `.cursor/rules/markvault-memory.mdc` with `alwaysApply: true`), and **Claude Desktop** (`claude_desktop_config.json`) directly from **Settings → MCP (AI)** or via `markvault --setup-mcp all|antigravity|claude-code|cursor|claude-desktop`.
  - Safely merges into existing configs with automatic `.markvault.bak` backups, idempotent marker blocks (`<!-- markvault-mcp-memory:start/end -->`), and 1-click removal without touching any other MCP servers or user rules.
- **Automatic Persistent Memory Instructions & Copyable Memory Rule:**
  - Enriched MCP `initialize.instructions` so connected agents proactively consult prior notes and persist decisions/learnings in the configured memory folder (e.g. `AI-Memory/`) across every chat.
  - Added a dedicated **Memory Rule** tab under **Settings → MCP (AI) → Connect Your AI Client** for 1-click copy.
- **One-Line Terminal Installers:**
  - Published `install.sh` (macOS Universal `.dmg` + Gatekeeper `xattr` + `markvault` CLI symlink; Linux auto `.rpm`/`.deb` or `--appimage`) and `install.ps1` (Windows PowerShell) directly in GitHub Releases and on the product website.

## [v0.3.2] - 2026-12-23

### Added
- **Opt-In MCP Write Support for AI Project Memory (No Delete):**
  - Read-only remains the default; enable write access under **Settings → MCP (AI)** (or pass `--allow-write` / `MARKVAULT_MCP_ALLOW_WRITE=1` in stdio mode).
  - **4 safe write tools:** `create_note`, `append_to_note`, `update_note` (full content or targeted `find`/`replace`), and `create_folder`. Deletion is never exposed.
  - **Optional folder-level write scope:** restrict AI writes to specific folders (e.g. `AI-Memory, Projects`) via the UI or `--write-folders` in stdio mode.
  - **Live UI synchronization:** emits `mcp-vault-changed` Tauri events on HTTP writes to refresh the file tree, Git status, backlinks/tags, and clean open tabs in real time without overwriting unsaved local edits.
  - Updated StatusBar badge (`MCP R/W` when write access is active), auto-generated Stdio snippets, and the product landing page.

### Security
- Hidden encrypted notes (`.vault-secrets/vault.mvsec`), dotfiles (`.git`, `.env`), non-Markdown extensions, and symlinks escaping the vault root remain strictly blocked for both reads and writes.
- No delete or remove operation is exposed via MCP.

## [v0.3.1] - 2026-12-23

### Added
- **Built-in Read-Only MCP Server (Model Context Protocol):**
  - Local **Streamable HTTP** MCP server (`http://127.0.0.1:27124/mcp`, configurable port) with optional **Bearer token authentication**, token rotation, and `Host`/`Origin` DNS-rebinding protection.
  - Headless **stdio** transport (`MarkVault --mcp [--vault <path>]`) for AI clients like Claude Desktop even when the GUI window is closed.
  - **7 read-only MCP tools** (`readOnlyHint: true`): `list_notes`, `read_note`, `read_notes`, `search_notes`, `list_tags`, `find_backlinks`, and `get_vault_info`.
  - **MCP Resources & Prompts:** `markvault://note/{path}` resource listing/templates/reading with UTF-8 path support, plus `summarize_note` and `vault_briefing` prompts.
  - **Settings → MCP (AI) tab & StatusBar indicator:** toggle the server on/off, view request telemetry, manage port & Bearer token, and 1-click copy ready-to-paste client configs for HTTP JSON (Cursor, VS Code, Windsurf, Antigravity), Claude Code CLI, and Stdio (Claude Desktop).

### Security
- Strictly read-only MCP access; hidden encrypted notes (`.vault-secrets/vault.mvsec`), dotfiles (`.git`, `.env`), and symlinks escaping the vault root are always rejected.
- Embedded HTTP MCP server automatically pauses access while App Lock is active.

## [v0.3.0] - 2026-12-15

### Added
- Visual Note History & Diff modal (`Ctrl/Cmd+Shift+G`) with 1-click version restore.
- Pinned Notes in the sidebar and customizable Note Templates (`Ctrl/Cmd+Shift+N`).
- Side-by-side Split View (`Ctrl/Cmd+\`) and dedicated `#tags` explorer tab.
