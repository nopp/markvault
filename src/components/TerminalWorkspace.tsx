import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns2,
  FileText,
  FolderOpen,
  Home,
  PanelLeft,
  Plus,
  Rows2,
  Search,
  SlidersHorizontal,
  Sparkles,
  Terminal as TerminalIcon,
  X,
} from "lucide-react";
import type {
  TerminalEnvironmentInfo,
  TerminalSettings,
  WorkspaceView,
} from "../types";
import {
  closePane,
  countPanes,
  createLeafPane,
  createTerminalTab,
  findNextPaneId,
  findPaneById,
  getAllLeaves,
  splitPane,
  updatePaneMetadata,
  updateSplitRatio,
  type SplitDirection,
  type TerminalTab,
} from "../lib/terminalLayout";
import {
  applySettingsToAllTerminalSessions,
  clearTerminalSearch,
  clearTerminalSession,
  destroyTerminalSession,
  fitAllVisibleTerminalSessions,
  focusTerminalSession,
  searchTerminalSession,
} from "../lib/terminalSessions";
import { hexToRgba, TERMINAL_THEMES } from "../lib/terminalThemes";
import { TerminalAppearancePopover } from "./TerminalAppearancePopover";
import { TerminalSplitView } from "./TerminalSplitView";

interface TerminalWorkspaceProps {
  visible: boolean;
  workspaceView: WorkspaceView;
  vaultPath: string | null;
  settings: TerminalSettings;
  envInfo: TerminalEnvironmentInfo | null;
  systemFonts: string[];
  onChangeWorkspaceView: (view: WorkspaceView) => void;
  onUpdateSettings: (patch: Partial<TerminalSettings>) => void;
  onPaneCountChange: (count: number) => void;
}

function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
}

export function TerminalWorkspace({
  visible,
  workspaceView,
  vaultPath,
  settings,
  envInfo,
  systemFonts,
  onChangeWorkspaceView,
  onUpdateSettings,
  onPaneCountChange,
}: TerminalWorkspaceProps) {
  const [tabs, setTabs] = useState<TerminalTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [newTabMenuOpen, setNewTabMenuOpen] = useState(false);
  const [renamingTabId, setRenamingTabId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const newTabMenuRef = useRef<HTMLDivElement | null>(null);
  const appearanceRef = useRef<HTMLDivElement | null>(null);

  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const activeTabIdRef = useRef(activeTabId);
  activeTabIdRef.current = activeTabId;

  const isTransparent = settings.opacity < 0.995;
  const themePreset = TERMINAL_THEMES[settings.theme] ?? TERMINAL_THEMES.markvault;

  const defaultCwd = useMemo(() => {
    if (settings.defaultCwdMode === "vault" && vaultPath) return vaultPath;
    return envInfo?.homeDir ?? vaultPath ?? "";
  }, [settings.defaultCwdMode, vaultPath, envInfo?.homeDir]);

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0] ?? null,
    [tabs, activeTabId],
  );

  // Report total running panes to parent (for StatusBar badge)
  useEffect(() => {
    const total = tabs.reduce((acc, tab) => acc + countPanes(tab.root), 0);
    onPaneCountChange(total);
  }, [tabs, onPaneCountChange]);

  // Spawn initial tab lazily the first time Terminal becomes visible
  const createNewTab = useCallback(
    (opts?: {
      title?: string;
      cwd?: string;
      initialCommand?: string;
    }) => {
      const tab = createTerminalTab({
        title: opts?.title ?? "Shell",
        cwd: opts?.cwd ?? defaultCwd,
        initialCommand: opts?.initialCommand,
        shell: settings.customShell || undefined,
      });
      setTabs((prev) => [...prev, tab]);
      setActiveTabId(tab.id);
      setNewTabMenuOpen(false);
    },
    [defaultCwd, settings.customShell],
  );

  useEffect(() => {
    if (visible && tabs.length === 0) {
      createNewTab();
    }
  }, [visible, tabs.length, createNewTab]);

  // Apply live appearance updates to all active xterm sessions
  useEffect(() => {
    applySettingsToAllTerminalSessions(settings, isTransparent);
  }, [settings, isTransparent]);

  // Refit & focus when becoming visible or switching workspace view (e.g. Split <-> Terminal)
  useEffect(() => {
    if (!visible) return;
    const raf = requestAnimationFrame(() => {
      fitAllVisibleTerminalSessions();
      if (activeTab) {
        focusTerminalSession(activeTab.activePaneId);
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [visible, workspaceView, activeTab?.id, activeTab?.activePaneId]);

  // Close popovers on outside click
  useEffect(() => {
    if (!newTabMenuOpen && !appearanceOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (
        newTabMenuOpen &&
        newTabMenuRef.current &&
        !newTabMenuRef.current.contains(e.target as Node)
      ) {
        setNewTabMenuOpen(false);
      }
      if (
        appearanceOpen &&
        appearanceRef.current &&
        !appearanceRef.current.contains(e.target as Node)
      ) {
        setAppearanceOpen(false);
      }
    };
    window.addEventListener("mousedown", onMouseDown);
    return () => window.removeEventListener("mousedown", onMouseDown);
  }, [newTabMenuOpen, appearanceOpen]);

  const handleCloseTab = useCallback((tabId: string) => {
    const target = tabsRef.current.find((t) => t.id === tabId);
    if (target) {
      for (const leaf of getAllLeaves(target.root)) {
        destroyTerminalSession(leaf.paneId);
      }
    }
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === tabId);
      const next = prev.filter((t) => t.id !== tabId);
      if (activeTabIdRef.current === tabId) {
        const fallback = next[Math.min(idx, next.length - 1)]?.id ?? null;
        setActiveTabId(fallback);
      }
      return next;
    });
  }, []);

  const handleSplitPane = useCallback(
    (tabId: string, paneId: string, direction: SplitDirection) => {
      setTabs((prev) =>
        prev.map((tab) => {
          if (tab.id !== tabId) return tab;
          const source = findPaneById(tab.root, paneId);
          const newLeaf = createLeafPane({
            title: "Shell",
            cwd: source?.cwd || defaultCwd,
            shell: settings.customShell || undefined,
          });
          return {
            ...tab,
            root: splitPane(tab.root, paneId, direction, newLeaf),
            activePaneId: newLeaf.paneId,
          };
        }),
      );
    },
    [defaultCwd, settings.customShell],
  );

  const handleClosePane = useCallback((tabId: string, paneId: string) => {
    destroyTerminalSession(paneId);
    setTabs((prev) => {
      const tabIdx = prev.findIndex((t) => t.id === tabId);
      if (tabIdx < 0) return prev;
      const tab = prev[tabIdx];
      const nextRoot = closePane(tab.root, paneId);
      if (!nextRoot) {
        const nextTabs = prev.filter((t) => t.id !== tabId);
        if (activeTabIdRef.current === tabId) {
          const fallback =
            nextTabs[Math.min(tabIdx, nextTabs.length - 1)]?.id ?? null;
          setActiveTabId(fallback);
        }
        return nextTabs;
      }
      const remaining = getAllLeaves(nextRoot);
      const nextActivePaneId = remaining.some((l) => l.paneId === tab.activePaneId)
        ? tab.activePaneId
        : remaining[0].paneId;
      return prev.map((t) =>
        t.id === tabId
          ? { ...t, root: nextRoot, activePaneId: nextActivePaneId }
          : t,
      );
    });
  }, []);

  const handleFocusPane = useCallback((tabId: string, paneId: string) => {
    setTabs((prev) =>
      prev.map((tab) =>
        tab.id === tabId && tab.activePaneId !== paneId
          ? { ...tab, activePaneId: paneId }
          : tab,
      ),
    );
  }, []);

  const handleResizeSplit = useCallback(
    (tabId: string, splitId: string, ratio: number) => {
      setTabs((prev) =>
        prev.map((tab) =>
          tab.id === tabId
            ? { ...tab, root: updateSplitRatio(tab.root, splitId, ratio) }
            : tab,
        ),
      );
    },
    [],
  );

  const handlePaneTitleChange = useCallback(
    (tabId: string, paneId: string, title: string) => {
      setTabs((prev) =>
        prev.map((tab) => {
          if (tab.id !== tabId) return tab;
          const nextRoot = updatePaneMetadata(tab.root, paneId, { title });
          const shouldUpdateTabTitle =
            !tab.customTitle && tab.activePaneId === paneId;
          return {
            ...tab,
            title: shouldUpdateTabTitle ? title : tab.title,
            root: nextRoot,
          };
        }),
      );
    },
    [],
  );

  const handlePaneExit = useCallback(
    (tabId: string, paneId: string, exitCode: number | null) => {
      setTabs((prev) =>
        prev.map((tab) =>
          tab.id === tabId
            ? {
                ...tab,
                root: updatePaneMetadata(tab.root, paneId, {
                  exited: true,
                  exitCode,
                }),
              }
            : tab,
        ),
      );
    },
    [],
  );

  const handlePaneRestarted = useCallback((tabId: string, paneId: string) => {
    setTabs((prev) =>
      prev.map((tab) =>
        tab.id === tabId
          ? {
              ...tab,
              root: updatePaneMetadata(tab.root, paneId, {
                exited: false,
                exitCode: null,
              }),
            }
          : tab,
      ),
    );
  }, []);

  const startRenameTab = (tab: TerminalTab) => {
    setRenamingTabId(tab.id);
    setRenameDraft(tab.title);
  };

  const commitRenameTab = () => {
    if (!renamingTabId) return;
    const trimmed = renameDraft.trim();
    if (trimmed) {
      setTabs((prev) =>
        prev.map((t) =>
          t.id === renamingTabId
            ? { ...t, title: trimmed, customTitle: true }
            : t,
        ),
      );
    }
    setRenamingTabId(null);
  };

  // Terminal shortcut handler (used both from xterm's custom key handler & window)
  const handleTerminalShortcut = useCallback(
    (e: KeyboardEvent): boolean => {
      const mac = isMacPlatform();
      const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && e.shiftKey;
      const key = e.key.toLowerCase();

      // Toggle Terminal <-> Notes from anywhere (Cmd+` or Ctrl+`)
      if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.key === "`" || e.code === "Backquote")) {
        e.preventDefault();
        onChangeWorkspaceView(workspaceView === "notes" ? "terminal" : "notes");
        return true;
      }

      if (!mod || e.altKey) return false;

      const currentTab =
        tabsRef.current.find((t) => t.id === activeTabIdRef.current) ??
        tabsRef.current[0] ??
        null;

      if (key === "t" && (!mac || !e.shiftKey)) {
        e.preventDefault();
        createNewTab();
        return true;
      }

      if (key === "d" && currentTab) {
        e.preventDefault();
        const dir: SplitDirection = e.shiftKey && mac ? "horizontal" : "vertical";
        handleSplitPane(currentTab.id, currentTab.activePaneId, dir);
        return true;
      }

      if (!mac && key === "e" && currentTab) {
        e.preventDefault();
        handleSplitPane(currentTab.id, currentTab.activePaneId, "horizontal");
        return true;
      }

      if (key === "w" && currentTab && (!mac || !e.shiftKey)) {
        e.preventDefault();
        handleClosePane(currentTab.id, currentTab.activePaneId);
        return true;
      }

      if (key === "f" && currentTab && (!mac || !e.shiftKey)) {
        e.preventDefault();
        setSearchOpen(true);
        requestAnimationFrame(() => searchInputRef.current?.focus());
        return true;
      }

      if (key === "k" && currentTab) {
        e.preventDefault();
        clearTerminalSession(currentTab.activePaneId);
        return true;
      }

      if (mac && (e.key === "]" || e.key === "[") && currentTab) {
        e.preventDefault();
        const nextId = findNextPaneId(
          currentTab.root,
          currentTab.activePaneId,
          e.key === "]" ? 1 : -1,
        );
        handleFocusPane(currentTab.id, nextId);
        focusTerminalSession(nextId);
        return true;
      }

      if (mac && !e.shiftKey && key >= "1" && key <= "9") {
        const idx = Number(key) - 1;
        const target = tabsRef.current[idx];
        if (target) {
          e.preventDefault();
          setActiveTabId(target.id);
          return true;
        }
      }

      if (mac && (e.key === "=" || e.key === "+")) {
        e.preventDefault();
        onUpdateSettings({ fontSize: Math.min(28, settings.fontSize + 1) });
        return true;
      }

      if (mac && e.key === "-") {
        e.preventDefault();
        onUpdateSettings({ fontSize: Math.max(10, settings.fontSize - 1) });
        return true;
      }

      if (mac && e.key === "0") {
        e.preventDefault();
        onUpdateSettings({ fontSize: 13.5 });
        return true;
      }

      return false;
    },
    [
      workspaceView,
      onChangeWorkspaceView,
      createNewTab,
      handleSplitPane,
      handleClosePane,
      handleFocusPane,
      onUpdateSettings,
      settings.fontSize,
    ],
  );

  // Also listen when TerminalWorkspace is visible (e.g. when focus is on tab bar or search bar)
  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && searchOpen) {
        setSearchOpen(false);
        if (activeTab) {
          clearTerminalSearch(activeTab.activePaneId);
          focusTerminalSession(activeTab.activePaneId);
        }
        return;
      }
      // If event originated inside xterm, xterm's custom key handler already handled it
      const target = e.target as HTMLElement | null;
      if (target?.closest(".xterm")) return;
      // Only handle global terminal shortcuts when in full Terminal mode or focused inside terminal root
      if (workspaceView === "terminal" || target?.closest("[data-mv-terminal-root]")) {
        handleTerminalShortcut(e);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [visible, searchOpen, activeTab, workspaceView, handleTerminalShortcut]);

  const terminalBgColor = hexToRgba(themePreset.baseHex, settings.opacity);
  const chromeBgColor = hexToRgba(
    themePreset.chromeHex,
    Math.min(1, settings.opacity + 0.08),
  );

  return (
    <section
      data-mv-terminal-root="true"
      className={`relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${
        visible ? "flex" : "hidden"
      }`}
      style={{ backgroundColor: terminalBgColor }}
    >
      {/* Top Terminal Tab Bar */}
      <header
        className="relative flex h-10 shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] px-2 select-none"
        style={{ backgroundColor: chromeBgColor }}
      >
        {/* Left: Workspace Mode Switcher + Tabs */}
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          {workspaceView === "terminal" && (
            <div
              className="mr-1 flex shrink-0 items-center rounded-md border border-white/10 bg-black/25 p-0.5 text-[11px]"
              title="Switch workspace (Cmd/Ctrl+`)"
            >
              <button
                type="button"
                onClick={() => onChangeWorkspaceView("notes")}
                className="flex cursor-pointer items-center gap-1 rounded px-2 py-1 text-zinc-400 transition hover:text-zinc-100"
                title="Notes workspace"
              >
                <FileText className="h-3 w-3" />
                <span className="hidden sm:inline">Notes</span>
              </button>
              <button
                type="button"
                onClick={() => onChangeWorkspaceView("split")}
                className="flex cursor-pointer items-center gap-1 rounded px-2 py-1 text-zinc-400 transition hover:text-zinc-100"
                title="Split Notes + Terminal"
              >
                <PanelLeft className="h-3 w-3" />
                <span className="hidden md:inline">Split</span>
              </button>
              <button
                type="button"
                onClick={() => onChangeWorkspaceView("terminal")}
                className="flex cursor-pointer items-center gap-1 rounded bg-orange-600/30 px-2 py-1 text-orange-200"
                title="Terminal workspace"
              >
                <TerminalIcon className="h-3 w-3" />
                <span className="hidden sm:inline">Terminal</span>
              </button>
            </div>
          )}

          {/* Terminal Tabs */}
          <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
            {tabs.map((tab) => {
              const isActive = tab.id === activeTab?.id;
              const panes = countPanes(tab.root);
              const isRenaming = renamingTabId === tab.id;

              return (
                <div
                  key={tab.id}
                  onClick={() => setActiveTabId(tab.id)}
                  onDoubleClick={() => startRenameTab(tab)}
                  title={`${tab.title} (double-click to rename)`}
                  className={`group flex max-w-[200px] shrink-0 cursor-pointer items-center gap-1.5 rounded-t-md border-b-2 px-2.5 py-1.5 text-xs transition ${
                    isActive
                      ? "border-orange-500 bg-white/[0.08] text-zinc-100"
                      : "border-transparent text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200"
                  }`}
                >
                  <TerminalIcon
                    className={`h-3 w-3 shrink-0 ${
                      isActive ? "text-orange-400" : "text-zinc-500"
                    }`}
                  />
                  {isRenaming ? (
                    <input
                      autoFocus
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onBlur={commitRenameTab}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") commitRenameTab();
                        if (e.key === "Escape") setRenamingTabId(null);
                      }}
                      onClick={(e) => e.stopPropagation()}
                      className="w-24 rounded bg-black/50 px-1 py-0 text-xs text-zinc-100 outline-none ring-1 ring-orange-500"
                    />
                  ) : (
                    <span className="truncate">{tab.title}</span>
                  )}

                  {panes > 1 && (
                    <span
                      className="rounded bg-white/10 px-1 font-mono text-[10px] text-zinc-300"
                      title={`${panes} split panes`}
                    >
                      {panes}
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleCloseTab(tab.id);
                    }}
                    title="Close tab"
                    className="ml-0.5 cursor-pointer rounded p-0.5 text-zinc-500 opacity-60 transition hover:bg-white/10 hover:text-zinc-100 group-hover:opacity-100"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              );
            })}

            {/* New Tab + Presets dropdown */}
            <div ref={newTabMenuRef} className="relative ml-0.5 flex shrink-0 items-center">
              <button
                type="button"
                onClick={() => createNewTab()}
                title="New terminal tab (Cmd+T)"
                className="cursor-pointer rounded-l p-1.5 text-zinc-400 transition hover:bg-white/[0.08] hover:text-zinc-100"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setNewTabMenuOpen((v) => !v)}
                title="Launch shell or AI agent preset"
                className="cursor-pointer rounded-r p-1 text-zinc-500 transition hover:bg-white/[0.08] hover:text-zinc-200"
              >
                <ChevronDown className="h-3 w-3" />
              </button>

              {newTabMenuOpen && (
                <div className="absolute top-9 left-0 z-50 w-56 rounded-xl border border-[#34343e] bg-[#18181d]/95 p-1.5 text-xs text-zinc-200 shadow-2xl backdrop-blur-xl">
                  <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                    Shells
                  </div>
                  {vaultPath && (
                    <button
                      type="button"
                      onClick={() =>
                        createNewTab({ title: "Vault Shell", cwd: vaultPath })
                      }
                      className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-white/10"
                    >
                      <FolderOpen className="h-3.5 w-3.5 text-orange-400" />
                      <span>Shell in Active Vault</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      createNewTab({
                        title: "Home",
                        cwd: envInfo?.homeDir ?? "",
                      })
                    }
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-white/10"
                  >
                    <Home className="h-3.5 w-3.5 text-zinc-400" />
                    <span>Shell in Home (~)</span>
                  </button>

                  <div className="my-1 border-t border-white/10" />
                  <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                    AI Agents
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      createNewTab({
                        title: "Claude Code",
                        cwd: vaultPath ?? defaultCwd,
                        initialCommand: "claude",
                      })
                    }
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-white/10"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-orange-400" />
                    <span>Claude Code</span>
                    <span className="ml-auto font-mono text-[10px] text-zinc-500">
                      claude
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      createNewTab({
                        title: "Codex CLI",
                        cwd: vaultPath ?? defaultCwd,
                        initialCommand: "codex",
                      })
                    }
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-white/10"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
                    <span>Codex CLI</span>
                    <span className="ml-auto font-mono text-[10px] text-zinc-500">
                      codex
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right: Split V, Split H, Search, Appearance, Expand/Close when in Split */}
        <div className="flex shrink-0 items-center gap-1">
          {activeTab && (
            <>
              <button
                type="button"
                onClick={() =>
                  handleSplitPane(activeTab.id, activeTab.activePaneId, "vertical")
                }
                title="Split pane vertically / side-by-side (Cmd+D)"
                className="flex cursor-pointer items-center gap-1 rounded-md border border-white/10 bg-black/20 px-2 py-1 text-[11px] text-zinc-300 transition hover:border-white/20 hover:bg-white/10 hover:text-white"
              >
                <Columns2 className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">Split V</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  handleSplitPane(activeTab.id, activeTab.activePaneId, "horizontal")
                }
                title="Split pane horizontally / top-bottom (Cmd+Shift+D)"
                className="flex cursor-pointer items-center gap-1 rounded-md border border-white/10 bg-black/20 px-2 py-1 text-[11px] text-zinc-300 transition hover:border-white/20 hover:bg-white/10 hover:text-white"
              >
                <Rows2 className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">Split H</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSearchOpen((v) => {
                    const next = !v;
                    if (next) {
                      requestAnimationFrame(() => searchInputRef.current?.focus());
                    } else if (activeTab) {
                      clearTerminalSearch(activeTab.activePaneId);
                      focusTerminalSession(activeTab.activePaneId);
                    }
                    return next;
                  });
                }}
                title="Find in terminal (Cmd+F)"
                className={`cursor-pointer rounded-md border p-1.5 transition ${
                  searchOpen
                    ? "border-orange-500/60 bg-orange-500/20 text-orange-200"
                    : "border-white/10 bg-black/20 text-zinc-400 hover:border-white/20 hover:text-zinc-100"
                }`}
              >
                <Search className="h-3.5 w-3.5" />
              </button>
            </>
          )}

          {/* Appearance Popover Trigger */}
          <div ref={appearanceRef} className="relative">
            <button
              type="button"
              onClick={() => setAppearanceOpen((v) => !v)}
              title="Terminal opacity, transparency & fonts"
              className={`flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] transition ${
                appearanceOpen
                  ? "border-orange-500/60 bg-orange-500/20 text-orange-200"
                  : "border-white/10 bg-black/20 text-zinc-300 hover:border-white/20 hover:text-white"
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-orange-400" />
              <span className="hidden lg:inline">
                {Math.round(settings.opacity * 100)}%
              </span>
            </button>

            {appearanceOpen && (
              <TerminalAppearancePopover
                settings={settings}
                systemFonts={systemFonts}
                vibrancySupported={envInfo?.vibrancySupported ?? false}
                onChange={onUpdateSettings}
                onClose={() => setAppearanceOpen(false)}
              />
            )}
          </div>

          {workspaceView === "split" && (
            <button
              type="button"
              onClick={() => onChangeWorkspaceView("notes")}
              title="Hide terminal panel (sessions keep running)"
              className="cursor-pointer rounded-md p-1.5 text-zinc-400 transition hover:bg-white/10 hover:text-zinc-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </header>

      {/* Floating Search Bar */}
      {searchOpen && activeTab && (
        <div className="absolute top-12 right-3 z-40 flex items-center gap-1 rounded-lg border border-[#34343e] bg-[#18181d]/95 px-2 py-1 text-xs shadow-xl backdrop-blur-md">
          <Search className="h-3.5 w-3.5 text-zinc-500" />
          <input
            ref={searchInputRef}
            value={searchQuery}
            onChange={(e) => {
              const q = e.target.value;
              setSearchQuery(q);
              searchTerminalSession(activeTab.activePaneId, q, "next");
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                searchTerminalSession(
                  activeTab.activePaneId,
                  searchQuery,
                  e.shiftKey ? "prev" : "next",
                );
              } else if (e.key === "Escape") {
                setSearchOpen(false);
                clearTerminalSearch(activeTab.activePaneId);
                focusTerminalSession(activeTab.activePaneId);
              }
            }}
            placeholder="Find in terminal..."
            className="w-44 bg-transparent text-xs text-zinc-100 placeholder-zinc-500 outline-none"
          />
          <button
            type="button"
            onClick={() =>
              searchTerminalSession(activeTab.activePaneId, searchQuery, "prev")
            }
            className="cursor-pointer rounded p-0.5 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
            title="Previous match"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() =>
              searchTerminalSession(activeTab.activePaneId, searchQuery, "next")
            }
            className="cursor-pointer rounded p-0.5 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
            title="Next match"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setSearchOpen(false);
              clearTerminalSearch(activeTab.activePaneId);
              focusTerminalSession(activeTab.activePaneId);
            }}
            className="cursor-pointer rounded p-0.5 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Terminal Viewport (all tabs stay mounted so PTYs & scrollback never reset) */}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {tabs.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-zinc-400">
            <TerminalIcon className="h-8 w-8 text-orange-400/70" />
            <p className="text-sm">No terminal tabs open</p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => createNewTab()}
                className="flex cursor-pointer items-center gap-1.5 rounded-lg bg-orange-600/25 px-3 py-1.5 text-xs font-medium text-orange-200 ring-1 ring-orange-500/40 hover:bg-orange-600/35"
              >
                <Plus className="h-3.5 w-3.5" />
                New Shell (Cmd+T)
              </button>
              <button
                type="button"
                onClick={() =>
                  createNewTab({
                    title: "Claude Code",
                    cwd: vaultPath ?? defaultCwd,
                    initialCommand: "claude",
                  })
                }
                className="flex cursor-pointer items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-white/15"
              >
                <Sparkles className="h-3.5 w-3.5 text-orange-400" />
                Claude Code
              </button>
            </div>
          </div>
        ) : (
          tabs.map((tab) => {
            const isTabActive = tab.id === activeTab?.id;
            return (
              <div
                key={tab.id}
                className={
                  isTabActive
                    ? "h-full w-full overflow-hidden"
                    : "hidden h-full w-full overflow-hidden"
                }
              >
                <TerminalSplitView
                  node={tab.root}
                  activePaneId={tab.activePaneId}
                  isTabVisible={visible && isTabActive}
                  vaultPath={vaultPath}
                  settings={settings}
                  transparent={isTransparent}
                  onFocusPane={(paneId) => handleFocusPane(tab.id, paneId)}
                  onSplitPane={(paneId, dir) =>
                    handleSplitPane(tab.id, paneId, dir)
                  }
                  onClosePane={(paneId) => handleClosePane(tab.id, paneId)}
                  onResizeSplit={(splitId, ratio) =>
                    handleResizeSplit(tab.id, splitId, ratio)
                  }
                  onPaneTitleChange={(paneId, title) =>
                    handlePaneTitleChange(tab.id, paneId, title)
                  }
                  onPaneExit={(paneId, exitCode) =>
                    handlePaneExit(tab.id, paneId, exitCode)
                  }
                  onPaneRestarted={(paneId) =>
                    handlePaneRestarted(tab.id, paneId)
                  }
                  onAppShortcut={handleTerminalShortcut}
                />
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
