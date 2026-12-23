import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { BookOpen, Code2, Eye, FilePlus, Search, X } from "lucide-react";
import type {
  EditorMode,
  FileNode,
  GitStatus,
  GitSyncResult,
  LockStatus,
  McpStatus,
  McpVaultChangedEvent,
  OpenTab,
  SyncIntervalMinutes,
  VaultSettings,
} from "./types";
import {
  createFolder,
  createNote,
  deleteEntry,
  getDemoSnapshot,
  getLockStatus,
  getMcpStatus,
  gitStatus,
  gitSync,
  isTauriRuntime,
  listVaultTree,
  pickVaultFolder,
  readNote,
  renameEntry,
  syncMcpContext,
  writeNote,
} from "./lib/api";
import {
  flattenNotes,
  normalizeNewNotePath,
  resolveWikilink,
} from "./lib/wikilinks";
import { BacklinksBar } from "./components/BacklinksBar";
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
import { WelcomeScreen } from "./components/WelcomeScreen";

const STORAGE_LAST_VAULT = "markvault:lastVault";
const STORAGE_RECENT_VAULTS = "markvault:recentVaults";
const STORAGE_SETTINGS = "markvault:settings";
const STORAGE_PINNED_PREFIX = "markvault:pinned:";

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

function normalizeSyncInterval(value: unknown): SyncIntervalMinutes {
  const num = Number(value);
  if (num === 5 || num === 15 || num === 30 || num === 60) return num;
  if (num <= 10) return 5;
  if (num <= 22) return 15;
  if (num <= 45) return 30;
  return 60;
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
  if (isTauriRuntime() || typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("preview");
}

export function App() {
  const previewMode = useMemo(() => getBrowserPreviewMode(), []);
  const demoSnap = useMemo(
    () => (previewMode ? getDemoSnapshot() : null),
    [previewMode],
  );

  const [vaultPath, setVaultPath] = useState<string | null>(() =>
    previewMode ? "/PersonalVault" : localStorage.getItem(STORAGE_LAST_VAULT),
  );
  const [recentVaults, setRecentVaults] = useState<string[]>(loadRecentVaults);
  const [settings, setSettings] = useState<VaultSettings>(() =>
    previewMode
      ? { autoSyncEnabled: true, autoSyncIntervalMinutes: 15, syncOnOpen: false }
      : loadSettings(),
  );

  const [tree, setTree] = useState<FileNode[]>(() => demoSnap?.tree ?? []);
  const [tabs, setTabs] = useState<OpenTab[]>(() => demoSnap?.tabs ?? []);
  const [activePath, setActivePath] = useState<string | null>(
    () => demoSnap?.activePath ?? null,
  );
  const [mode, setMode] = useState<EditorMode>("live");
  const [sidebarTab, setSidebarTab] = useState<"files" | "search" | "tags">("files");
  const [searchFocusToken, setSearchFocusToken] = useState(0);
  const [jumpToLine, setJumpToLine] = useState<{ line: number; token: number } | null>(null);

  const [quickSwitcherOpen, setQuickSwitcherOpen] = useState(false);
  const [gitModalOpen, setGitModalOpen] = useState(() => previewMode === "git");
  const [settingsOpen, setSettingsOpen] = useState(
    () => previewMode === "backup" || previewMode === "mcp",
  );
  const [settingsTab, setSettingsTab] = useState<SettingsTab>(() =>
    previewMode === "backup" ? "backup" : previewMode === "mcp" ? "mcp" : "sync",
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

  const openSettings = useCallback((tab: SettingsTab = "sync") => {
    setSettingsTab(tab);
    setSettingsOpen(true);
  }, []);

  // Load App Lock status before showing any vault content
  useEffect(() => {
    if (previewMode) return;
    let cancelled = false;
    getLockStatus()
      .then((status) => {
        if (cancelled) return;
        setLockStatus(status);
        setIsLocked(status.enabled);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLockReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Load initial MCP server status
  useEffect(() => {
    let cancelled = false;
    getMcpStatus()
      .then((status) => {
        if (!cancelled) setMcpStatus(status);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Keep MCP server aware of the active vault path and lock state
  useEffect(() => {
    if (!lockReady || previewMode) return;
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
    let timerId = window.setTimeout(() => setIsLocked(true), timeoutMs);

    const resetTimer = () => {
      window.clearTimeout(timerId);
      timerId = window.setTimeout(() => setIsLocked(true), timeoutMs);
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
  }, [lockStatus.enabled, lockStatus.autoLockMinutes, isLocked]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3600);
    return () => window.clearTimeout(t);
  }, [toast]);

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
    setSettings(next);
    localStorage.setItem(STORAGE_SETTINGS, JSON.stringify(next));
  };

  const rememberVault = useCallback((path: string) => {
    localStorage.setItem(STORAGE_LAST_VAULT, path);
    setRecentVaults((prev) => {
      const next = [path, ...prev.filter((p) => p !== path)].slice(0, 6);
      localStorage.setItem(STORAGE_RECENT_VAULTS, JSON.stringify(next));
      return next;
    });
  }, []);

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
  useEffect(() => {
    if (!vaultPath || !isTauriRuntime()) return;
    let disposed = false;
    let unlisten: (() => void) | null = null;

    void listen<McpVaultChangedEvent>("mcp-vault-changed", async (event) => {
      if (disposed) return;
      const { path } = event.payload;
      await refreshTree(vaultPath);
      void refreshGitStatus(vaultPath);
      setBacklinksRefresh((n) => n + 1);

      const openTab = tabsRef.current.find((t) => t.path === path);
      if (openTab) {
        if (openTab.content === openTab.savedContent) {
          try {
            const fresh = await readNote(vaultPath, path);
            if (!disposed) {
              setTabs((prev) =>
                prev.map((t) =>
                  t.path === path
                    ? { ...t, content: fresh, savedContent: fresh }
                    : t,
                ),
              );
            }
          } catch {
            // ignore transient read errors
          }
        } else {
          showToast(`AI updated "${path}" via MCP (unsaved local edits preserved)`);
        }
      }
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
  }, [vaultPath, refreshTree, refreshGitStatus, showToast]);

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
        const result = await gitSync(vaultPath, commitMessage);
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
    [vaultPath, syncing, saveAllDirtyTabs, refreshTree, refreshGitStatus, showToast],
  );

  // Load vault whenever vaultPath changes
  useEffect(() => {
    if (!vaultPath || previewMode) return;
    rememberVault(vaultPath);
    setTabs([]);
    setActivePath(null);
    setSplitPath(null);
    setPinnedPaths(loadPinnedNotes(vaultPath));
    setLastSyncText(previewMode ? "Synced 14:40" : null);
    setLastSyncResult(null);

    let cancelled = false;
    (async () => {
      const loadedTree = await refreshTree(vaultPath);
      if (cancelled || !loadedTree) return;

      await refreshGitStatus(vaultPath);

      const firstNotes = flattenNotes(loadedTree);
      if (firstNotes.length > 0) {
        if (previewMode) {
          const arch = firstNotes.find((n) => n.path === "Architecture.md");
          if (arch) await openNote(arch.path);
        }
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

  const handleOpenVaultPicker = async () => {
    const picked = await pickVaultFolder();
    if (picked) {
      await saveAllDirtyTabs();
      setVaultPath(picked);
    }
  };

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
        setVaultPath(destVaultPath);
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
    [vaultPath, saveAllDirtyTabs, refreshTree, refreshGitStatus, showToast],
  );

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isLocked) return;
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const key = e.key.toLowerCase();

      if (key === "," && !e.shiftKey) {
        e.preventDefault();
        setSettingsOpen((v) => !v);
      } else if (key === "\\" && !e.shiftKey) {
        e.preventDefault();
        if (activePath) void handleToggleSplit();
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
        setSecretNotesOpen(false);
        setIsLocked(true);
      } else if (key === "o" && !e.shiftKey) {
        e.preventDefault();
        if (vaultPath) setQuickSwitcherOpen((v) => !v);
      } else if (key === "f" && e.shiftKey) {
        e.preventDefault();
        if (vaultPath) {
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
    vaultPath,
    activePath,
    git?.isRepo,
    handleToggleSplit,
    handleSyncNow,
    saveTabNow,
    handleQuickNewNote,
    handleCloseTab,
    showToast,
  ]);

  if (!lockReady) {
    return <div className="h-full w-full bg-[#18181b]" />;
  }

  if (isLocked) {
    return <LockScreen onUnlocked={() => setIsLocked(false)} />;
  }

  if (!vaultPath) {
    return (
      <>
        <WelcomeScreen
          onOpenVault={() => void handleOpenVaultPicker()}
          onOpenRestore={() => openSettings("backup")}
          onOpenSecurity={() => openSettings("security")}
          recentVaults={recentVaults}
          onSelectRecent={(path) => setVaultPath(path)}
        />
        <SettingsModal
          open={settingsOpen}
          initialTab={settingsTab}
          vaultPath={null}
          git={null}
          settings={settings}
          lockStatus={lockStatus}
          mcpStatus={mcpStatus}
          onClose={() => setSettingsOpen(false)}
          onUpdateSettings={updateSettings}
          onUpdateLockStatus={setLockStatus}
          onUpdateMcpStatus={setMcpStatus}
          onLockNow={() => setIsLocked(true)}
          onBeforeBackup={saveAllDirtyTabs}
          onRestoredVault={handleRestoredVault}
          onOpenGitModal={() => setGitModalOpen(true)}
        />
      </>
    );
  }

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[#1e1e1e] text-[#dcddde]">
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar
          vaultPath={vaultPath}
          tree={tree}
          activePath={activePath}
          dirtyPaths={dirtyPaths}
          conflictedPaths={conflictedPaths}
          pinnedPaths={pinnedPaths}
          sidebarTab={sidebarTab}
          onChangeTab={setSidebarTab}
          searchFocusToken={searchFocusToken}
          tagsRefreshToken={backlinksRefresh}
          onOpenVault={() => void handleOpenVaultPicker()}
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
          onOpenSecretNotes={() => setSecretNotesOpen(true)}
        />

        <main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[#1e1e1e]">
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
                      docKey={`primary:${activeTab.path}`}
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
                      docKey={`split:${splitTab.path}`}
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

      <StatusBar
        git={git}
        syncing={syncing}
        lastSyncText={lastSyncText}
        settings={settings}
        lockStatus={lockStatus}
        mcpStatus={mcpStatus}
        activeContent={activeTab?.content ?? null}
        mode={mode}
        onSyncNow={() => void handleSyncNow()}
        onOpenGitModal={() => setGitModalOpen(true)}
        onOpenSettings={openSettings}
        onOpenSecretNotes={() => setSecretNotesOpen(true)}
        onLockNow={() => {
          setSecretNotesOpen(false);
          setIsLocked(true);
        }}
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

      <SettingsModal
        open={settingsOpen}
        initialTab={settingsTab}
        vaultPath={vaultPath}
        git={git}
        settings={settings}
        lockStatus={lockStatus}
        mcpStatus={mcpStatus}
        onClose={() => setSettingsOpen(false)}
        onUpdateSettings={updateSettings}
        onUpdateLockStatus={setLockStatus}
        onUpdateMcpStatus={setMcpStatus}
        onLockNow={() => setIsLocked(true)}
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
        git={git}
        syncing={syncing}
        lastSyncResult={lastSyncResult}
        settings={settings}
        onUpdateSettings={updateSettings}
        onClose={() => setGitModalOpen(false)}
        onSyncNow={handleSyncNow}
        onStatusUpdated={setGit}
        onOpenConflictedFile={(p) => void openNote(p)}
      />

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
