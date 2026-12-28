import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Archive,
  Check,
  ChevronDown,
  EyeOff,
  FilePlus,
  Files,
  FolderOpen,
  FolderPlus,
  GitBranch,
  Hash,
  KeyRound,
  LayoutTemplate,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Search,
  Settings,
  SlidersHorizontal,
} from "lucide-react";
import type { FileNode, VaultEntryInfo } from "../types";
import type { SettingsTab } from "./SettingsModal";
import { stripMarkdownExt } from "../lib/wikilinks";
import { sshKeyShortName } from "../lib/vaultHelpers";
import { FileTree } from "./FileTree";
import { SearchPanel } from "./SearchPanel";
import { TagsPanel } from "./TagsPanel";

interface SidebarProps {
  vaultPath: string;
  activeVault: VaultEntryInfo | null;
  vaults: VaultEntryInfo[];
  vaultMenuToggleToken: number;
  tree: FileNode[];
  activePath: string | null;
  dirtyPaths: Set<string>;
  conflictedPaths: Set<string>;
  pinnedPaths: string[];
  sidebarTab: "files" | "search" | "tags";
  onChangeTab: (tab: "files" | "search" | "tags") => void;
  searchFocusToken: number;
  tagsRefreshToken: number;
  onSelectVault: (vaultId: string) => void;
  onAddVault: () => void;
  onCloneVault: () => void;
  onRefresh: () => void;
  onOpenNote: (path: string, lineNumber?: number) => void;
  onTogglePin: (path: string) => void;
  onOpenTemplates: () => void;
  onCreateNote: (relPath: string) => Promise<void>;
  onCreateFolder: (relPath: string) => Promise<void>;
  onRename: (oldPath: string, newPath: string) => Promise<void>;
  onDelete: (path: string, isDir: boolean) => Promise<void>;
  onOpenSettings: (tab?: SettingsTab) => void;
  onOpenSecretNotes: () => void;
}

export function Sidebar({
  vaultPath,
  activeVault,
  vaults,
  vaultMenuToggleToken,
  tree,
  activePath,
  dirtyPaths,
  conflictedPaths,
  pinnedPaths,
  sidebarTab,
  onChangeTab,
  searchFocusToken,
  tagsRefreshToken,
  onSelectVault,
  onAddVault,
  onCloneVault,
  onRefresh,
  onOpenNote,
  onTogglePin,
  onOpenTemplates,
  onCreateNote,
  onCreateFolder,
  onRename,
  onDelete,
  onOpenSettings,
  onOpenSecretNotes,
}: SidebarProps) {
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(
    () => new Set(["Projects", "Daily"]),
  );
  const [creatingMode, setCreatingMode] = useState<null | {
    kind: "note" | "folder";
    prefix: string;
  }>(null);
  const [newItemName, setNewItemName] = useState("");
  const [vaultMenuOpen, setVaultMenuOpen] = useState(false);
  const vaultMenuRef = useRef<HTMLDivElement | null>(null);

  const vaultName =
    activeVault?.name ||
    vaultPath.split(/[/\\]/).filter(Boolean).pop() ||
    "Vault";
  const activeKeyName = sshKeyShortName(activeVault?.sshKeyPath);

  useEffect(() => {
    if (vaultMenuToggleToken > 0) {
      setVaultMenuOpen((v) => !v);
    }
  }, [vaultMenuToggleToken]);

  useEffect(() => {
    if (!vaultMenuOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (
        vaultMenuRef.current &&
        !vaultMenuRef.current.contains(e.target as Node)
      ) {
        setVaultMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setVaultMenuOpen(false);
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [vaultMenuOpen]);

  const toggleFolder = (path: string) => {
    setExpandedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const startCreate = (kind: "note" | "folder", prefix = "") => {
    onChangeTab("files");
    if (prefix) {
      setExpandedFolders((prev) => new Set(prev).add(prefix));
    }
    setCreatingMode({ kind, prefix });
    setNewItemName("");
  };

  const submitCreate = async () => {
    if (!creatingMode) return;
    const trimmed = newItemName.trim();
    const mode = creatingMode;
    setCreatingMode(null);
    setNewItemName("");
    if (!trimmed) return;

    const rel = mode.prefix ? `${mode.prefix}/${trimmed}` : trimmed;
    if (mode.kind === "note") {
      await onCreateNote(rel);
    } else {
      await onCreateFolder(rel);
      setExpandedFolders((prev) => new Set(prev).add(rel));
    }
  };

  return (
    <aside className="flex h-full w-64 shrink-0 flex-col border-r border-[#2a2a30] bg-[#161618]">
      {/* Vault header & switcher */}
      <div
        ref={vaultMenuRef}
        className="relative flex items-center justify-between gap-1 border-b border-[#25252b] px-2.5 py-2.5"
      >
        <button
          type="button"
          onClick={() => setVaultMenuOpen((v) => !v)}
          title={
            activeKeyName
              ? `Switch vault (${vaultPath}) · SSH key: ${activeKeyName}`
              : `Switch vault (${vaultPath}) · Ctrl/Cmd+Shift+V`
          }
          className={`flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 text-left transition ${
            vaultMenuOpen
              ? "bg-white/[0.09] text-zinc-100"
              : "hover:bg-white/[0.06]"
          }`}
        >
          <FolderOpen className="h-4 w-4 shrink-0 text-orange-400" />
          <span className="truncate text-sm font-semibold text-zinc-100">
            {vaultName}
          </span>
          {activeKeyName && (
            <KeyRound
              className={`h-3 w-3 shrink-0 ${
                activeVault?.sshKeyExists === false
                  ? "text-amber-400"
                  : "text-orange-400/80"
              }`}
            />
          )}
          <ChevronDown
            className={`ml-auto h-3.5 w-3.5 shrink-0 text-zinc-500 transition ${
              vaultMenuOpen ? "rotate-180 text-zinc-300" : ""
            }`}
          />
        </button>

        {/* Vault Switcher Popover */}
        {vaultMenuOpen && (
          <div className="absolute top-full right-2 left-2 z-40 mt-1 overflow-hidden rounded-xl border border-[#34343d] bg-[#1d1d23] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#2a2a32] px-3 py-2 text-[10.5px]">
              <span className="font-semibold uppercase tracking-wider text-zinc-400">
                Vaults ({vaults.length})
              </span>
              <span className="font-mono text-[10px] text-zinc-500">
                ⌘⇧V
              </span>
            </div>

            <div className="max-h-64 overflow-y-auto p-1.5">
              {vaults.map((v) => {
                const isCurrent =
                  activeVault?.id === v.id || v.path === vaultPath;
                const keyName = sshKeyShortName(v.sshKeyPath);
                return (
                  <button
                    key={v.id}
                    type="button"
                    disabled={!v.exists}
                    onClick={() => {
                      setVaultMenuOpen(false);
                      if (!isCurrent) onSelectVault(v.id);
                    }}
                    className={`flex w-full cursor-pointer items-start gap-2 rounded-lg px-2.5 py-2 text-left transition disabled:cursor-not-allowed disabled:opacity-50 ${
                      isCurrent
                        ? "bg-orange-600/20 text-zinc-100 ring-1 ring-orange-500/30"
                        : "text-zinc-300 hover:bg-white/[0.06]"
                    }`}
                  >
                    <div className="mt-0.5 shrink-0">
                      {!v.exists ? (
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                      ) : isCurrent ? (
                        <Check className="h-3.5 w-3.5 text-orange-400" />
                      ) : (
                        <FolderOpen className="h-3.5 w-3.5 text-zinc-500" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-medium text-zinc-100">
                          {v.name}
                        </span>
                        {!v.exists && (
                          <span className="shrink-0 rounded bg-amber-500/20 px-1 py-0.5 text-[9.5px] text-amber-300">
                            Missing
                          </span>
                        )}
                      </div>
                      <div
                        className="truncate font-mono text-[10px] text-zinc-500"
                        title={v.path}
                      >
                        {v.path}
                      </div>
                      {keyName && (
                        <div className="mt-1 inline-flex max-w-full items-center gap-1 rounded bg-white/[0.05] px-1.5 py-0.5 font-mono text-[9.5px] text-zinc-300">
                          <KeyRound
                            className={`h-2.5 w-2.5 shrink-0 ${
                              v.sshKeyExists ? "text-orange-400" : "text-amber-400"
                            }`}
                          />
                          <span className="truncate">{keyName}</span>
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="space-y-0.5 border-t border-[#2a2a32] bg-[#18181d] p-1.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  setVaultMenuOpen(false);
                  onAddVault();
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-zinc-300 transition hover:bg-white/[0.06] hover:text-zinc-100"
              >
                <Plus className="h-3.5 w-3.5 text-orange-400" />
                <span>Add Existing Folder...</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setVaultMenuOpen(false);
                  onCloneVault();
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-zinc-300 transition hover:bg-white/[0.06] hover:text-zinc-100"
              >
                <GitBranch className="h-3.5 w-3.5 text-orange-400" />
                <span>Clone Git Repository...</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setVaultMenuOpen(false);
                  onOpenSettings("vaults");
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-zinc-300 transition hover:bg-white/[0.06] hover:text-zinc-100"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 text-zinc-400" />
                <span>Manage Vaults &amp; SSH Keys...</span>
              </button>
            </div>
          </div>
        )}

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={() => onChangeTab("files")}
            title="Files"
            className={`cursor-pointer rounded p-1.5 transition ${
              sidebarTab === "files"
                ? "bg-white/10 text-zinc-100"
                : "text-zinc-500 hover:bg-white/5 hover:text-zinc-200"
            }`}
          >
            <Files className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onChangeTab("search")}
            title="Search vault (Ctrl/Cmd+Shift+F)"
            className={`cursor-pointer rounded p-1.5 transition ${
              sidebarTab === "search"
                ? "bg-white/10 text-zinc-100"
                : "text-zinc-500 hover:bg-white/5 hover:text-zinc-200"
            }`}
          >
            <Search className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onChangeTab("tags")}
            title="Tags"
            className={`cursor-pointer rounded p-1.5 transition ${
              sidebarTab === "tags"
                ? "bg-white/10 text-zinc-100"
                : "text-zinc-500 hover:bg-white/5 hover:text-zinc-200"
            }`}
          >
            <Hash className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onOpenSecretNotes}
            title="Hidden Encrypted Notes (Ctrl/Cmd+Shift+H)"
            className="cursor-pointer rounded p-1.5 text-zinc-500 transition hover:bg-white/5 hover:text-orange-300"
          >
            <EyeOff className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onOpenSettings("backup")}
            title="Backup & Restore"
            className="cursor-pointer rounded p-1.5 text-zinc-500 transition hover:bg-white/5 hover:text-zinc-200"
          >
            <Archive className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onOpenSettings("vaults")}
            title="Settings (Ctrl/Cmd+,)"
            className="cursor-pointer rounded p-1.5 text-zinc-500 transition hover:bg-white/5 hover:text-zinc-200"
          >
            <Settings className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {sidebarTab === "files" ? (
        <>
          {/* File actions toolbar */}
          <div className="flex items-center justify-between px-3 py-2 text-xs text-zinc-500">
            <span className="font-medium uppercase tracking-wider">Notes</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => startCreate("note")}
                title="New note (Ctrl/Cmd+N)"
                className="cursor-pointer rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
              >
                <FilePlus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={onOpenTemplates}
                title="New note from template (Ctrl/Cmd+Shift+N)"
                className="cursor-pointer rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-orange-300"
              >
                <LayoutTemplate className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => startCreate("folder")}
                title="New folder"
                className="cursor-pointer rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
              >
                <FolderPlus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={onRefresh}
                title="Refresh vault"
                className="cursor-pointer rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Pinned Notes */}
          {pinnedPaths.length > 0 && (
            <div className="mx-1.5 mb-2 border-b border-[#25252b] pb-2">
              <div className="mb-1 flex items-center gap-1 px-2 text-[10px] font-semibold uppercase tracking-wider text-orange-400/90">
                <Pin className="h-2.5 w-2.5" />
                <span>Pinned</span>
              </div>
              <div className="space-y-0.5">
                {pinnedPaths.map((p) => {
                  const name = p.split("/").pop() || p;
                  const isActive = activePath === p;
                  return (
                    <div
                      key={p}
                      className={`group flex items-center gap-1.5 rounded-md px-2 py-1 text-[13px] transition ${
                        isActive
                          ? "bg-orange-500/20 text-zinc-100"
                          : "text-zinc-300 hover:bg-white/[0.05] hover:text-zinc-100"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onOpenNote(p)}
                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
                        title={p}
                      >
                        <Pin className="h-3 w-3 shrink-0 text-orange-400" />
                        <span className="truncate">{stripMarkdownExt(name)}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onTogglePin(p)}
                        title="Unpin note"
                        className="cursor-pointer rounded p-0.5 text-zinc-500 opacity-0 hover:bg-white/10 hover:text-zinc-200 group-hover:opacity-100"
                      >
                        <PinOff className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Inline creation box */}
          {creatingMode && (
            <div className="mx-2 mb-2 rounded-lg border border-orange-500/50 bg-[#1e1e23] p-2">
              <div className="mb-1 text-[11px] text-zinc-400">
                {creatingMode.kind === "note" ? "New note" : "New folder"}
                {creatingMode.prefix ? ` in ${creatingMode.prefix}/` : ""}
              </div>
              <input
                autoFocus
                value={newItemName}
                onChange={(e) => setNewItemName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void submitCreate();
                  if (e.key === "Escape") setCreatingMode(null);
                }}
                onBlur={() => void submitCreate()}
                placeholder={
                  creatingMode.kind === "note" ? "My Note.md" : "Folder Name"
                }
                className="w-full rounded bg-[#121215] px-2 py-1 text-xs text-zinc-100 outline-none ring-1 ring-zinc-700 focus:ring-orange-500"
              />
            </div>
          )}

          {/* Tree */}
          <div className="flex-1 overflow-y-auto px-1.5 pb-4">
            {tree.length === 0 ? (
              <div className="px-3 py-6 text-center text-xs text-zinc-500">
                Empty vault. Click{" "}
                <button
                  type="button"
                  onClick={() => startCreate("note")}
                  className="cursor-pointer text-orange-400 underline"
                >
                  New Note
                </button>{" "}
                to start writing.
              </div>
            ) : (
              <FileTree
                nodes={tree}
                activePath={activePath}
                dirtyPaths={dirtyPaths}
                conflictedPaths={conflictedPaths}
                pinnedPaths={new Set(pinnedPaths)}
                expandedFolders={expandedFolders}
                onToggleFolder={toggleFolder}
                onOpenNote={(p) => onOpenNote(p)}
                onTogglePin={onTogglePin}
                onStartCreateInFolder={(folder) => startCreate("note", folder)}
                onRename={onRename}
                onDelete={onDelete}
              />
            )}
          </div>
        </>
      ) : sidebarTab === "search" ? (
        <SearchPanel
          vaultPath={vaultPath}
          focusToken={searchFocusToken}
          onOpenMatch={(path, line) => onOpenNote(path, line)}
        />
      ) : (
        <TagsPanel
          vaultPath={vaultPath}
          refreshToken={tagsRefreshToken}
          onOpenNote={(path, line) => onOpenNote(path, line)}
        />
      )}
    </aside>
  );
}
