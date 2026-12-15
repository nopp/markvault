import { useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  Pencil,
  Pin,
  Trash2,
} from "lucide-react";
import type { FileNode } from "../types";
import { stripMarkdownExt } from "../lib/wikilinks";

interface FileTreeProps {
  nodes: FileNode[];
  activePath: string | null;
  dirtyPaths: Set<string>;
  conflictedPaths: Set<string>;
  pinnedPaths: Set<string>;
  expandedFolders: Set<string>;
  onToggleFolder: (path: string) => void;
  onOpenNote: (path: string) => void;
  onTogglePin: (path: string) => void;
  onStartCreateInFolder: (folderPath: string) => void;
  onRename: (oldPath: string, newPath: string) => Promise<void>;
  onDelete: (path: string, isDir: boolean) => Promise<void>;
  depth?: number;
}

export function FileTree({
  nodes,
  activePath,
  dirtyPaths,
  conflictedPaths,
  pinnedPaths,
  expandedFolders,
  onToggleFolder,
  onOpenNote,
  onTogglePin,
  onStartCreateInFolder,
  onRename,
  onDelete,
  depth = 0,
}: FileTreeProps) {
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);

  const beginRename = (node: FileNode) => {
    setConfirmDeletePath(null);
    setRenamingPath(node.path);
    setRenameValue(node.name);
  };

  const submitRename = async (node: FileNode) => {
    const trimmed = renameValue.trim();
    setRenamingPath(null);
    if (!trimmed || trimmed === node.name) return;

    const lastSlash = node.path.lastIndexOf("/");
    const parent = lastSlash === -1 ? "" : node.path.slice(0, lastSlash);
    const nextPath = parent ? `${parent}/${trimmed}` : trimmed;
    await onRename(node.path, nextPath);
  };

  return (
    <div className="select-none">
      {nodes.map((node) => {
        const isExpanded = expandedFolders.has(node.path);
        const isActive = !node.isDir && activePath === node.path;
        const isDirty = !node.isDir && dirtyPaths.has(node.path);
        const isConflicted = conflictedPaths.has(node.path);
        const isRenaming = renamingPath === node.path;
        const isConfirmingDelete = confirmDeletePath === node.path;

        return (
          <div key={node.path}>
            <div
              className={`group flex items-center gap-1.5 rounded-md py-1 pr-1.5 text-[13px] transition ${
                isActive
                  ? "bg-orange-500/20 text-zinc-100"
                  : "text-zinc-300 hover:bg-white/[0.05] hover:text-zinc-100"
              }`}
              style={{ paddingLeft: `${8 + depth * 14}px` }}
            >
              {node.isDir ? (
                <button
                  type="button"
                  onClick={() => onToggleFolder(node.path)}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
                >
                  {isExpanded ? (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                  )}
                  {isExpanded ? (
                    <FolderOpen className="h-3.5 w-3.5 shrink-0 text-orange-400/80" />
                  ) : (
                    <Folder className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                  )}
                  {isRenaming ? (
                    <input
                      autoFocus
                      value={renameValue}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => setRenameValue(e.target.value)}
                      onBlur={() => void submitRename(node)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void submitRename(node);
                        if (e.key === "Escape") setRenamingPath(null);
                      }}
                      className="w-full rounded bg-[#111114] px-1.5 py-0.5 text-xs text-zinc-100 outline-none ring-1 ring-orange-500"
                    />
                  ) : (
                    <span className="truncate font-medium">{node.name}</span>
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onOpenNote(node.path)}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
                >
                  <FileText
                    className={`h-3.5 w-3.5 shrink-0 ${
                      isConflicted
                        ? "text-amber-400"
                        : isActive
                          ? "text-orange-400"
                          : "text-zinc-500"
                    }`}
                  />
                  {isRenaming ? (
                    <input
                      autoFocus
                      value={renameValue}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => setRenameValue(e.target.value)}
                      onBlur={() => void submitRename(node)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void submitRename(node);
                        if (e.key === "Escape") setRenamingPath(null);
                      }}
                      className="w-full rounded bg-[#111114] px-1.5 py-0.5 text-xs text-zinc-100 outline-none ring-1 ring-orange-500"
                    />
                  ) : (
                    <span
                      className={`truncate ${isConflicted ? "text-amber-300" : ""}`}
                      title={node.path}
                    >
                      {stripMarkdownExt(node.name)}
                    </span>
                  )}
                  {isDirty && (
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-orange-400"
                      title="Unsaved changes"
                    />
                  )}
                </button>
              )}

              {!isRenaming && !isConfirmingDelete && (
                <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition group-hover:opacity-100">
                  {!node.isDir && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onTogglePin(node.path);
                      }}
                      title={pinnedPaths.has(node.path) ? "Unpin note" : "Pin note"}
                      className={`cursor-pointer rounded p-1 hover:bg-white/10 ${
                        pinnedPaths.has(node.path)
                          ? "text-orange-400"
                          : "text-zinc-400 hover:text-zinc-100"
                      }`}
                    >
                      <Pin className="h-3 w-3" />
                    </button>
                  )}
                  {node.isDir && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onStartCreateInFolder(node.path);
                      }}
                      title="New note in folder"
                      className="cursor-pointer rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
                    >
                      <FilePlus className="h-3 w-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      beginRename(node);
                    }}
                    title="Rename"
                    className="cursor-pointer rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
                  >
                    <Pencil className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setConfirmDeletePath(node.path);
                    }}
                    title="Delete"
                    className="cursor-pointer rounded p-1 text-zinc-400 hover:bg-red-500/20 hover:text-red-300"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              )}

              {isConfirmingDelete && (
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setConfirmDeletePath(null);
                      void onDelete(node.path, node.isDir);
                    }}
                    className="cursor-pointer rounded bg-red-500/80 px-1.5 py-0.5 text-[11px] font-medium text-white hover:bg-red-500"
                  >
                    Del
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setConfirmDeletePath(null);
                    }}
                    className="cursor-pointer rounded bg-zinc-700 px-1.5 py-0.5 text-[11px] text-zinc-200 hover:bg-zinc-600"
                  >
                    No
                  </button>
                </div>
              )}
            </div>

            {node.isDir && isExpanded && node.children.length > 0 && (
              <FileTree
                nodes={node.children}
                activePath={activePath}
                dirtyPaths={dirtyPaths}
                conflictedPaths={conflictedPaths}
                pinnedPaths={pinnedPaths}
                expandedFolders={expandedFolders}
                onToggleFolder={onToggleFolder}
                onOpenNote={onOpenNote}
                onTogglePin={onTogglePin}
                onStartCreateInFolder={onStartCreateInFolder}
                onRename={onRename}
                onDelete={onDelete}
                depth={depth + 1}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
