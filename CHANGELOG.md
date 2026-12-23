# Changelog

All notable changes to MarkVault are documented in this file.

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
