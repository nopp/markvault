#!/bin/sh
# MarkVault one-line installer for macOS and Linux
# Usage:
#   curl -fsSL https://github.com/nopp/markvault/releases/latest/download/install.sh | sh
#   curl -fsSL https://github.com/nopp/markvault/releases/latest/download/install.sh | sh -s -- --server
#   curl -fsSL https://github.com/nopp/markvault/releases/latest/download/install.sh | sh -s -- --appimage
#   curl -fsSL https://github.com/nopp/markvault/releases/latest/download/install.sh | sh -s -- --version v0.4.5

set -eu

REPO="nopp/markvault"
VERSION="${MARKVAULT_VERSION:-}"
FORMAT="${MARKVAULT_FORMAT:-auto}"
BIN_DIR="${MARKVAULT_BIN_DIR:-}"

say() {
  printf '%s\n' "$*"
}

info() {
  printf '\033[1;33m==>\033[0m %s\n' "$*"
}

ok() {
  printf '\033[1;32m✓\033[0m %s\n' "$*"
}

err() {
  printf '\033[1;31merror:\033[0m %s\n' "$*" >&2
  exit 1
}

need_cmd() {
  command -v "$1" >/dev/null 2>&1 || err "Required command '$1' not found. Please install it first."
}

usage() {
  cat <<'EOF'
MarkVault Installer (macOS & Linux)

Usage:
  curl -fsSL https://github.com/nopp/markvault/releases/latest/download/install.sh | sh
  curl -fsSL https://github.com/nopp/markvault/releases/latest/download/install.sh | sh -s -- [OPTIONS]

Options:
  --version <tag>   Install a specific release tag (e.g. v0.4.5). Defaults to latest.
  --server          (Linux x86_64/arm64) Install headless self-hosted markvault-server binary.
  --appimage        (Linux) Install universal AppImage to ~/.local/bin/markvault (no sudo).
  --rpm             (Linux) Install native .rpm package (Fedora / RHEL).
  --deb             (Linux) Install native .deb package (Ubuntu / Debian).
  -h, --help        Show this help message.

Environment variables:
  MARKVAULT_VERSION  Release tag to install (e.g. v0.4.5)
  MARKVAULT_FORMAT   auto | server | appimage | rpm | deb
  MARKVAULT_BIN_DIR  Directory for CLI binary/symlink (default: ~/.local/bin or /usr/local/bin)
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --version)
      [ "$#" -ge 2 ] || err "--version requires an argument (e.g. v0.3.2)"
      VERSION="$2"
      shift 2
      ;;
    --version=*)
      VERSION="${1#--version=}"
      shift
      ;;
    --server)
      FORMAT="server"
      shift
      ;;
    --appimage)
      FORMAT="appimage"
      shift
      ;;
    --rpm)
      FORMAT="rpm"
      shift
      ;;
    --deb)
      FORMAT="deb"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      err "Unknown option: $1 (use --help for usage)"
      ;;
  esac
done

need_cmd curl

resolve_latest_tag() {
  # Follow the GitHub latest release redirect to avoid GitHub REST API rate limits.
  effective_url=$(curl -fsSLI -o /dev/null -w '%{url_effective}' "https://github.com/${REPO}/releases/latest")
  tag=$(printf '%s' "$effective_url" | sed 's|.*/tag/||')
  if [ -z "$tag" ] || [ "$tag" = "$effective_url" ]; then
    # Fallback to GitHub API if redirect parsing failed
    tag=$(curl -fsSL "https://api.github.com/repos/${REPO}/releases/latest" \
      | sed -n 's/.*"tag_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' \
      | head -n 1)
  fi
  [ -n "$tag" ] || err "Could not determine latest MarkVault release tag."
  printf '%s' "$tag"
}

if [ -z "$VERSION" ]; then
  info "Resolving latest MarkVault release..."
  TAG=$(resolve_latest_tag)
else
  case "$VERSION" in
    v*) TAG="$VERSION" ;;
    *)  TAG="v${VERSION}" ;;
  esac
fi

VER="${TAG#v}"
BASE_URL="https://github.com/${REPO}/releases/download/${TAG}"
OS=$(uname -s)
ARCH=$(uname -m)

TMP_DIR=$(mktemp -d 2>/dev/null || mktemp -d -t markvault-install)
MOUNT_DIR=""

cleanup() {
  if [ -n "$MOUNT_DIR" ] && [ -d "$MOUNT_DIR" ]; then
    hdiutil detach "$MOUNT_DIR" -quiet >/dev/null 2>&1 || true
  fi
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT INT TERM

install_macos() {
  need_cmd hdiutil
  DMG_NAME="MarkVault_${VER}_universal.dmg"
  DMG_PATH="${TMP_DIR}/${DMG_NAME}"

  info "Downloading MarkVault ${TAG} for macOS (Universal)..."
  curl -fL --progress-bar "${BASE_URL}/${DMG_NAME}" -o "$DMG_PATH" \
    || err "Failed to download ${BASE_URL}/${DMG_NAME}"

  MOUNT_DIR="${TMP_DIR}/mnt"
  mkdir -p "$MOUNT_DIR"
  info "Mounting ${DMG_NAME}..."
  hdiutil attach -nobrowse -quiet -mountpoint "$MOUNT_DIR" "$DMG_PATH"

  SRC_APP="${MOUNT_DIR}/MarkVault.app"
  [ -d "$SRC_APP" ] || err "MarkVault.app not found inside DMG."

  if [ -w "/Applications" ]; then
    TARGET_DIR="/Applications"
  else
    TARGET_DIR="${HOME}/Applications"
    mkdir -p "$TARGET_DIR"
  fi

  DEST_APP="${TARGET_DIR}/MarkVault.app"
  info "Installing to ${DEST_APP}..."
  rm -rf "$DEST_APP"
  cp -R "$SRC_APP" "$DEST_APP"

  # Clear quarantine attributes on unsigned release builds so Gatekeeper doesn't block launch.
  xattr -cr "$DEST_APP" >/dev/null 2>&1 || true

  # Create a CLI symlink so `markvault --mcp` works directly from terminal & MCP clients.
  if [ -z "$BIN_DIR" ]; then
    if [ -d "/usr/local/bin" ] && [ -w "/usr/local/bin" ]; then
      BIN_DIR="/usr/local/bin"
    else
      BIN_DIR="${HOME}/.local/bin"
    fi
  fi
  mkdir -p "$BIN_DIR"
  ln -sf "${DEST_APP}/Contents/MacOS/MarkVault" "${BIN_DIR}/markvault"

  ok "MarkVault ${TAG} installed to ${DEST_APP}"
  ok "CLI & MCP binary linked at ${BIN_DIR}/markvault"
  case ":${PATH}:" in
    *":${BIN_DIR}:"*) ;;
    *)
      say ""
      say "Tip: add ${BIN_DIR} to your PATH to run 'markvault --mcp' directly:"
      say "  export PATH=\"${BIN_DIR}:\$PATH\""
      ;;
  esac
}

run_elevated() {
  if [ "$(id -u)" -eq 0 ]; then
    "$@"
  elif command -v sudo >/dev/null 2>&1; then
    sudo "$@"
  else
    err "Root privileges or 'sudo' required for system package installation. Re-run with '--appimage' for a user-local install."
  fi
}

install_linux_appimage() {
  APPIMAGE_NAME="MarkVault_${VER}_amd64.AppImage"
  TARGET_BIN_DIR="${BIN_DIR:-${HOME}/.local/bin}"
  mkdir -p "$TARGET_BIN_DIR"
  DEST_BIN="${TARGET_BIN_DIR}/markvault"

  info "Downloading MarkVault ${TAG} AppImage..."
  curl -fL --progress-bar "${BASE_URL}/${APPIMAGE_NAME}" -o "${TMP_DIR}/${APPIMAGE_NAME}" \
    || err "Failed to download ${BASE_URL}/${APPIMAGE_NAME}"

  mv "${TMP_DIR}/${APPIMAGE_NAME}" "$DEST_BIN"
  chmod +x "$DEST_BIN"

  # Create a user desktop launcher entry.
  APP_DIR="${HOME}/.local/share/applications"
  mkdir -p "$APP_DIR"
  cat > "${APP_DIR}/markvault.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=MarkVault
Comment=Local-first Markdown notes with native Git sync and MCP
Exec=${DEST_BIN} %U
Terminal=false
Categories=Office;Utility;TextEditor;
StartupWMClass=MarkVault
EOF

  ok "MarkVault ${TAG} installed to ${DEST_BIN}"
  case ":${PATH}:" in
    *":${TARGET_BIN_DIR}:"*) ;;
    *)
      say ""
      say "Tip: add ${TARGET_BIN_DIR} to your PATH:"
      say "  export PATH=\"${TARGET_BIN_DIR}:\$PATH\""
      ;;
  esac
}

install_linux_rpm() {
  RPM_NAME="MarkVault-${VER}-1.x86_64.rpm"
  RPM_PATH="${TMP_DIR}/${RPM_NAME}"
  info "Downloading MarkVault ${TAG} (.rpm)..."
  curl -fL --progress-bar "${BASE_URL}/${RPM_NAME}" -o "$RPM_PATH" \
    || err "Failed to download ${BASE_URL}/${RPM_NAME}"

  info "Installing ${RPM_NAME}..."
  if command -v dnf >/dev/null 2>&1; then
    run_elevated dnf install -y "$RPM_PATH"
  elif command -v zypper >/dev/null 2>&1; then
    run_elevated zypper --non-interactive install --allow-unsigned-rpm "$RPM_PATH"
  else
    run_elevated rpm -Uvh "$RPM_PATH"
  fi
  ok "MarkVault ${TAG} installed via RPM package"
}

install_linux_deb() {
  DEB_NAME="MarkVault_${VER}_amd64.deb"
  DEB_PATH="${TMP_DIR}/${DEB_NAME}"
  info "Downloading MarkVault ${TAG} (.deb)..."
  curl -fL --progress-bar "${BASE_URL}/${DEB_NAME}" -o "$DEB_PATH" \
    || err "Failed to download ${BASE_URL}/${DEB_NAME}"

  info "Installing ${DEB_NAME}..."
  if command -v apt-get >/dev/null 2>&1; then
    run_elevated apt-get install -y "$DEB_PATH"
  else
    run_elevated dpkg -i "$DEB_PATH"
  fi
  ok "MarkVault ${TAG} installed via DEB package"
}

install_linux_server() {
  need_cmd tar
  case "$ARCH" in
    x86_64|amd64) SERVER_ARCH="x86_64" ;;
    aarch64|arm64) SERVER_ARCH="arm64" ;;
    *) err "Pre-built markvault-server binaries are available for Linux x86_64 and arm64 (detected: ${ARCH})." ;;
  esac

  TARBALL_NAME="markvault-server-${TAG}-linux-${SERVER_ARCH}.tar.gz"
  TARBALL_PATH="${TMP_DIR}/${TARBALL_NAME}"

  info "Downloading markvault-server ${TAG} (Linux ${SERVER_ARCH})..."
  curl -fL --progress-bar "${BASE_URL}/${TARBALL_NAME}" -o "$TARBALL_PATH" \
    || err "Failed to download ${BASE_URL}/${TARBALL_NAME}"

  tar -xzf "$TARBALL_PATH" -C "$TMP_DIR"
  [ -f "${TMP_DIR}/markvault-server" ] || err "markvault-server binary not found in archive."

  if [ -z "$BIN_DIR" ]; then
    if [ -d "/usr/local/bin" ] && [ -w "/usr/local/bin" ]; then
      BIN_DIR="/usr/local/bin"
    else
      BIN_DIR="${HOME}/.local/bin"
    fi
  fi
  mkdir -p "$BIN_DIR"
  DEST_BIN="${BIN_DIR}/markvault-server"
  mv "${TMP_DIR}/markvault-server" "$DEST_BIN"
  chmod +x "$DEST_BIN"

  ok "markvault-server ${TAG} installed to ${DEST_BIN}"
  case ":${PATH}:" in
    *":${BIN_DIR}:"*) ;;
    *)
      say ""
      say "Tip: add ${BIN_DIR} to your PATH:"
      say "  export PATH=\"${BIN_DIR}:\$PATH\""
      ;;
  esac
  say ""
  say "Run the self-hosted web & MCP server:"
  say "  markvault-server --vault /path/to/your/vault --host 127.0.0.1 --port 8787"
  say "For remote access (LAN / VPS / Tailscale), set an Argon2id login password:"
  say "  markvault-server --vault /path/to/your/vault --host 0.0.0.0 --port 8787 --password 'strong-pass'"
}

install_linux() {
  if [ "$FORMAT" = "server" ]; then
    install_linux_server
    return
  fi

  case "$ARCH" in
    x86_64|amd64) ;;
    *) err "Pre-built Linux desktop binaries are currently available for x86_64 only (detected: ${ARCH}). Use --server for headless arm64." ;;
  esac

  case "$FORMAT" in
    appimage)
      install_linux_appimage
      ;;
    rpm)
      install_linux_rpm
      ;;
    deb)
      install_linux_deb
      ;;
    auto)
      has_priv=0
      if [ "$(id -u)" -eq 0 ] || command -v sudo >/dev/null 2>&1; then
        has_priv=1
      fi
      if [ "$has_priv" -eq 1 ] && command -v dnf >/dev/null 2>&1; then
        install_linux_rpm
      elif [ "$has_priv" -eq 1 ] && command -v apt-get >/dev/null 2>&1; then
        install_linux_deb
      else
        install_linux_appimage
      fi
      ;;
    *)
      err "Unsupported MARKVAULT_FORMAT: ${FORMAT} (use auto, appimage, rpm, or deb)"
      ;;
  esac
}

case "$OS" in
  Darwin)
    install_macos
    ;;
  Linux)
    install_linux
    ;;
  *)
    err "Unsupported OS: ${OS}. For Windows, run: irm https://github.com/${REPO}/releases/latest/download/install.ps1 | iex"
    ;;
esac

if [ "$FORMAT" != "server" ]; then
  say ""
  say "Launch MarkVault from your Applications menu, or run MCP stdio mode:"
  say "  markvault --mcp --vault /path/to/your/vault"
fi
