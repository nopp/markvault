import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FilePlus, Search } from "lucide-react";
import type {
  EditorMode,
  FileNode,
  GitStatus,
  GitSyncResult,
  OpenTab,
  VaultSettings,
} from "./types";
import {
  createFolder,
  createNote,
  deleteEntry,
  gitStatus,
  gitSync,
  listVaultTree,
  pickVaultFolder,
  readNote,
  renameEntry,
  writeNote,
} from "./lib/api";
import {
  flattenNotes,
  normalizeNewNotePath,
  resolveWikilink,
} from "./lib/wikilinks";
import { Editor } from "./components/Editor";
import { GitModal } from "./components/GitModal";
import { QuickSwitcher } from "./components/QuickSwitcher";
import { ReadingView } from "./components/ReadingView";
import { Sidebar } from "./components/Sidebar";
import { StatusBar } from "./components/StatusBar";
import { TabBar } from "./components/TabBar";
import { WelcomeScreen } from "./components/WelcomeScreen";

const STORAGE_LAST_VAULT = "markvault:lastVault";
const STORAGE_RECENT_VAULTS = "markvault:recentVaults";
const STORAGE_SETTINGS = "markvault:settings";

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
    return raw ? { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<VaultSettings>) } : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function App() {
  const [vaultPath, setVaultPath] = useState<string | null>(() =>
    localStorage.getItem(STORAGE_LAST_VAULT),
  );
  const [recentVaults, setRecentVaults] = useState<string[]>(loadRecentVaults);
  const [settings, setSettings] = useState<VaultSettings>(loadSettings);

  const [tree, setTree] = useState<FileNode[]>([]);
  const [tabs, setTabs] = useState<OpenTab[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [mode, setMode] = useState<EditorMode>("live");
  const [sidebarTab, setSidebarTab] = useState<"files" | "search">("files");
  const [searchFocusToken, setSearchFocusToken] = useState(0);
  const [jumpToLine, setJumpToLine] = useState<{ line: number; token: number } | null>(null);

  const [quickSwitcherOpen, setQuickSwitcherOpen] = useState(false);
  const [gitModalOpen, setGitModalOpen] = useState(false);

  const [git, setGit] = useState<GitStatus | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncText, setLastSyncText] = useState<string | null>(null);
  const [lastSyncResult, setLastSyncResult] = useState<GitSyncResult | null>(null);
  const [toast, setToast] = useState<{ kind: "info" | "error"; text: string } | null>(null);

  const saveTimersRef = useRef<Map<string, number>>(new Map());
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;

  const showToast = useCallback((text: string, kind: "info" | "error" = "info") => {
    setToast({ text, kind });
  }, []);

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
    async (relPath: string) => {
      if (!vaultPath) return;
      try {
        const created = await createNote(vaultPath, relPath);
        await refreshTree(vaultPath);
        await openNote(created);
        void refreshGitStatus(vaultPath);
      } catch (e) {
        showToast(String(e), "error");
      }
    },
    [vaultPath, refreshTree, openNote, refreshGitStatus, showToast],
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
        await refreshTree(vaultPath);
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
        await refreshTree(vaultPath);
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
    if (!vaultPath) return;
    rememberVault(vaultPath);
    setTabs([]);
    setActivePath(null);
    setLastSyncText(null);
    setLastSyncResult(null);

    let cancelled = false;
    (async () => {
      const loadedTree = await refreshTree(vaultPath);
      if (cancelled || !loadedTree) return;

      await refreshGitStatus(vaultPath);

      const firstNotes = flattenNotes(loadedTree);
      if (firstNotes.length > 0) {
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

  const handleEditorChange = useCallback(
    (nextContent: string) => {
      if (!activePath) return;
      const targetPath = activePath;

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
    [activePath, saveTabNow],
  );

  const handleToggleReadingCheckbox = useCallback(
    (checkboxIndex: number, checked: boolean) => {
      if (!activeTab) return;
      let current = 0;
      const updated = activeTab.content.replace(
        /^(\s*[-*+]\s+\[)([ xX])(\])/gm,
        (full, prefix: string, _box: string, suffix: string) => {
          if (current++ === checkboxIndex) {
            return `${prefix}${checked ? "x" : " "}${suffix}`;
          }
          return full;
        },
      );
      handleEditorChange(updated);
    },
    [activeTab, handleEditorChange],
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

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const key = e.key.toLowerCase();

      if (key === "o" && !e.shiftKey) {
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
    vaultPath,
    activePath,
    handleSyncNow,
    saveTabNow,
    handleQuickNewNote,
    handleCloseTab,
    showToast,
  ]);

  if (!vaultPath) {
    return (
      <WelcomeScreen
        onOpenVault={() => void handleOpenVaultPicker()}
        recentVaults={recentVaults}
        onSelectRecent={(path) => setVaultPath(path)}
      />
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
          sidebarTab={sidebarTab}
          onChangeTab={setSidebarTab}
          searchFocusToken={searchFocusToken}
          onOpenVault={() => void handleOpenVaultPicker()}
          onRefresh={() => {
            void refreshTree(vaultPath);
            void refreshGitStatus(vaultPath);
          }}
          onOpenNote={(p, line) => void openNote(p, line)}
          onCreateNote={handleCreateNote}
          onCreateFolder={handleCreateFolder}
          onRename={handleRename}
          onDelete={handleDelete}
        />

        <main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[#1e1e1e]">
          <TabBar
            tabs={tabs}
            activePath={activePath}
            mode={mode}
            onSelectTab={setActivePath}
            onCloseTab={handleCloseTab}
            onNewNote={handleQuickNewNote}
            onChangeMode={setMode}
          />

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
                  docKey={activeTab.path}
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
                    className="flex cursor-pointer items-center gap-1.5 rounded-lg bg-violet-600/20 px-3 py-1.5 text-xs font-medium text-violet-300 ring-1 ring-violet-500/30 hover:bg-violet-600/30"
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
        </main>
      </div>

      <StatusBar
        git={git}
        syncing={syncing}
        lastSyncText={lastSyncText}
        settings={settings}
        activeContent={activeTab?.content ?? null}
        mode={mode}
        onSyncNow={() => void handleSyncNow()}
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
