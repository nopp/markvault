import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  BookOpen,
  Code2,
  Eye,
  FilePlus,
  FileText,
  GitBranch,
  PanelLeft,
  RefreshCw,
  Search,
  Terminal as TerminalIcon,
  X,
} from "lucide-react";
import type {
  EditorMode,
  FileNode,
  GitStatus,
  GitSyncResult,
  LockStatus,
  McpStatus,
  McpVaultChangedEvent,
  OpenTab,
  TerminalEnvironmentInfo,
  TerminalSettings,
  VaultSettings,
  VaultsState,
  WorkspaceView,
} from "./types";
import {
  createFolder,
  createNote,
  deleteEntry,
  getDemoSnapshot,
  getLockStatus,
  getMcpStatus,
  getServerRuntimeStatus,
  getTerminalEnvInfo,
  gitStatus,
  gitSync,
  importLegacyVaults,
  isBackendConnected,
  isTauriRuntime,
  isWebServerRuntime,
  listMonospaceFonts,
  listVaultTree,
  listVaults,
  lockServerSession,
  pickVaultFolder,
  readNote,
  registerVault,
  removeVault,
  renameEntry,
  renameVault,
  setActiveVault,
  setVaultSshKey,
  setVaultSyncSettings,
  setWindowVibrancy,
  syncMcpContext,
  writeNote,
} from "./lib/api";
import {
  flattenNotes,
  normalizeNewNotePath,
  resolveWikilink,
} from "./lib/wikilinks";
import {
  normalizeSyncInterval,
  resolveVaultSettings,
} from "./lib/vaultHelpers";
import { ActivityRail } from "./components/ActivityRail";
import { BacklinksBar } from "./components/BacklinksBar";
import { CloneVaultModal } from "./components/CloneVaultModal";
import { Editor } from "./components/Editor";
import { GitModal } from "./components/GitModal";
import { HistoryModal } from "./components/HistoryModal";
import { LockScreen } from "./components/LockScreen";
import { QuickSwitcher } from "./components/QuickSwitcher";
import { ReadingView } from "./components/ReadingView";
import { SecretNotesModal } from "./components/SecretNotesModal";
import { SettingsModal, type SettingsTab } from "./components/SettingsModal";
import { Sidebar } from "./components/Sidebar";
import { StatusBar } from "./components/StatusBar";
import { TabBar } from "./components/TabBar";
import { TemplateModal } from "./components/TemplateModal";
import { TerminalWorkspace } from "./components/TerminalWorkspace";
import { WelcomeScreen } from "./components/WelcomeScreen";
import {
  destroyAllTerminalSessions,
  disposeTerminalEventListeners,
} from "./lib/terminalSessions";
import {
  hexToRgba,
  loadTerminalSettings,
  saveTerminalSettings,
  TERMINAL_THEMES,
} from "./lib/terminalThemes";

const STORAGE_LAST_VAULT = "markvault:lastVault";
const STORAGE_RECENT_VAULTS = "markvault:recentVaults";
const STORAGE_SETTINGS = "markvault:settings";
const STORAGE_PINNED_PREFIX = "markvault:pinned:";
const STORAGE_TABS_PREFIX = "markvault:tabs:";

interface PersistedVaultTabs {
  paths: string[];
  activePath: string | null;
}

function loadVaultTabs(vPath: string | null): PersistedVaultTabs | null {
  if (!vPath) return null;
  try {
    const raw = localStorage.getItem(`${STORAGE_TABS_PREFIX}${vPath}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedVaultTabs>;
    if (!Array.isArray(parsed.paths)) return null;
    return {
      paths: parsed.paths.filter((p): p is string => typeof p === "string"),
      activePath: typeof parsed.activePath === "string" ? parsed.activePath : null,
    };
  } catch {
    return null;
  }
}

function saveVaultTabs(vPath: string, paths: string[], activePath: string | null) {
  try {
    localStorage.setItem(
      `${STORAGE_TABS_PREFIX}${vPath}`,
      JSON.stringify({ paths, activePath }),
    );
  } catch {
    // ignore storage quota errors
  }
}

function loadPinnedNotes(vPath: string | null): string[] {
  if (!vPath) return [];
  try {
    const raw = localStorage.getItem(`${STORAGE_PINNED_PREFIX}${vPath}`);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

function savePinnedNotes(vPath: string, paths: string[]) {
  try {
    localStorage.setItem(`${STORAGE_PINNED_PREFIX}${vPath}`, JSON.stringify(paths));
  } catch {
    // ignore storage quota errors
  }
}

const DEFAULT_SETTINGS: VaultSettings = {
  autoSyncEnabled: false,
  autoSyncIntervalMinutes: 5,
  syncOnOpen: false,
};

function loadRecentVaults(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_RECENT_VAULTS);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

function loadSettings(): VaultSettings {
  try {
    const raw = localStorage.getItem(STORAGE_SETTINGS);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<VaultSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      autoSyncIntervalMinutes: normalizeSyncInterval(
        parsed.autoSyncIntervalMinutes ?? DEFAULT_SETTINGS.autoSyncIntervalMinutes,
      ),
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function getBrowserPreviewMode(): string | null {
  if (isBackendConnected() || typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("preview");
}

export function App() {
  const previewMode = useMemo(() => getBrowserPreviewMode(), []);
  const demoSnap = useMemo(
    () => (previewMode ? getDemoSnapshot() : null),
    [previewMode],
  );

  const [vaultsState, setVaultsState] = useState<VaultsState>({
    activeVaultId: null,
    vaults: [],
  });
  const [vaultsReady, setVaultsReady] = useState(() => Boolean(previewMode));
  const [vaultPath, setVaultPath] = useState<string | null>(() =>
    previewMode ? "/PersonalVault" : localStorage.getItem(STORAGE_LAST_VAULT),
  );
  const [globalSettings, setGlobalSettings] = useState<VaultSettings>(() =>
    previewMode
      ? { autoSyncEnabled: true, autoSyncIntervalMinutes: 15, syncOnOpen: false }
      : loadSettings(),
  );
  const [cloneModalOpen, setCloneModalOpen] = useState(false);
  const [vaultMenuToggleToken, setVaultMenuToggleToken] = useState(0);

  const [tree, setTree] = useState<FileNode[]>(() => demoSnap?.tree ?? []);
  const [tabs, setTabs] = useState<OpenTab[]>(() => demoSnap?.tabs ?? []);
  const [activePath, setActivePath] = useState<string | null>(
    () => demoSnap?.activePath ?? null,
  );
  const [mode, setMode] = useState<EditorMode>("live");
  const terminalAvailable = useMemo(
    () => isTauriRuntime() || Boolean(previewMode),
    [previewMode],
  );
  const isMacDesktop = useMemo(
    () =>
      isTauriRuntime() &&
      typeof navigator !== "undefined" &&
      /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent),
    [],
  );
  const [terminalSettings, setTerminalSettings] = useState<TerminalSettings>(
    () => loadTerminalSettings(),
  );
  const [workspaceView, setWorkspaceView] = useState<WorkspaceView>(() => {
    if (previewMode === "terminal") return "terminal";
    if (previewMode === "split") return "split";
    return isTauriRuntime() ? loadTerminalSettings().defaultStartupView : "notes";
  });
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => {
    if (previewMode === "split") return false;
    try {
      const saved = localStorage.getItem("markvault:sidebarOpen");
      return saved === null ? true : saved === "true";
    } catch {
      return true;
    }
  });
  const [topBarSlotEl, setTopBarSlotEl] = useState<HTMLDivElement | null>(null);
  const [syncReminderDismissed, setSyncReminderDismissed] = useState(false);
  const [terminalEnvInfo, setTerminalEnvInfo] =
    useState<TerminalEnvironmentInfo | null>(null);
  const [systemMonospaceFonts, setSystemMonospaceFonts] = useState<string[]>([]);
  const [terminalPaneCount, setTerminalPaneCount] = useState(0);
  const [notesTerminalSplitRatio, setNotesTerminalSplitRatio] = useState(0.5);
  const workspaceSplitContainerRef = useRef<HTMLDivElement | null>(null);
  const [sidebarTab, setSidebarTab] = useState<"files" | "search" | "tags">("files");
  const [searchFocusToken, setSearchFocusToken] = useState(0);
  const [jumpToLine, setJumpToLine] = useState<{ line: number; token: number } | null>(null);

  const [quickSwitcherOpen, setQuickSwitcherOpen] = useState(false);
  const [gitModalOpen, setGitModalOpen] = useState(() => previewMode === "git");
  const [settingsOpen, setSettingsOpen] = useState(
    () => previewMode === "backup" || previewMode === "mcp" || previewMode === "vaults",
  );
  const [settingsTab, setSettingsTab] = useState<SettingsTab>(() =>
    previewMode === "backup"
      ? "backup"
      : previewMode === "mcp"
        ? "mcp"
        : previewMode === "vaults"
          ? "vaults"
          : "vaults",
  );
  const [secretNotesOpen, setSecretNotesOpen] = useState(
    () => previewMode === "secrets",
  );
  const [historyOpen, setHistoryOpen] = useState(false);
  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [pinnedPaths, setPinnedPaths] = useState<string[]>(() =>
    loadPinnedNotes(previewMode ? "/PersonalVault" : localStorage.getItem(STORAGE_LAST_VAULT)),
  );
  const [splitPath, setSplitPath] = useState<string | null>(null);
  const [splitMode, setSplitMode] = useState<EditorMode>("reading");
  const [backlinksRefresh, setBacklinksRefresh] = useState(0);

  const [lockReady, setLockReady] = useState(() => Boolean(previewMode));
  const [lockStatus, setLockStatus] = useState<LockStatus>({
    enabled: Boolean(previewMode),
    autoLockMinutes: 15,
  });
  const [isLocked, setIsLocked] = useState(false);
  const [mcpStatus, setMcpStatus] = useState<McpStatus | null>(null);

  const [git, setGit] = useState<GitStatus | null>(() => demoSnap?.git ?? null);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncText, setLastSyncText] = useState<string | null>(() =>
    previewMode ? "Synced 14:40" : null,
  );
  const [lastSyncResult, setLastSyncResult] = useState<GitSyncResult | null>(null);
  const [toast, setToast] = useState<{ kind: "info" | "error"; text: string } | null>(null);

  const saveTimersRef = useRef<Map<string, number>>(new Map());
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;

  const showToast = useCallback((text: string, kind: "info" | "error" = "info") => {
    setToast({ text, kind });
  }, []);

  const openSettings = useCallback((tab: SettingsTab = "vaults") => {
    setSettingsTab(tab);
    setSettingsOpen(true);
  }, []);

  const applyVaultsState = useCallback((next: VaultsState) => {
    setVaultsState(next);
    const active =
      next.vaults.find((v) => v.id === next.activeVaultId && v.exists) ?? null;
    const nextPath = active?.path ?? null;
    setVaultPath(nextPath);
    if (nextPath) {
      localStorage.setItem(STORAGE_LAST_VAULT, nextPath);
    } else {
      localStorage.removeItem(STORAGE_LAST_VAULT);
    }
  }, []);

  const handleLockNow = useCallback(() => {
    setSecretNotesOpen(false);
    setIsLocked(true);
    void lockServerSession();
  }, []);

  // Load App Lock status (and server session state) before showing any vault content
  useEffect(() => {
    if (previewMode) return;
    let cancelled = false;
    (async () => {
      try {
        if (isWebServerRuntime()) {
          const runtime = await getServerRuntimeStatus();
          if (cancelled) return;
          if (runtime) {
            setLockStatus({
              enabled: runtime.authRequired,
              autoLockMinutes: runtime.autoLockMinutes,
            });
            setIsLocked(runtime.authRequired && !runtime.authenticated);
            return;
          }
        }
        const status = await getLockStatus();
        if (cancelled) return;
        setLockStatus(status);
        setIsLocked(status.enabled);
      } catch {
        // ignore startup lock check errors
      } finally {
        if (!cancelled) setLockReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [previewMode]);

  // Listen for 401 responses from markvault-server to show LockScreen immediately
  useEffect(() => {
    if (!isWebServerRuntime()) return;
    const onAuthRequired = () => {
      setSecretNotesOpen(false);
      setIsLocked(true);
    };
    window.addEventListener("markvault-auth-required", onAuthRequired);
    return () =>
      window.removeEventListener("markvault-auth-required", onAuthRequired);
  }, []);

  // Load registered vaults and migrate any legacy localStorage vaults once unlocked
  useEffect(() => {
    if (!lockReady || isLocked) return;
    let cancelled = false;
    (async () => {
      try {
        let state = await listVaults();
        if (state.vaults.length === 0 && !previewMode && !isWebServerRuntime()) {
          const legacyLast = localStorage.getItem(STORAGE_LAST_VAULT);
          const legacyRecent = loadRecentVaults();
          const candidates = Array.from(
            new Set([
              ...(legacyLast ? [legacyLast] : []),
              ...legacyRecent,
            ]),
          );
          if (candidates.length > 0) {
            state = await importLegacyVaults(candidates, legacyLast);
          }
        }
        if (cancelled) return;
        setVaultsState(state);
        if (!previewMode) {
          const active =
            state.vaults.find(
              (v) => v.id === state.activeVaultId && v.exists,
            ) ?? null;
          setVaultPath(active?.path ?? null);
          if (active?.path) {
            localStorage.setItem(STORAGE_LAST_VAULT, active.path);
          } else {
            localStorage.removeItem(STORAGE_LAST_VAULT);
          }
        }
      } catch {
        // fallback to existing state
      } finally {
        if (!cancelled) setVaultsReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [lockReady, isLocked, previewMode]);

  // Load initial MCP server status once unlocked
  useEffect(() => {
    if (!lockReady || isLocked) return;
    let cancelled = false;
    getMcpStatus()
      .then((status) => {
        if (!cancelled) setMcpStatus(status);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [lockReady, isLocked]);

  // Keep MCP server aware of the active vault path and lock state
  useEffect(() => {
    if (!lockReady || previewMode || (isWebServerRuntime() && isLocked)) return;
    let cancelled = false;
    syncMcpContext(vaultPath, isLocked)
      .then((status) => {
        if (!cancelled) setMcpStatus(status);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [lockReady, previewMode, vaultPath, isLocked]);

  // Inactivity auto-lock timer
  useEffect(() => {
    if (!lockStatus.enabled || lockStatus.autoLockMinutes <= 0 || isLocked) {
      return;
    }
    const timeoutMs = lockStatus.autoLockMinutes * 60 * 1000;
    let timerId = window.setTimeout(() => handleLockNow(), timeoutMs);

    const resetTimer = () => {
      window.clearTimeout(timerId);
      timerId = window.setTimeout(() => handleLockNow(), timeoutMs);
    };

    window.addEventListener("mousemove", resetTimer, { passive: true });
    window.addEventListener("keydown", resetTimer);
    window.addEventListener("mousedown", resetTimer, { passive: true });

    return () => {
      window.clearTimeout(timerId);
      window.removeEventListener("mousemove", resetTimer);
      window.removeEventListener("keydown", resetTimer);
      window.removeEventListener("mousedown", resetTimer);
    };
  }, [lockStatus.enabled, lockStatus.autoLockMinutes, isLocked, handleLockNow]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3600);
    return () => window.clearTimeout(t);
  }, [toast]);

  const activeVault = useMemo(
    () =>
      vaultsState.vaults.find((v) => v.id === vaultsState.activeVaultId) ??
      vaultsState.vaults.find((v) => v.path === vaultPath) ??
      null,
    [vaultsState, vaultPath],
  );

  const settings = useMemo(
    () => resolveVaultSettings(activeVault, globalSettings),
    [activeVault, globalSettings],
  );

  const notes = useMemo(() => flattenNotes(tree), [tree]);

  const activeTab = useMemo(
    () => tabs.find((t) => t.path === activePath) ?? null,
    [tabs, activePath],
  );

  const splitTab = useMemo(
    () => (splitPath ? tabs.find((t) => t.path === splitPath) ?? null : null),
    [tabs, splitPath],
  );

  const dirtyPaths = useMemo(
    () => new Set(tabs.filter((t) => t.content !== t.savedContent).map((t) => t.path)),
    [tabs],
  );

  const conflictedPaths = useMemo(
    () => new Set(git?.conflictedFiles ?? []),
    [git],
  );

  const updateSettings = (next: VaultSettings) => {
    setGlobalSettings(next);
    localStorage.setItem(STORAGE_SETTINGS, JSON.stringify(next));
    if (activeVault) {
      setVaultSyncSettings(
        activeVault.id,
        next.autoSyncEnabled,
        next.autoSyncIntervalMinutes,
        next.syncOnOpen,
      )
        .then(setVaultsState)
        .catch(() => {});
    }
  };

  // Persist open tabs per vault so switching vaults restores your workspace
  useEffect(() => {
    if (!vaultPath || previewMode) return;
    if (tabs.length === 0 && activePath === null) return;
    saveVaultTabs(
      vaultPath,
      tabs.map((t) => t.path),
      activePath,
    );
  }, [vaultPath, tabs, activePath, previewMode]);

  const refreshGitStatus = useCallback(async (vPath: string) => {
    try {
      const status = await gitStatus(vPath);
      setGit(status);
    } catch {
      setGit(null);
    }
  }, []);

  const refreshTree = useCallback(
    async (vPath: string) => {
      try {
        const nextTree = await listVaultTree(vPath);
        setTree(nextTree);
        return nextTree;
      } catch (e) {
        showToast(`Failed to load vault: ${String(e)}`, "error");
        setVaultPath(null);
        localStorage.removeItem(STORAGE_LAST_VAULT);
        return null;
      }
    },
    [showToast],
  );

  // Live-refresh tree, git status, and clean open tabs when an AI agent writes via MCP
  // Supports both Tauri events (desktop) and Server-Sent Events (markvault-server).
  useEffect(() => {
    if (!vaultPath || isLocked || !isBackendConnected()) return;
    let disposed = false;

    const handleMcpChange = async (changedPath: string) => {
      if (disposed) return;
      await refreshTree(vaultPath);
      void refreshGitStatus(vaultPath);
      setBacklinksRefresh((n) => n + 1);

      const openTab = tabsRef.current.find((t) => t.path === changedPath);
      if (openTab) {
        if (openTab.content === openTab.savedContent) {
          try {
            const fresh = await readNote(vaultPath, changedPath);
            if (!disposed) {
              setTabs((prev) =>
                prev.map((t) =>
                  t.path === changedPath
                    ? { ...t, content: fresh, savedContent: fresh }
                    : t,
                ),
              );
            }
          } catch {
            // ignore transient read errors
          }
        } else {
          showToast(
            `AI updated "${changedPath}" via MCP (unsaved local edits preserved)`,
          );
        }
      }
    };

    if (isTauriRuntime()) {
      let unlisten: (() => void) | null = null;
      void listen<McpVaultChangedEvent>("mcp-vault-changed", (event) => {
        void handleMcpChange(event.payload.path);
      }).then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      });

      return () => {
        disposed = true;
        if (unlisten) unlisten();
      };
    }

    if (isWebServerRuntime() && typeof EventSource !== "undefined") {
      const es = new EventSource("/api/events");
      const listener = (ev: MessageEvent<string>) => {
        try {
          const payload = JSON.parse(ev.data) as McpVaultChangedEvent;
          if (payload?.path) {
            void handleMcpChange(payload.path);
          }
        } catch {
          // ignore malformed SSE event
        }
      };
      es.addEventListener("mcp-vault-changed", listener as EventListener);
      return () => {
        disposed = true;
        es.removeEventListener("mcp-vault-changed", listener as EventListener);
        es.close();
      };
    }
  }, [vaultPath, isLocked, refreshTree, refreshGitStatus, showToast]);

  const saveTabNow = useCallback(
    async (path: string, explicitContent?: string) => {
      if (!vaultPath) return;
      const timer = saveTimersRef.current.get(path);
      if (timer) {
        window.clearTimeout(timer);
        saveTimersRef.current.delete(path);
      }

      const tab = tabsRef.current.find((t) => t.path === path);
      const contentToWrite = explicitContent ?? tab?.content;
      if (contentToWrite === undefined) return;
      if (tab && explicitContent === undefined && tab.content === tab.savedContent) {
        return;
      }

      try {
        await writeNote(vaultPath, path, contentToWrite);
        setTabs((prev) =>
          prev.map((t) =>
            t.path === path ? { ...t, savedContent: contentToWrite } : t,
          ),
        );
        setBacklinksRefresh((n) => n + 1);
        void refreshGitStatus(vaultPath);
      } catch (e) {
        showToast(`Failed to save ${path}: ${String(e)}`, "error");
      }
    },
    [vaultPath, refreshGitStatus, showToast],
  );

  const saveAllDirtyTabs = useCallback(async () => {
    const dirty = tabsRef.current.filter((t) => t.content !== t.savedContent);
    for (const tab of dirty) {
      await saveTabNow(tab.path, tab.content);
    }
  }, [saveTabNow]);

  const openNote = useCallback(
    async (relPath: string, lineNumber?: number) => {
      if (!vaultPath) return;
      const existing = tabsRef.current.find((t) => t.path === relPath);
      if (existing) {
        setActivePath(relPath);
        if (lineNumber) {
          if (mode === "reading") setMode("live");
          setJumpToLine({ line: lineNumber, token: Date.now() });
        }
        return;
      }

      try {
        const content = await readNote(vaultPath, relPath);
        const name = relPath.split("/").pop() ?? relPath;
        setTabs((prev) => [
          ...prev,
          { path: relPath, name, content, savedContent: content },
        ]);
        setActivePath(relPath);
        if (lineNumber) {
          if (mode === "reading") setMode("live");
          setJumpToLine({ line: lineNumber, token: Date.now() });
        }
      } catch (e) {
        showToast(`Could not open ${relPath}: ${String(e)}`, "error");
      }
    },
    [vaultPath, mode, showToast],
  );

  const handleCreateNote = useCallback(
    async (relPath: string, initialContent?: string) => {
      if (!vaultPath) return;
      try {
        const created = await createNote(vaultPath, relPath, initialContent);
        await refreshTree(vaultPath);
        await openNote(created);
        setBacklinksRefresh((n) => n + 1);
        void refreshGitStatus(vaultPath);
      } catch (e) {
        showToast(String(e), "error");
        throw e;
      }
    },
    [vaultPath, refreshTree, openNote, refreshGitStatus, showToast],
  );

  const handleTogglePin = useCallback(
    (relPath: string) => {
      if (!vaultPath) return;
      setPinnedPaths((prev) => {
        const next = prev.includes(relPath)
          ? prev.filter((p) => p !== relPath)
          : [relPath, ...prev];
        savePinnedNotes(vaultPath, next);
        return next;
      });
    },
    [vaultPath],
  );

  const ensureNoteLoadedInTabs = useCallback(
    async (relPath: string) => {
      if (!vaultPath) return false;
      if (tabsRef.current.some((t) => t.path === relPath)) return true;
      try {
        const content = await readNote(vaultPath, relPath);
        const name = relPath.split("/").pop() ?? relPath;
        setTabs((prev) => [
          ...prev,
          { path: relPath, name, content, savedContent: content },
        ]);
        return true;
      } catch (e) {
        showToast(`Could not open ${relPath}: ${String(e)}`, "error");
        return false;
      }
    },
    [vaultPath, showToast],
  );

  const handleToggleSplit = useCallback(async () => {
    if (splitPath) {
      setSplitPath(null);
      return;
    }
    if (!activePath) return;
    const otherTab = tabsRef.current.find((t) => t.path !== activePath);
    if (otherTab) {
      setSplitPath(otherTab.path);
      setSplitMode("live");
    } else {
      setSplitPath(activePath);
      setSplitMode("reading");
    }
  }, [splitPath, activePath]);

  const handleSelectSplitNote = useCallback(
    async (relPath: string) => {
      const ok = await ensureNoteLoadedInTabs(relPath);
      if (ok) setSplitPath(relPath);
    },
    [ensureNoteLoadedInTabs],
  );

  const handleOpenSplitWikilink = useCallback(
    async (target: string) => {
      if (!vaultPath) return;
      const resolved = resolveWikilink(target, notes);
      if (resolved) {
        await handleSelectSplitNote(resolved.path);
        return;
      }
      const newRel = normalizeNewNotePath(target);
      try {
        const created = await createNote(vaultPath, newRel);
        await refreshTree(vaultPath);
        await handleSelectSplitNote(created);
        void refreshGitStatus(vaultPath);
        showToast(`Created note "${created}"`);
      } catch (e) {
        showToast(String(e), "error");
      }
    },
    [vaultPath, notes, handleSelectSplitNote, refreshTree, refreshGitStatus, showToast],
  );

  const handleCreateFolder = useCallback(
    async (relPath: string) => {
      if (!vaultPath) return;
      try {
        await createFolder(vaultPath, relPath);
        await refreshTree(vaultPath);
      } catch (e) {
        showToast(String(e), "error");
      }
    },
    [vaultPath, refreshTree, showToast],
  );

  const handleOpenWikilink = useCallback(
    async (target: string) => {
      if (!vaultPath) return;
      const resolved = resolveWikilink(target, notes);
      if (resolved) {
        await openNote(resolved.path);
        return;
      }
      const newRel = normalizeNewNotePath(target);
      await handleCreateNote(newRel);
      showToast(`Created note "${newRel}"`);
    },
    [vaultPath, notes, openNote, handleCreateNote, showToast],
  );

  const handleRename = useCallback(
    async (oldPath: string, newPath: string) => {
      if (!vaultPath) return;
      await saveAllDirtyTabs();
      try {
        const updated = await renameEntry(vaultPath, oldPath, newPath);
        setTabs((prev) =>
          prev.map((t) => {
            if (t.path === oldPath) {
              return {
                ...t,
                path: updated,
                name: updated.split("/").pop() ?? updated,
              };
            }
            if (t.path.startsWith(`${oldPath}/`)) {
              const nextP = updated + t.path.slice(oldPath.length);
              return {
                ...t,
                path: nextP,
                name: nextP.split("/").pop() ?? nextP,
              };
            }
            return t;
          }),
        );
        setActivePath((curr) => {
          if (curr === oldPath) return updated;
          if (curr && curr.startsWith(`${oldPath}/`)) {
            return updated + curr.slice(oldPath.length);
          }
          return curr;
        });
        setSplitPath((curr) => {
          if (curr === oldPath) return updated;
          if (curr && curr.startsWith(`${oldPath}/`)) {
            return updated + curr.slice(oldPath.length);
          }
          return curr;
        });
        setPinnedPaths((prev) => {
          const next = prev.map((p) => {
            if (p === oldPath) return updated;
            if (p.startsWith(`${oldPath}/`)) return updated + p.slice(oldPath.length);
            return p;
          });
          savePinnedNotes(vaultPath, next);
          return next;
        });
        await refreshTree(vaultPath);
        setBacklinksRefresh((n) => n + 1);
        void refreshGitStatus(vaultPath);
      } catch (e) {
        showToast(String(e), "error");
      }
    },
    [vaultPath, saveAllDirtyTabs, refreshTree, refreshGitStatus, showToast],
  );

  const handleDelete = useCallback(
    async (relPath: string, isDir: boolean) => {
      if (!vaultPath) return;
      try {
        await deleteEntry(vaultPath, relPath);
        setTabs((prev) => {
          const remaining = prev.filter((t) =>
            isDir
              ? t.path !== relPath && !t.path.startsWith(`${relPath}/`)
              : t.path !== relPath,
          );
          if (
            activePath &&
            (activePath === relPath ||
              (isDir && activePath.startsWith(`${relPath}/`)))
          ) {
            setActivePath(remaining[remaining.length - 1]?.path ?? null);
          }
          return remaining;
        });
        setSplitPath((curr) => {
          if (
            curr &&
            (curr === relPath || (isDir && curr.startsWith(`${relPath}/`)))
          ) {
            return null;
          }
          return curr;
        });
        setPinnedPaths((prev) => {
          const next = prev.filter((p) =>
            isDir
              ? p !== relPath && !p.startsWith(`${relPath}/`)
              : p !== relPath,
          );
          savePinnedNotes(vaultPath, next);
          return next;
        });
        await refreshTree(vaultPath);
        setBacklinksRefresh((n) => n + 1);
        void refreshGitStatus(vaultPath);
      } catch (e) {
        showToast(String(e), "error");
      }
    },
    [vaultPath, activePath, refreshTree, refreshGitStatus, showToast],
  );

  const handleSyncNow = useCallback(
    async (commitMessage?: string) => {
      if (!vaultPath || syncing) return;
      setSyncing(true);
      try {
        await saveAllDirtyTabs();
        const result = await gitSync(
          vaultPath,
          commitMessage,
          activeVault?.sshKeyPath ?? null,
        );
        setLastSyncResult(result);

        if (result.hasConflicts) {
          setLastSyncText(result.summary);
          showToast(result.summary, "error");
          setGitModalOpen(true);
        } else {
          const time = new Date().toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          });
          setLastSyncText(`Synced ${time}`);
          showToast(result.summary);
        }

        // Reload tree and refresh open tabs from disk in case pull updated them
        await refreshTree(vaultPath);
        await refreshGitStatus(vaultPath);

        const refreshed = await Promise.all(
          tabsRef.current.map(async (tab) => {
            try {
              const disk = await readNote(vaultPath, tab.path);
              return { ...tab, content: disk, savedContent: disk };
            } catch {
              return tab;
            }
          }),
        );
        setTabs(refreshed);
      } catch (e) {
        const msg = String(e);
        setLastSyncResult({
          success: false,
          summary: msg,
          committed: false,
          pulled: false,
          pushed: false,
          hasConflicts: false,
          conflictedFiles: [],
          logs: [msg],
        });
        showToast(`Git sync error: ${msg}`, "error");
      } finally {
        setSyncing(false);
      }
    },
    [
      vaultPath,
      activeVault?.sshKeyPath,
      syncing,
      saveAllDirtyTabs,
      refreshTree,
      refreshGitStatus,
      showToast,
    ],
  );

  // Load vault whenever vaultPath changes
  useEffect(() => {
    if (!vaultPath || previewMode) return;
    setTabs([]);
    setActivePath(null);
    setSplitPath(null);
    setPinnedPaths(loadPinnedNotes(vaultPath));
    setLastSyncText(previewMode ? "Synced 14:40" : null);
    setLastSyncResult(null);
    setSyncReminderDismissed(false);

    let cancelled = false;
    (async () => {
      const loadedTree = await refreshTree(vaultPath);
      if (cancelled || !loadedTree) return;

      // Run Git status asynchronously in parallel so opening notes/terminal is instant
      void refreshGitStatus(vaultPath);

      const firstNotes = flattenNotes(loadedTree);
      const validPaths = new Set(firstNotes.map((n) => n.path));
      const saved = loadVaultTabs(vaultPath);
      const restorable = (saved?.paths ?? []).filter((p) => validPaths.has(p));

      if (restorable.length > 0) {
        const loadedTabs: OpenTab[] = [];
        for (const p of restorable) {
          try {
            const content = await readNote(vaultPath, p);
            loadedTabs.push({
              path: p,
              name: p.split("/").pop() ?? p,
              content,
              savedContent: content,
            });
          } catch {
            // skip unreadable note
          }
        }
        if (!cancelled && loadedTabs.length > 0) {
          setTabs(loadedTabs);
          const restoredActive =
            saved?.activePath &&
            loadedTabs.some((t) => t.path === saved.activePath)
              ? saved.activePath
              : loadedTabs[0].path;
          setActivePath(restoredActive);
        }
      } else if (firstNotes.length > 0) {
        const preferred =
          firstNotes.find((n) => n.basename.toLowerCase() === "welcome") ??
          firstNotes.find((n) => n.basename.toLowerCase() === "readme") ??
          firstNotes[0];
        await openNote(preferred.path);
      }

      if (settings.syncOnOpen) {
        void handleSyncNow();
      }
    })();

    return () => {
      cancelled = true;
    };
    // Only re-run when switching vaults
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vaultPath]);

  // Periodic auto-sync
  useEffect(() => {
    if (!vaultPath || !settings.autoSyncEnabled || !git?.isRepo) return;
    const ms = Math.max(1, settings.autoSyncIntervalMinutes) * 60 * 1000;
    const id = window.setInterval(() => {
      if (!syncing && !(git.isRebasing || git.conflictedFiles.length > 0)) {
        void handleSyncNow();
      }
    }, ms);
    return () => window.clearInterval(id);
  }, [
    vaultPath,
    settings.autoSyncEnabled,
    settings.autoSyncIntervalMinutes,
    git?.isRepo,
    git?.isRebasing,
    git?.conflictedFiles.length,
    syncing,
    handleSyncNow,
  ]);

  const closeVaultScopedModals = useCallback(() => {
    setSecretNotesOpen(false);
    setHistoryOpen(false);
    setTemplateModalOpen(false);
    setQuickSwitcherOpen(false);
  }, []);

  const handleSelectVault = useCallback(
    async (vaultId: string) => {
      if (activeVault?.id === vaultId) return;
      await saveAllDirtyTabs();
      closeVaultScopedModals();
      try {
        const next = await setActiveVault(vaultId);
        applyVaultsState(next);
        const switched = next.vaults.find((v) => v.id === vaultId);
        if (switched) showToast(`Switched to "${switched.name}"`);
      } catch (e) {
        showToast(`Failed to switch vault: ${String(e)}`, "error");
      }
    },
    [activeVault?.id, saveAllDirtyTabs, closeVaultScopedModals, applyVaultsState, showToast],
  );

  const handleOpenVaultPicker = useCallback(async () => {
    const picked = await pickVaultFolder();
    if (!picked) return;
    await saveAllDirtyTabs();
    closeVaultScopedModals();
    try {
      const next = await registerVault(picked, undefined, null, true);
      applyVaultsState(next);
      const added = next.vaults.find((v) => v.id === next.activeVaultId);
      if (added) showToast(`Opened vault "${added.name}"`);
    } catch (e) {
      showToast(`Failed to open vault: ${String(e)}`, "error");
    }
  }, [saveAllDirtyTabs, closeVaultScopedModals, applyVaultsState, showToast]);

  const handleRenameVault = useCallback(
    async (vaultId: string, name: string) => {
      const next = await renameVault(vaultId, name);
      setVaultsState(next);
    },
    [],
  );

  const handleSetVaultSshKey = useCallback(
    async (vaultId: string, sshKeyPath: string | null) => {
      const next = await setVaultSshKey(vaultId, sshKeyPath);
      setVaultsState(next);
      const target = next.vaults.find((v) => v.id === vaultId);
      if (target && target.path === vaultPath) {
        void refreshGitStatus(target.path);
      }
    },
    [vaultPath, refreshGitStatus],
  );

  const handleRemoveVault = useCallback(
    async (vaultId: string) => {
      const removingActive = activeVault?.id === vaultId;
      if (removingActive) {
        await saveAllDirtyTabs();
        closeVaultScopedModals();
      }
      const next = await removeVault(vaultId);
      if (removingActive) {
        applyVaultsState(next);
      } else {
        setVaultsState(next);
      }
    },
    [activeVault?.id, saveAllDirtyTabs, closeVaultScopedModals, applyVaultsState],
  );

  const handleClonedVault = useCallback(
    async (nextState: VaultsState) => {
      await saveAllDirtyTabs();
      closeVaultScopedModals();
      applyVaultsState(nextState);
      const active = nextState.vaults.find(
        (v) => v.id === nextState.activeVaultId,
      );
      showToast(
        active
          ? `Cloned and opened "${active.name}"`
          : "Repository cloned and opened",
      );
    },
    [saveAllDirtyTabs, closeVaultScopedModals, applyVaultsState, showToast],
  );

  const handleNoteContentChange = useCallback(
    (targetPath: string, nextContent: string) => {
      setTabs((prev) =>
        prev.map((t) =>
          t.path === targetPath ? { ...t, content: nextContent } : t,
        ),
      );

      const existingTimer = saveTimersRef.current.get(targetPath);
      if (existingTimer) window.clearTimeout(existingTimer);
      const timer = window.setTimeout(() => {
        void saveTabNow(targetPath, nextContent);
      }, 800);
      saveTimersRef.current.set(targetPath, timer);
    },
    [saveTabNow],
  );

  const handleEditorChange = useCallback(
    (nextContent: string) => {
      if (!activePath) return;
      handleNoteContentChange(activePath, nextContent);
    },
    [activePath, handleNoteContentChange],
  );

  const handleToggleReadingCheckboxFor = useCallback(
    (targetPath: string, currentContent: string, checkboxIndex: number, checked: boolean) => {
      let current = 0;
      const updated = currentContent.replace(
        /^(\s*[-*+]\s+\[)([ xX])(\])/gm,
        (full, prefix: string, _box: string, suffix: string) => {
          if (current++ === checkboxIndex) {
            return `${prefix}${checked ? "x" : " "}${suffix}`;
          }
          return full;
        },
      );
      handleNoteContentChange(targetPath, updated);
    },
    [handleNoteContentChange],
  );

  const handleToggleReadingCheckbox = useCallback(
    (checkboxIndex: number, checked: boolean) => {
      if (!activeTab) return;
      handleToggleReadingCheckboxFor(activeTab.path, activeTab.content, checkboxIndex, checked);
    },
    [activeTab, handleToggleReadingCheckboxFor],
  );

  const handleRestoreHistoryVersion = useCallback(
    async (restoredContent: string, commitHash: string) => {
      if (!activePath) return;
      setTabs((prev) =>
        prev.map((t) =>
          t.path === activePath ? { ...t, content: restoredContent } : t,
        ),
      );
      await saveTabNow(activePath, restoredContent);
      showToast(`Restored version ${commitHash}`);
    },
    [activePath, saveTabNow, showToast],
  );

  const handleCloseTab = useCallback(
    (path: string) => {
      void saveTabNow(path);
      setTabs((prev) => {
        const idx = prev.findIndex((t) => t.path === path);
        const next = prev.filter((t) => t.path !== path);
        if (activePath === path) {
          const fallback = next[Math.min(idx, next.length - 1)]?.path ?? null;
          setActivePath(fallback);
        }
        return next;
      });
    },
    [activePath, saveTabNow],
  );

  const handleQuickNewNote = useCallback(() => {
    const base = "Untitled";
    const existing = new Set(notes.map((n) => n.path.toLowerCase()));
    let candidate = `${base}.md`;
    let n = 1;
    while (existing.has(candidate.toLowerCase())) {
      candidate = `${base} ${n++}.md`;
    }
    void handleCreateNote(candidate);
  }, [notes, handleCreateNote]);

  const handleRestoredVault = useCallback(
    async (destVaultPath: string, switchToVault: boolean) => {
      if (switchToVault) {
        await saveAllDirtyTabs();
        closeVaultScopedModals();
        const next = await registerVault(destVaultPath, undefined, null, true);
        applyVaultsState(next);
        showToast("Backup restored and vault opened");
        return;
      }

      if (vaultPath) {
        await refreshTree(vaultPath);
        await refreshGitStatus(vaultPath);
        const refreshed = await Promise.all(
          tabsRef.current.map(async (tab) => {
            try {
              const disk = await readNote(vaultPath, tab.path);
              return { ...tab, content: disk, savedContent: disk };
            } catch {
              return tab;
            }
          }),
        );
        setTabs(refreshed);
        showToast("Backup restored into current vault");
      }
    },
    [
      vaultPath,
      saveAllDirtyTabs,
      closeVaultScopedModals,
      applyVaultsState,
      refreshTree,
      refreshGitStatus,
      showToast,
    ],
  );

  const handleUpdateTerminalSettings = useCallback(
    (patch: Partial<TerminalSettings>) => {
      setTerminalSettings((prev) => {
        const next = { ...prev, ...patch };
        saveTerminalSettings(next);
        return next;
      });
    },
    [],
  );

  const vaultFolders = useMemo(() => {
    const folders: string[] = [];
    const walk = (nodes: FileNode[]) => {
      for (const node of nodes) {
        if (node.isDir) {
          folders.push(node.path);
          walk(node.children);
        }
      }
    };
    walk(tree);
    return folders;
  }, [tree]);

  const handleCreateNoteFromTerminal = useCallback(
    async (options: {
      title: string;
      folder: string;
      content: string;
      openAfter: boolean;
    }) => {
      if (!vaultPath) {
        showToast("Open a vault first to create notes", "error");
        return;
      }
      const cleanFolder = options.folder.trim().replace(/^\/+|\/+$/g, "");
      const baseName = options.title.trim().replace(/\.md$/i, "") || "Terminal Note";
      const existing = new Set(notes.map((n) => n.path.toLowerCase()));

      let candidate = normalizeNewNotePath(
        cleanFolder ? `${cleanFolder}/${baseName}.md` : `${baseName}.md`,
      );
      let suffix = 1;
      while (existing.has(candidate.toLowerCase())) {
        candidate = normalizeNewNotePath(
          cleanFolder
            ? `${cleanFolder}/${baseName} ${suffix}.md`
            : `${baseName} ${suffix}.md`,
        );
        suffix += 1;
      }

      if (cleanFolder) {
        try {
          await createFolder(vaultPath, cleanFolder);
        } catch {
          // folder may already exist
        }
      }

      const created = await createNote(vaultPath, candidate, options.content);
      await refreshTree(vaultPath);
      await refreshGitStatus(vaultPath);
      setBacklinksRefresh((n) => n + 1);

      if (options.openAfter) {
        await openNote(created);
        setWorkspaceView((prev) => (prev === "terminal" ? "split" : prev));
      }
      showToast(`Created note: ${created}`);
    },
    [vaultPath, notes, refreshTree, refreshGitStatus, openNote, showToast],
  );

  // Discover default shell, vibrancy capability, and system monospace fonts (desktop only, non-blocking)
  useEffect(() => {
    if (!terminalAvailable) return;
    getTerminalEnvInfo()
      .then((info) => {
        if (info) setTerminalEnvInfo(info);
      })
      .catch(() => {});

    // Defer font directory scan slightly so initial window paint & startup stay instant
    const fontTimer = window.setTimeout(() => {
      listMonospaceFonts()
        .then((fonts) => setSystemMonospaceFonts(fonts))
        .catch(() => {});
    }, 650);

    return () => {
      window.clearTimeout(fontTimer);
      destroyAllTerminalSessions();
      disposeTerminalEventListeners();
      void setWindowVibrancy(false).catch(() => {});
    };
  }, [terminalAvailable]);

  // Real window transparency + OS vibrancy when Terminal is visible with opacity < 100%
  const isTransparentWindowActive =
    terminalAvailable &&
    !isLocked &&
    Boolean(vaultPath) &&
    workspaceView !== "notes" &&
    terminalSettings.opacity < 0.995;

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.classList.toggle(
      "mv-transparent-window",
      isTransparentWindowActive,
    );
    if (!terminalAvailable) return;
    const enableVibrancy =
      isTransparentWindowActive && terminalSettings.vibrancy;
    void setWindowVibrancy(enableVibrancy).catch(() => {});
  }, [
    terminalAvailable,
    isTransparentWindowActive,
    terminalSettings.vibrancy,
  ]);

  const handleDragNotesTerminalDivider = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const container = workspaceSplitContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    if (rect.width <= 0) return;

    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    let rafId = 0;
    const onMove = (moveEvent: MouseEvent) => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        const next = (moveEvent.clientX - rect.left) / rect.width;
        setNotesTerminalSplitRatio(Math.min(0.78, Math.max(0.22, next)));
      });
    };
    const onUp = () => {
      cancelAnimationFrame(rafId);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }, []);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isLocked) return;
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const key = e.key.toLowerCase();

      // Toggle Terminal workspace (Cmd/Ctrl+`) or Split Notes+Terminal (Cmd/Ctrl+Shift+`)
      if (
        terminalAvailable &&
        vaultPath &&
        !e.altKey &&
        (e.key === "`" || e.code === "Backquote")
      ) {
        e.preventDefault();
        if (e.shiftKey) {
          setWorkspaceView((v) => (v === "split" ? "notes" : "split"));
        } else {
          setWorkspaceView((v) => (v === "notes" ? "terminal" : "notes"));
        }
        return;
      }

      if (key === "," && !e.shiftKey) {
        e.preventDefault();
        setSettingsOpen((v) => !v);
        return;
      }

      // Never let Notes shortcuts hijack keys when focused in the Terminal
      const target = e.target as HTMLElement | null;
      const inTerminal =
        workspaceView === "terminal" ||
        Boolean(target?.closest(".xterm")) ||
        Boolean(target?.closest("[data-mv-terminal-root]"));
      if (inTerminal) return;

      if (key === "\\" && !e.shiftKey) {
        e.preventDefault();
        if (activePath) void handleToggleSplit();
      } else if (key === "b" && e.shiftKey) {
        e.preventDefault();
        setSidebarOpen((v) => {
          const next = !v;
          try {
            localStorage.setItem("markvault:sidebarOpen", String(next));
          } catch {
            // ignore
          }
          return next;
        });
      } else if (key === "v" && e.shiftKey) {
        e.preventDefault();
        if (vaultPath) {
          setSidebarOpen(true);
          setVaultMenuToggleToken((t) => t + 1);
        }
      } else if (key === "h" && e.shiftKey) {
        e.preventDefault();
        if (vaultPath) setSecretNotesOpen((v) => !v);
      } else if (key === "g" && e.shiftKey) {
        e.preventDefault();
        if (vaultPath && activePath && git?.isRepo) setHistoryOpen((v) => !v);
      } else if (key === "n" && e.shiftKey) {
        e.preventDefault();
        if (vaultPath) setTemplateModalOpen((v) => !v);
      } else if (key === "l" && !e.shiftKey && lockStatus.enabled) {
        e.preventDefault();
        handleLockNow();
      } else if (key === "o" && !e.shiftKey) {
        e.preventDefault();
        if (vaultPath) setQuickSwitcherOpen((v) => !v);
      } else if (key === "f" && e.shiftKey) {
        e.preventDefault();
        if (vaultPath) {
          setSidebarOpen(true);
          setSidebarTab("search");
          setSearchFocusToken((t) => t + 1);
        }
      } else if (key === "e" && !e.shiftKey) {
        e.preventDefault();
        setMode((m) => (m === "live" ? "reading" : m === "reading" ? "source" : "live"));
      } else if (key === "s" && e.shiftKey) {
        e.preventDefault();
        if (vaultPath) void handleSyncNow();
      } else if (key === "s" && !e.shiftKey) {
        e.preventDefault();
        if (activePath) {
          void saveTabNow(activePath);
          showToast("Saved");
        }
      } else if (key === "n" && !e.shiftKey) {
        e.preventDefault();
        if (vaultPath) handleQuickNewNote();
      } else if (key === "w" && !e.shiftKey) {
        if (activePath) {
          e.preventDefault();
          handleCloseTab(activePath);
        }
      } else if (key === "g" && !e.shiftKey) {
        e.preventDefault();
        if (vaultPath) setGitModalOpen((v) => !v);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    isLocked,
    lockStatus.enabled,
    terminalAvailable,
    workspaceView,
    vaultPath,
    activePath,
    git?.isRepo,
    handleToggleSplit,
    handleSyncNow,
    saveTabNow,
    handleQuickNewNote,
    handleCloseTab,
    handleLockNow,
    showToast,
  ]);

  if (!lockReady) {
    return <div className="h-full w-full bg-[#18181b]" />;
  }

  if (isLocked) {
    return <LockScreen onUnlocked={() => setIsLocked(false)} />;
  }

  if (!vaultsReady) {
    return <div className="h-full w-full bg-[#18181b]" />;
  }

  if (!vaultPath) {
    return (
      <>
        <WelcomeScreen
          onOpenVault={() => void handleOpenVaultPicker()}
          onCloneVault={() => setCloneModalOpen(true)}
          onOpenRestore={() => openSettings("backup")}
          onOpenSettings={() => openSettings("vaults")}
          vaults={vaultsState.vaults}
          onSelectVault={(id) => void handleSelectVault(id)}
          onRemoveVault={(id) => void handleRemoveVault(id)}
        />
        <CloneVaultModal
          open={cloneModalOpen}
          onClose={() => setCloneModalOpen(false)}
          onCloned={(next) => void handleClonedVault(next)}
        />
        <SettingsModal
          open={settingsOpen}
          initialTab={settingsTab}
          vaultPath={null}
          vaults={vaultsState.vaults}
          activeVault={null}
          git={null}
          settings={settings}
          lockStatus={lockStatus}
          mcpStatus={mcpStatus}
          onClose={() => setSettingsOpen(false)}
          onSelectVault={(id) => void handleSelectVault(id)}
          onAddVault={handleOpenVaultPicker}
          onCloneVault={() => setCloneModalOpen(true)}
          onRenameVault={handleRenameVault}
          onSetVaultSshKey={handleSetVaultSshKey}
          onRemoveVault={handleRemoveVault}
          onUpdateSettings={updateSettings}
          onUpdateLockStatus={setLockStatus}
          onUpdateMcpStatus={setMcpStatus}
          onLockNow={handleLockNow}
          onBeforeBackup={saveAllDirtyTabs}
          onRestoredVault={handleRestoredVault}
          onOpenGitModal={() => setGitModalOpen(true)}
        />
      </>
    );
  }

  const toggleSidebar = () => {
    setSidebarOpen((v) => {
      const next = !v;
      try {
        localStorage.setItem("markvault:sidebarOpen", String(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleSelectSidebarTab = (tab: "files" | "search" | "tags") => {
    if (sidebarOpen && sidebarTab === tab) {
      toggleSidebar();
      return;
    }
    setSidebarTab(tab);
    if (!sidebarOpen) {
      setSidebarOpen(true);
      try {
        localStorage.setItem("markvault:sidebarOpen", "true");
      } catch {
        // ignore
      }
    }
    if (tab === "search") {
      setSearchFocusToken((t) => t + 1);
    }
  };

  const activeTerminalTheme =
    TERMINAL_THEMES[terminalSettings.theme] ?? TERMINAL_THEMES.markvault;
  const unifiedTopBarBg =
    workspaceView === "terminal" && isTransparentWindowActive
      ? hexToRgba(
          activeTerminalTheme.chromeHex,
          Math.min(1, terminalSettings.opacity + 0.06),
        )
      : undefined;

  return (
    <div
      className={`flex h-full w-full flex-col overflow-hidden text-[#dcddde] ${
        isTransparentWindowActive ? "bg-transparent" : "bg-[#1e1e1e]"
      }`}
    >
      {/* Unified Window Titlebar + Workspace Switcher + Active Tabs (Single 40px Bar) */}
      <header
        data-tauri-drag-region
        className={`relative z-30 flex h-10 shrink-0 items-center gap-2 border-b pr-2.5 select-none ${
          isMacDesktop ? "pl-[78px]" : "pl-2.5"
        } ${
          workspaceView === "terminal" && isTransparentWindowActive
            ? "border-white/[0.08] backdrop-blur-md"
            : "border-white/[0.06] bg-[#141417]"
        }`}
        style={unifiedTopBarBg ? { backgroundColor: unifiedTopBarBg } : undefined}
      >
        {/* Single Source of Truth Workspace Mode Switcher */}
        {terminalAvailable && (
          <>
            <div
              className="flex shrink-0 items-center rounded-md bg-white/[0.05] p-0.5 text-[11px]"
              title="Switch workspace (Cmd/Ctrl+` for Terminal, Cmd/Ctrl+Shift+` for Split)"
            >
              <button
                type="button"
                onClick={() => setWorkspaceView("notes")}
                className={`flex cursor-pointer items-center gap-1 rounded px-2 py-1 font-medium transition ${
                  workspaceView === "notes"
                    ? "bg-white/[0.13] text-zinc-100 shadow-xs"
                    : "text-zinc-400 hover:text-zinc-100"
                }`}
              >
                <FileText className="h-3 w-3" />
                <span className="hidden sm:inline">Notes</span>
              </button>
              <button
                type="button"
                onClick={() => setWorkspaceView("split")}
                className={`flex cursor-pointer items-center gap-1 rounded px-2 py-1 font-medium transition ${
                  workspaceView === "split"
                    ? "bg-white/[0.13] text-zinc-100 shadow-xs"
                    : "text-zinc-400 hover:text-zinc-100"
                }`}
              >
                <PanelLeft className="h-3 w-3" />
                <span className="hidden sm:inline">Split</span>
              </button>
              <button
                type="button"
                onClick={() => setWorkspaceView("terminal")}
                className={`flex cursor-pointer items-center gap-1 rounded px-2 py-1 font-medium transition ${
                  workspaceView === "terminal"
                    ? "bg-orange-500/25 text-orange-200 shadow-xs"
                    : "text-zinc-400 hover:text-zinc-100"
                }`}
              >
                <TerminalIcon className="h-3 w-3 text-orange-400" />
                <span className="hidden sm:inline">Terminal</span>
                {terminalPaneCount > 0 && workspaceView !== "terminal" && (
                  <span className="rounded bg-orange-500/25 px-1 font-mono text-[9.5px] text-orange-200">
                    {terminalPaneCount}
                  </span>
                )}
              </button>
            </div>
            <div className="h-4 w-px shrink-0 bg-white/[0.08]" />
          </>
        )}

        {/* Inline Active Tabs: Notes TabBar in Notes/Split, or Terminal TabBar via portal in Terminal mode */}
        {workspaceView === "terminal" ? (
          <div
            ref={setTopBarSlotEl}
            className="flex h-full min-w-0 flex-1 items-center"
          />
        ) : (
          <TabBar
            tabs={tabs}
            activePath={activePath}
            mode={mode}
            splitOpen={Boolean(splitPath)}
            canShowHistory={Boolean(git?.isRepo)}
            onSelectTab={setActivePath}
            onCloseTab={handleCloseTab}
            onNewNote={handleQuickNewNote}
            onChangeMode={setMode}
            onToggleSplit={() => void handleToggleSplit()}
            onOpenHistory={() => setHistoryOpen(true)}
          />
        )}
      </header>

      {/* Main Body: Slim ActivityRail + Workspace Split Area */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <ActivityRail
          workspaceView={workspaceView}
          sidebarOpen={sidebarOpen}
          sidebarTab={sidebarTab}
          mcpStatus={mcpStatus}
          lockStatus={lockStatus}
          translucent={workspaceView === "terminal" && isTransparentWindowActive}
          onToggleSidebar={toggleSidebar}
          onSelectSidebarTab={handleSelectSidebarTab}
          onOpenSecretNotes={() => setSecretNotesOpen(true)}
          onOpenSettings={openSettings}
          onLockNow={handleLockNow}
        />

        <div
          ref={workspaceSplitContainerRef}
          className="flex min-h-0 min-w-0 flex-1 overflow-hidden"
        >
          {/* Notes Workspace (hidden in full Terminal mode; resizable left pane in Split mode) */}
          <div
            className={
              workspaceView === "terminal"
                ? "hidden"
                : "flex min-h-0 min-w-0 overflow-hidden bg-[#1e1e1e]"
            }
            style={
              workspaceView === "split"
                ? {
                    flexBasis: `${notesTerminalSplitRatio * 100}%`,
                    flexGrow: 0,
                    flexShrink: 0,
                  }
                : { flex: 1 }
            }
          >
            {sidebarOpen && (
              <Sidebar
                vaultPath={vaultPath}
                activeVault={activeVault}
                vaults={vaultsState.vaults}
                vaultMenuToggleToken={vaultMenuToggleToken}
                tree={tree}
                activePath={activePath}
                dirtyPaths={dirtyPaths}
                conflictedPaths={conflictedPaths}
                pinnedPaths={pinnedPaths}
                sidebarTab={sidebarTab}
                searchFocusToken={searchFocusToken}
                tagsRefreshToken={backlinksRefresh}
                onSelectVault={(id) => void handleSelectVault(id)}
                onAddVault={() => void handleOpenVaultPicker()}
                onCloneVault={() => setCloneModalOpen(true)}
                onRefresh={() => {
                  void refreshTree(vaultPath);
                  void refreshGitStatus(vaultPath);
                  setBacklinksRefresh((n) => n + 1);
                }}
                onOpenNote={(p, line) => void openNote(p, line)}
                onTogglePin={handleTogglePin}
                onOpenTemplates={() => setTemplateModalOpen(true)}
                onCreateNote={async (rel) => {
                  await handleCreateNote(rel);
                }}
                onCreateFolder={handleCreateFolder}
                onRename={handleRename}
                onDelete={handleDelete}
                onOpenSettings={openSettings}
              />
            )}

            <main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[#1e1e1e]">

          <div className="flex min-h-0 flex-1 overflow-hidden">
            {/* Primary Pane */}
            <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
              <div className="relative min-h-0 flex-1 overflow-hidden">
                {activeTab ? (
                  mode === "reading" ? (
                    <ReadingView
                      content={activeTab.content}
                      onOpenWikilink={(t) => void handleOpenWikilink(t)}
                      onToggleCheckbox={handleToggleReadingCheckbox}
                    />
                  ) : (
                    <Editor
                      docKey={`primary:${vaultPath}:${activeTab.path}`}
                      content={activeTab.content}
                      mode={mode}
                      notes={notes}
                      jumpToLine={jumpToLine}
                      onChange={handleEditorChange}
                      onOpenWikilink={(t) => void handleOpenWikilink(t)}
                    />
                  )
                ) : (
                  <div className="flex h-full flex-col items-center justify-center gap-4 text-zinc-500">
                    <p className="text-sm">No note is open</p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleQuickNewNote}
                        className="flex cursor-pointer items-center gap-1.5 rounded-lg bg-orange-600/20 px-3 py-1.5 text-xs font-medium text-orange-300 ring-1 ring-orange-500/30 hover:bg-orange-600/30"
                      >
                        <FilePlus className="h-3.5 w-3.5" />
                        New Note (Ctrl/Cmd+N)
                      </button>
                      <button
                        type="button"
                        onClick={() => setQuickSwitcherOpen(true)}
                        className="flex cursor-pointer items-center gap-1.5 rounded-lg bg-white/5 px-3 py-1.5 text-xs font-medium text-zinc-300 hover:bg-white/10"
                      >
                        <Search className="h-3.5 w-3.5" />
                        Quick Switcher (Ctrl/Cmd+O)
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {activeTab && (
                <BacklinksBar
                  vaultPath={vaultPath}
                  activePath={activeTab.path}
                  refreshToken={backlinksRefresh}
                  onOpenBacklink={(p, line) => void openNote(p, line)}
                />
              )}
            </div>

            {/* Secondary Split Pane */}
            {splitPath && splitTab && (
              <div className="flex min-w-0 flex-1 flex-col overflow-hidden border-l border-[#2a2a30] bg-[#1c1c1e]">
                <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-[#2a2a30] bg-[#17171a] px-2.5">
                  <select
                    value={splitPath}
                    onChange={(e) => void handleSelectSplitNote(e.target.value)}
                    className="min-w-0 max-w-[260px] flex-1 cursor-pointer truncate rounded border border-[#2e2e36] bg-[#121216] px-2 py-1 text-xs text-zinc-200 outline-none focus:border-orange-500"
                    title="Select note for split pane"
                  >
                    {notes.map((n) => (
                      <option key={n.path} value={n.path}>
                        {n.path}
                      </option>
                    ))}
                  </select>

                  <div className="flex items-center gap-1.5">
                    <div className="flex items-center rounded-md border border-[#2d2d34] bg-[#141417] p-0.5 text-[10.5px]">
                      <button
                        type="button"
                        onClick={() => setSplitMode("live")}
                        className={`flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 transition ${
                          splitMode === "live"
                            ? "bg-orange-600/30 text-orange-200"
                            : "text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        <Eye className="h-3 w-3" />
                        Live
                      </button>
                      <button
                        type="button"
                        onClick={() => setSplitMode("source")}
                        className={`flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 transition ${
                          splitMode === "source"
                            ? "bg-orange-600/30 text-orange-200"
                            : "text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        <Code2 className="h-3 w-3" />
                        Src
                      </button>
                      <button
                        type="button"
                        onClick={() => setSplitMode("reading")}
                        className={`flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 transition ${
                          splitMode === "reading"
                            ? "bg-orange-600/30 text-orange-200"
                            : "text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        <BookOpen className="h-3 w-3" />
                        Read
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => setSplitPath(null)}
                      title="Close split view"
                      className="cursor-pointer rounded p-1 text-zinc-500 hover:bg-white/10 hover:text-zinc-200"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="relative min-h-0 flex-1 overflow-hidden">
                  {splitMode === "reading" ? (
                    <ReadingView
                      content={splitTab.content}
                      onOpenWikilink={(t) => void handleOpenSplitWikilink(t)}
                      onToggleCheckbox={(idx, checked) =>
                        handleToggleReadingCheckboxFor(
                          splitTab.path,
                          splitTab.content,
                          idx,
                          checked,
                        )
                      }
                    />
                  ) : (
                    <Editor
                      docKey={`split:${vaultPath}:${splitTab.path}`}
                      content={splitTab.content}
                      mode={splitMode}
                      notes={notes}
                      onChange={(next) =>
                        handleNoteContentChange(splitTab.path, next)
                      }
                      onOpenWikilink={(t) => void handleOpenSplitWikilink(t)}
                    />
                  )}
                </div>
              </div>
            )}
          </div>
          </main>
        </div>

        {/* Draggable divider between Notes and Terminal in Split mode */}
        {terminalAvailable && workspaceView === "split" && (
          <div
            role="separator"
            aria-orientation="vertical"
            title="Drag to resize Notes / Terminal · Double-click to reset 50/50"
            onMouseDown={handleDragNotesTerminalDivider}
            onDoubleClick={() => setNotesTerminalSplitRatio(0.5)}
            className="relative z-10 w-[3px] shrink-0 cursor-col-resize bg-[#2e2e36] transition-colors hover:bg-orange-500/80 active:bg-orange-500"
          >
            <div className="absolute inset-y-0 -left-1.5 -right-1.5" />
          </div>
        )}

        {/* Integrated Multi-Tab Split Terminal (kept mounted so PTYs stay alive) */}
        {terminalAvailable && (
          <TerminalWorkspace
            visible={workspaceView !== "notes"}
            workspaceView={workspaceView}
            topBarPortalEl={topBarSlotEl}
            vaultPath={vaultPath}
            vaultFolders={vaultFolders}
            settings={terminalSettings}
            envInfo={terminalEnvInfo}
            systemFonts={systemMonospaceFonts}
            onChangeWorkspaceView={setWorkspaceView}
            onUpdateSettings={handleUpdateTerminalSettings}
            onPaneCountChange={setTerminalPaneCount}
            onCreateNoteFromTerminal={handleCreateNoteFromTerminal}
          />
        )}
        </div>
      </div>

      <StatusBar
        activeVault={activeVault}
        git={git}
        syncing={syncing}
        lastSyncText={lastSyncText}
        settings={settings}
        activeContent={activeTab?.content ?? null}
        mode={mode}
        workspaceView={workspaceView}
        translucent={workspaceView === "terminal" && isTransparentWindowActive}
        onSyncNow={() => void handleSyncNow()}
        onOpenGitModal={() => setGitModalOpen(true)}
        onOpenSettings={openSettings}
      />

      <SecretNotesModal
        open={secretNotesOpen}
        vaultPath={vaultPath}
        onClose={() => setSecretNotesOpen(false)}
        onVaultChanged={() => void refreshGitStatus(vaultPath)}
      />

      <HistoryModal
        open={historyOpen}
        vaultPath={vaultPath}
        filePath={activePath}
        onClose={() => setHistoryOpen(false)}
        onRestoreVersion={handleRestoreHistoryVersion}
      />

      <TemplateModal
        open={templateModalOpen}
        vaultPath={vaultPath}
        notes={notes}
        onClose={() => setTemplateModalOpen(false)}
        onCreateFromTemplate={handleCreateNote}
        onVaultChanged={() => {
          void refreshTree(vaultPath);
          void refreshGitStatus(vaultPath);
        }}
      />

      <CloneVaultModal
        open={cloneModalOpen}
        onClose={() => setCloneModalOpen(false)}
        onCloned={(next) => void handleClonedVault(next)}
      />

      <SettingsModal
        open={settingsOpen}
        initialTab={settingsTab}
        vaultPath={vaultPath}
        vaults={vaultsState.vaults}
        activeVault={activeVault}
        git={git}
        settings={settings}
        lockStatus={lockStatus}
        mcpStatus={mcpStatus}
        terminalAvailable={terminalAvailable}
        terminalSettings={terminalSettings}
        terminalEnvInfo={terminalEnvInfo}
        systemFonts={systemMonospaceFonts}
        onUpdateTerminalSettings={handleUpdateTerminalSettings}
        onClose={() => setSettingsOpen(false)}
        onSelectVault={(id) => void handleSelectVault(id)}
        onAddVault={handleOpenVaultPicker}
        onCloneVault={() => setCloneModalOpen(true)}
        onRenameVault={handleRenameVault}
        onSetVaultSshKey={handleSetVaultSshKey}
        onRemoveVault={handleRemoveVault}
        onUpdateSettings={updateSettings}
        onUpdateLockStatus={setLockStatus}
        onUpdateMcpStatus={setMcpStatus}
        onLockNow={handleLockNow}
        onBeforeBackup={saveAllDirtyTabs}
        onRestoredVault={handleRestoredVault}
        onOpenGitModal={() => setGitModalOpen(true)}
      />

      <QuickSwitcher
        open={quickSwitcherOpen}
        notes={notes}
        onClose={() => setQuickSwitcherOpen(false)}
        onSelectNote={(p) => void openNote(p)}
        onCreateNote={(name) => void handleCreateNote(name)}
      />

      <GitModal
        open={gitModalOpen}
        vaultPath={vaultPath}
        activeVault={activeVault}
        git={git}
        syncing={syncing}
        lastSyncResult={lastSyncResult}
        settings={settings}
        onUpdateSettings={updateSettings}
        onSetVaultSshKey={async (nextKey) => {
          if (activeVault) {
            await handleSetVaultSshKey(activeVault.id, nextKey);
          } else {
            const next = await registerVault(vaultPath, undefined, nextKey, true);
            setVaultsState(next);
            void refreshGitStatus(vaultPath);
          }
        }}
        onClose={() => setGitModalOpen(false)}
        onSyncNow={handleSyncNow}
        onStatusUpdated={setGit}
        onOpenConflictedFile={(p) => void openNote(p)}
      />

      {!previewMode &&
        !syncReminderDismissed &&
        !settings.syncOnOpen &&
        !lastSyncText &&
        !syncing &&
        git?.isRepo &&
        Boolean(git.remoteUrl) && (
          <div className="fixed right-4 bottom-9 z-40 w-80 rounded-xl border border-amber-500/35 bg-[#1b1916]/95 p-3 text-xs text-zinc-200 shadow-2xl backdrop-blur-md">
            <div className="flex items-start gap-2.5">
              <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
                <GitBranch className="h-3.5 w-3.5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-amber-200">
                    Vault not synced yet
                  </span>
                  <button
                    type="button"
                    onClick={() => setSyncReminderDismissed(true)}
                    title="Dismiss reminder"
                    className="cursor-pointer rounded p-0.5 text-zinc-500 hover:bg-white/10 hover:text-zinc-200"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-400">
                  Auto-sync on startup is off for fast launch. Sync with Git as soon as possible to pull the latest notes and avoid conflicts.
                </p>
                <div className="mt-2.5 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleSyncNow()}
                    className="flex cursor-pointer items-center gap-1.5 rounded-md bg-orange-600 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-orange-500"
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>Sync Now</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSyncReminderDismissed(true);
                      openSettings("sync");
                    }}
                    className="cursor-pointer rounded-md px-2 py-1 text-[11px] text-zinc-400 transition hover:bg-white/5 hover:text-zinc-200"
                  >
                    Auto-sync settings
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

      {toast && (
        <div
          className={`fixed right-4 bottom-10 z-50 rounded-lg border px-3.5 py-2 text-xs shadow-xl ${
            toast.kind === "error"
              ? "border-red-500/40 bg-[#2a1719] text-red-200"
              : "border-[#3a3a44] bg-[#24242b] text-zinc-100"
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
