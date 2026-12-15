# MarkVault

An Obsidian-style Markdown desktop app for **macOS** and **Linux**, built with **Tauri v2 (Rust)**, **React**, **Tailwind CSS**, and **CodeMirror 6**, with native **Git sync** powered by your local `git` CLI and SSH/token credentials.

## Features

- **Local Markdown Vault:** Open any folder on disk; create, rename, organize, and delete notes & folders.
- **Live Preview + Source + Reading Modes:** Obsidian-like Live Preview (hides Markdown syntax off the active line, interactive task checkboxes, clickable wikilinks) with `Ctrl/Cmd+E` to cycle modes.
- **Wikilinks (`[[Note]]` / `[[Note|Alias]]`):** Autocomplete when typing `[[`, click to open, and auto-create missing notes.
- **Quick Switcher (`Ctrl/Cmd+O`):** Fuzzy-find or create notes from anywhere.
- **Full-Text Vault Search (`Ctrl/Cmd+Shift+F`):** Fast search executed in Rust with line jump.
- **Native Git Sync (`Ctrl/Cmd+Shift+S` / `Ctrl/Cmd+G`):**
  - Initialize Git repo with a sensible `.gitignore` and configure your GitHub remote.
  - Safe sync flow (`git add -A` → `git commit` → `git pull --rebase --autostash` → `git push`).
  - Periodic background auto-sync & optional sync-on-open.
  - Clear conflict detection, direct jump to conflicted notes, plus Continue/Abort Rebase controls.

## Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl/Cmd + O` | Quick Switcher |
| `Ctrl/Cmd + Shift + F` | Search across vault |
| `Ctrl/Cmd + E` | Cycle Live Preview / Reading / Source |
| `Ctrl/Cmd + S` | Save note |
| `Ctrl/Cmd + Shift + S` | Sync vault with Git |
| `Ctrl/Cmd + G` | Open Git Sync modal |
| `Ctrl/Cmd + N` | New note |
| `Ctrl/Cmd + W` | Close current tab |
| `Ctrl/Cmd + B` / `I` / `K` | Bold / Italic / Insert `[[wikilink]]` |

## Prerequisites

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
Install Xcode Command Line Tools:
```bash
xcode-select --install
```

## Development & Build

```bash
# Install frontend dependencies
npm install

# Run full desktop app in dev mode (Tauri + Vite)
npm run tauri dev

# Build native installer/binary (.AppImage/.rpm on Linux, .app/.dmg on macOS)
npm run tauri build

# Run frontend tests & typecheck
npm test
npm run build

# Run Rust backend unit tests
cd src-tauri && cargo test
```

## Automated Installers (GitHub Actions)

The workflow in [`.github/workflows/release.yml`](.github/workflows/release.yml) builds native installers for both platforms:

- **macOS (Apple Silicon + Intel):** Universal `.dmg`
- **Linux (x86_64):** `.rpm` (Fedora), `.deb` (Ubuntu/Debian), and `.AppImage`

Trigger it either:
1. **Automatically via a version tag** (creates a GitHub Release with all installers attached):
   ```bash
   git tag v0.1.0
   git push origin v0.1.0
   ```
2. **Manually** via **GitHub → Actions → Build & Release Installers → Run workflow** (download installers from the workflow artifacts).

> **macOS note (unsigned build):** On first launch of an unsigned `.dmg`, macOS Gatekeeper may warn about an unidentified developer. Run `xattr -cr /Applications/MarkVault.app` once (or right-click → Open).
