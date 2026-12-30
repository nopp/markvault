import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Terminal } from "@xterm/xterm";
import type {
  TerminalDataEvent,
  TerminalExitEvent,
  TerminalSettings,
} from "../types";
import {
  isTauriRuntime,
  terminalKill,
  terminalResize,
  terminalSpawn,
  terminalWrite,
} from "./api";
import {
  buildTerminalFontStack,
  buildXtermTheme,
} from "./terminalThemes";

export interface TerminalSessionCallbacks {
  onTitleChange?: (paneId: string, title: string) => void;
  onExit?: (paneId: string, exitCode: number | null) => void;
  onAppShortcut?: (e: KeyboardEvent) => boolean;
}

interface SessionRecord {
  paneId: string;
  terminal: Terminal;
  fitAddon: FitAddon;
  searchAddon: SearchAddon;
  hostEl: HTMLDivElement;
  opened: boolean;
  spawned: boolean;
  disposed: boolean;
  sessionId: string | null;
  pendingWrites: string[];
  cwd: string;
  shell?: string;
  initialCommand?: string;
  vaultPath?: string | null;
  callbacks: TerminalSessionCallbacks;
}

const sessionsByPane = new Map<string, SessionRecord>();
const paneByBackendId = new Map<string, string>();
let listenersInitPromise: Promise<void> | null = null;
let unlistenData: UnlistenFn | null = null;
let unlistenExit: UnlistenFn | null = null;

function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
}

export function ensureTerminalEventListeners(): Promise<void> {
  if (!isTauriRuntime()) return Promise.resolve();
  if (listenersInitPromise) return listenersInitPromise;

  listenersInitPromise = (async () => {
    unlistenData = await listen<TerminalDataEvent>("terminal:data", (event) => {
      const { sessionId, data } = event.payload;
      const paneId = paneByBackendId.get(sessionId);
      if (!paneId) return;
      const record = sessionsByPane.get(paneId);
      if (!record || record.disposed) return;
      record.terminal.write(data);
    });

    unlistenExit = await listen<TerminalExitEvent>("terminal:exit", (event) => {
      const { sessionId, exitCode } = event.payload;
      const paneId = paneByBackendId.get(sessionId);
      if (!paneId) return;
      paneByBackendId.delete(sessionId);
      const record = sessionsByPane.get(paneId);
      if (!record || record.disposed) return;
      record.sessionId = null;
      record.terminal.writeln(
        `\r\n\x1b[90m[Process exited${exitCode !== null ? ` with code ${exitCode}` : ""}]\x1b[0m`,
      );
      record.callbacks.onExit?.(paneId, exitCode);
    });
  })().catch((err) => {
    listenersInitPromise = null;
    console.error("Failed to register terminal listeners:", err);
  });

  return listenersInitPromise;
}

export function disposeTerminalEventListeners(): void {
  unlistenData?.();
  unlistenExit?.();
  unlistenData = null;
  unlistenExit = null;
  listenersInitPromise = null;
}

function sendInput(record: SessionRecord, data: string): void {
  if (record.disposed) return;
  if (!record.sessionId) {
    record.pendingWrites.push(data);
    return;
  }
  void terminalWrite(record.sessionId, data).catch(() => {});
}

export function getOrCreateTerminalSession(
  paneId: string,
  options: {
    cwd: string;
    shell?: string;
    initialCommand?: string;
    vaultPath?: string | null;
    settings: TerminalSettings;
    transparent: boolean;
    callbacks: TerminalSessionCallbacks;
  },
): SessionRecord {
  const existing = sessionsByPane.get(paneId);
  if (existing && !existing.disposed) {
    existing.callbacks = options.callbacks;
    return existing;
  }

  const hostEl = document.createElement("div");
  hostEl.className = "mv-xterm-host h-full w-full";

  const terminal = new Terminal({
    allowProposedApi: true,
    allowTransparency: true,
    cursorBlink: options.settings.cursorBlink,
    cursorStyle: options.settings.cursorStyle,
    fontFamily: buildTerminalFontStack(options.settings.fontFamily),
    fontSize: options.settings.fontSize,
    lineHeight: options.settings.lineHeight,
    scrollback: options.settings.scrollback,
    macOptionIsMeta: true,
    macOptionClickForcesSelection: true,
    rightClickSelectsWord: false,
    theme: buildXtermTheme(options.settings.theme, options.transparent),
  });

  const fitAddon = new FitAddon();
  const searchAddon = new SearchAddon();
  const webLinksAddon = new WebLinksAddon((_event, uri) => {
    window.open(uri, "_blank", "noopener,noreferrer");
  });

  terminal.loadAddon(fitAddon);
  terminal.loadAddon(searchAddon);
  terminal.loadAddon(webLinksAddon);

  const record: SessionRecord = {
    paneId,
    terminal,
    fitAddon,
    searchAddon,
    hostEl,
    opened: false,
    spawned: false,
    disposed: false,
    sessionId: null,
    pendingWrites: [],
    cwd: options.cwd,
    shell: options.shell,
    initialCommand: options.initialCommand,
    vaultPath: options.vaultPath,
    callbacks: options.callbacks,
  };

  terminal.onData((data) => {
    sendInput(record, data);
  });

  terminal.onTitleChange((title) => {
    const cleaned = title.trim();
    if (cleaned) {
      record.callbacks.onTitleChange?.(paneId, cleaned);
    }
  });

  terminal.onResize(({ cols, rows }) => {
    if (record.sessionId && cols > 1 && rows > 1) {
      void terminalResize(record.sessionId, cols, rows).catch(() => {});
    }
  });

  terminal.attachCustomKeyEventHandler((e) => {
    if (e.type !== "keydown") return true;
    const mac = isMacPlatform();
    const key = e.key.toLowerCase();

    // Native copy when text is selected in xterm
    if (mac && e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && key === "c") {
      if (terminal.hasSelection()) {
        const text = terminal.getSelection();
        if (text) {
          void navigator.clipboard.writeText(text).catch(() => {});
          terminal.clearSelection();
        }
      }
      return false;
    }

    if (!mac && e.ctrlKey && e.shiftKey && !e.altKey && key === "c") {
      if (terminal.hasSelection()) {
        const text = terminal.getSelection();
        if (text) {
          void navigator.clipboard.writeText(text).catch(() => {});
        }
      }
      return false;
    }

    if (!mac && e.ctrlKey && e.shiftKey && !e.altKey && key === "v") {
      void navigator.clipboard
        .readText()
        .then((text) => {
          if (text) terminal.paste(text);
        })
        .catch(() => {});
      return false;
    }

    // Clear terminal buffer (Cmd+K on macOS, Ctrl+Shift+K on Win/Linux)
    if (
      (mac && e.metaKey && !e.ctrlKey && !e.shiftKey && key === "k") ||
      (!mac && e.ctrlKey && e.shiftKey && key === "k")
    ) {
      terminal.clear();
      return false;
    }

    // Delegate app/workspace shortcuts so xterm doesn't consume them
    if (record.callbacks.onAppShortcut?.(e)) {
      return false;
    }

    return true;
  });

  sessionsByPane.set(paneId, record);
  return record;
}

export async function attachTerminalSession(
  paneId: string,
  container: HTMLElement,
): Promise<void> {
  const record = sessionsByPane.get(paneId);
  if (!record || record.disposed) return;

  if (record.hostEl.parentElement !== container) {
    container.innerHTML = "";
    container.appendChild(record.hostEl);
  }

  if (!record.opened) {
    record.terminal.open(record.hostEl);
    record.opened = true;
  }

  fitTerminalSession(paneId);

  if (!record.spawned) {
    record.spawned = true;

    if (!isTauriRuntime()) {
      // Browser demo/preview mode (for landing page screenshots)
      if (record.initialCommand === "__demo_claude__") {
        record.terminal.write(
          [
            "\x1b[38;5;208m◆\x1b[0m \x1b[1mClaude Code\x1b[0m  \x1b[90m·  MCP connected: markvault (R/W)\x1b[0m",
            "",
            "\x1b[1;37m>\x1b[0m Review AI-Memory notes and summarize Q4 priorities",
            "",
            "\x1b[38;5;114m●\x1b[0m \x1b[90mmarkvault:search_notes(query=\"Q4 Roadmap\")\x1b[0m",
            "\x1b[38;5;114m●\x1b[0m \x1b[90mmarkvault:read_note(path=\"Projects/Q4 Roadmap.md\")\x1b[0m",
            "",
            "  \x1b[1mActive Priorities (synced from Vault):\x1b[0m",
            "  \x1b[38;5;208m1.\x1b[0m Ship multi-tab split terminal with real vibrancy",
            "  \x1b[38;5;208m2.\x1b[0m Keep plain Markdown + Git SSH sync zero-lock-in",
            "  \x1b[38;5;208m3.\x1b[0m Right-click selection -> Create Note in vault",
            "",
            "\x1b[38;5;114m✓\x1b[0m Appended decision log to \x1b[36mAI-Memory/Architecture.md\x1b[0m",
            "",
            "\x1b[38;5;208m>\x1b[0m ",
          ].join("\r\n"),
        );
      } else {
        record.terminal.write(
          [
            "\x1b[38;5;208m~/PersonalVault\x1b[0m \x1b[32mmain\x1b[0m \x1b[90m❯\x1b[0m git status -sb",
            "\x1b[32m## main...origin/main\x1b[0m",
            " \x1b[33mM\x1b[0m AI-Memory/Architecture.md",
            " \x1b[33mM\x1b[0m Welcome.md",
            "",
            "\x1b[38;5;208m~/PersonalVault\x1b[0m \x1b[32mmain\x1b[0m \x1b[90m❯\x1b[0m echo $MARKVAULT_VAULT_PATH",
            "/Users/dev/PersonalVault",
            "",
            "\x1b[38;5;208m~/PersonalVault\x1b[0m \x1b[32mmain\x1b[0m \x1b[90m❯\x1b[0m ",
          ].join("\r\n"),
        );
      }
      return;
    }

    await ensureTerminalEventListeners();
    if (record.disposed) return;

    const cols = Math.max(20, record.terminal.cols || 100);
    const rows = Math.max(5, record.terminal.rows || 30);

    try {
      const spawned = await terminalSpawn({
        cwd: record.cwd || null,
        cols,
        rows,
        shell: record.shell || null,
        initialCommand: record.initialCommand || null,
        vaultPath: record.vaultPath ?? null,
      });

      if (record.disposed) {
        void terminalKill(spawned.sessionId).catch(() => {});
        return;
      }

      record.sessionId = spawned.sessionId;
      paneByBackendId.set(spawned.sessionId, paneId);

      // Flush any keystrokes typed while PTY was booting
      if (record.pendingWrites.length > 0) {
        const queued = record.pendingWrites.join("");
        record.pendingWrites = [];
        void terminalWrite(spawned.sessionId, queued).catch(() => {});
      }

      // Sync final dimensions in case container resized during spawn
      fitTerminalSession(paneId);
    } catch (err) {
      record.terminal.writeln(
        `\x1b[31mFailed to start shell: ${String(err)}\x1b[0m`,
      );
    }
  }
}

export function fitTerminalSession(paneId: string): void {
  const record = sessionsByPane.get(paneId);
  if (!record || record.disposed || !record.opened) return;
  const rect = record.hostEl.getBoundingClientRect();
  if (rect.width < 24 || rect.height < 24) return;
  try {
    record.fitAddon.fit();
  } catch {
    // ignore transient layout errors
  }
}

export function fitAllVisibleTerminalSessions(): void {
  for (const [paneId, record] of sessionsByPane.entries()) {
    if (!record.disposed && record.opened) {
      fitTerminalSession(paneId);
    }
  }
}

export function focusTerminalSession(paneId: string): void {
  const record = sessionsByPane.get(paneId);
  if (!record || record.disposed || !record.opened) return;
  record.terminal.focus();
}

export function clearTerminalSession(paneId: string): void {
  const record = sessionsByPane.get(paneId);
  if (!record || record.disposed) return;
  record.terminal.clear();
}

export function searchTerminalSession(
  paneId: string,
  query: string,
  direction: "next" | "prev" = "next",
): boolean {
  const record = sessionsByPane.get(paneId);
  if (!record || record.disposed) return false;
  if (!query) {
    record.searchAddon.clearDecorations();
    return false;
  }
  const opts = { caseSensitive: false, regex: false };
  return direction === "next"
    ? record.searchAddon.findNext(query, opts)
    : record.searchAddon.findPrevious(query, opts);
}

export function clearTerminalSearch(paneId: string): void {
  const record = sessionsByPane.get(paneId);
  if (!record || record.disposed) return;
  record.searchAddon.clearDecorations();
}

export function getTerminalSelection(paneId: string): string {
  const record = sessionsByPane.get(paneId);
  if (!record || record.disposed) return "";
  return record.terminal.getSelection();
}

export function pasteToTerminalSession(paneId: string, text: string): void {
  const record = sessionsByPane.get(paneId);
  if (!record || record.disposed || !text) return;
  record.terminal.paste(text);
}

export function applySettingsToAllTerminalSessions(
  settings: TerminalSettings,
  transparent: boolean,
): void {
  const fontStack = buildTerminalFontStack(settings.fontFamily);
  const theme = buildXtermTheme(settings.theme, transparent);

  const applyNow = () => {
    for (const [paneId, record] of sessionsByPane.entries()) {
      if (record.disposed) continue;
      record.terminal.options.fontFamily = fontStack;
      record.terminal.options.fontSize = settings.fontSize;
      record.terminal.options.lineHeight = settings.lineHeight;
      record.terminal.options.cursorStyle = settings.cursorStyle;
      record.terminal.options.cursorBlink = settings.cursorBlink;
      record.terminal.options.scrollback = settings.scrollback;
      record.terminal.options.theme = theme;
      try {
        record.terminal.clearTextureAtlas();
      } catch {
        // ignore
      }
      fitTerminalSession(paneId);
      if (record.opened && record.terminal.rows > 0) {
        try {
          record.terminal.refresh(0, record.terminal.rows - 1);
        } catch {
          // ignore
        }
      }
    }
  };

  applyNow();

  // Trigger webview font loading for newly chosen system fonts, then re-measure & refresh
  if (typeof document !== "undefined" && document.fonts?.load) {
    const cleaned = settings.fontFamily.trim().replace(/^["']|["']$/g, "");
    if (cleaned && cleaned.toLowerCase() !== "sf mono") {
      void document.fonts
        .load(`${settings.fontSize}px "${cleaned}"`)
        .then(() => {
          requestAnimationFrame(applyNow);
        })
        .catch(() => {});
    }
  }
}

export function restartTerminalSession(
  paneId: string,
  options: {
    cwd: string;
    shell?: string;
    vaultPath?: string | null;
    settings: TerminalSettings;
    transparent: boolean;
    callbacks: TerminalSessionCallbacks;
  },
  container: HTMLElement | null,
): void {
  destroyTerminalSession(paneId);
  getOrCreateTerminalSession(paneId, options);
  if (container) {
    void attachTerminalSession(paneId, container);
  }
}

export function destroyTerminalSession(paneId: string): void {
  const record = sessionsByPane.get(paneId);
  if (!record) return;
  record.disposed = true;
  sessionsByPane.delete(paneId);
  if (record.sessionId) {
    const sid = record.sessionId;
    record.sessionId = null;
    paneByBackendId.delete(sid);
    void terminalKill(sid).catch(() => {});
  }
  try {
    record.terminal.dispose();
  } catch {
    // ignore
  }
  record.hostEl.remove();
}

export function destroyAllTerminalSessions(): void {
  for (const paneId of Array.from(sessionsByPane.keys())) {
    destroyTerminalSession(paneId);
  }
}
