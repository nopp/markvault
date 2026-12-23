# MarkVault Backlog

Ideas and planned enhancements for future releases. Track detailed discussions and progress in [GitHub Issues](https://github.com/nopp/markvault/issues).

## Planned / Exploring

### Self-Hosted Headless Web Server (`markvault-server`)
- **Tracking:** GitHub Issue `#1`
- **Goal:** Run MarkVault without the desktop GUI (no GTK/WebKit/X11) as a single headless Rust binary or Docker container, serving the full MarkVault web UI and MCP endpoint over HTTP/HTTPS (great for homelabs, Raspberry Pi, VPS, Tailscale, and mobile browser access).
- **Key pieces:**
  - Extract shared Rust core crate (`vault`, `search`, `git`, `backup`, `secrets`, `security`, `mcp`) shared by the Tauri desktop app and `markvault-server`.
  - Embed the Vite frontend bundle (`dist/`) inside `markvault-server` and add an HTTP API transport fallback in `src/lib/api.ts` (+ SSE for live MCP updates).
  - Replace OS file dialogs with CLI/env vault configuration and browser upload/download for `.mvbackup`/`.zip` backup & restore.
  - Require Argon2id session authentication (`HttpOnly` cookie) when exposed beyond `127.0.0.1`.
  - Publish `Dockerfile` (multi-arch `amd64`/`arm64`), release binaries, and `install.sh --server` support.
