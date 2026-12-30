import {
  BookOpen,
  Code2,
  Columns2,
  Eye,
  History,
  Plus,
  X,
} from "lucide-react";
import type { EditorMode, OpenTab } from "../types";
import { stripMarkdownExt } from "../lib/wikilinks";

interface TabBarProps {
  tabs: OpenTab[];
  activePath: string | null;
  mode: EditorMode;
  splitOpen: boolean;
  canShowHistory: boolean;
  onSelectTab: (path: string) => void;
  onCloseTab: (path: string) => void;
  onNewNote: () => void;
  onChangeMode: (mode: EditorMode) => void;
  onToggleSplit: () => void;
  onOpenHistory: () => void;
}

export function TabBar({
  tabs,
  activePath,
  mode,
  splitOpen,
  canShowHistory,
  onSelectTab,
  onCloseTab,
  onNewNote,
  onChangeMode,
  onToggleSplit,
  onOpenHistory,
}: TabBarProps) {
  return (
    <div className="flex h-full min-w-0 flex-1 items-center justify-between gap-2">
      {/* Note Tabs + Draggable Window Spacer */}
      <div className="flex h-full min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
        {tabs.map((tab) => {
          const isActive = tab.path === activePath;
          const isDirty = tab.content !== tab.savedContent;

          return (
            <div
              key={tab.path}
              onClick={() => onSelectTab(tab.path)}
              className={`group flex h-7 max-w-[190px] shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-xs transition ${
                isActive
                  ? "bg-white/[0.09] text-zinc-100"
                  : "text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-200"
              }`}
              title={tab.path}
            >
              <span className="truncate">{stripMarkdownExt(tab.name)}</span>
              {isDirty && (
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-orange-400"
                  title="Unsaved"
                />
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseTab(tab.path);
                }}
                className="ml-0.5 cursor-pointer rounded p-0.5 text-zinc-500 opacity-0 transition hover:bg-white/10 hover:text-zinc-100 group-hover:opacity-100"
                title="Close tab (Cmd/Ctrl+W)"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          );
        })}

        <button
          type="button"
          onClick={onNewNote}
          title="New note (Cmd/Ctrl+N)"
          className="ml-0.5 flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-zinc-500 transition hover:bg-white/[0.06] hover:text-zinc-200"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>

        {/* Window drag handle in empty tab strip space */}
        <div
          data-tauri-drag-region
          className="h-full min-w-[24px] flex-1"
        />
      </div>

      {/* Minimal Ghost Actions + Mode Switcher */}
      {activePath && (
        <div className="flex shrink-0 items-center gap-1">
          {canShowHistory && (
            <button
              type="button"
              onClick={onOpenHistory}
              title="Note History & Visual Diff (Cmd/Ctrl+Shift+G)"
              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-zinc-400 transition hover:bg-white/[0.07] hover:text-orange-300"
            >
              <History className="h-3.5 w-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={onToggleSplit}
            title="Split Note View — open two notes side-by-side (Cmd/Ctrl+\)"
            className={`flex h-7 w-7 cursor-pointer items-center justify-center rounded-md transition ${
              splitOpen
                ? "bg-orange-500/20 text-orange-300"
                : "text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100"
            }`}
          >
            <Columns2 className="h-3.5 w-3.5" />
          </button>

          <div
            className="ml-0.5 flex shrink-0 items-center rounded-md bg-white/[0.04] p-0.5 text-[11px]"
            title="Switch editor mode (Cmd/Ctrl+E)"
          >
            <button
              type="button"
              onClick={() => onChangeMode("live")}
              className={`flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 transition ${
                mode === "live"
                  ? "bg-white/[0.12] text-zinc-100"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <Eye className="h-3 w-3" />
              <span className="hidden xl:inline">Live</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeMode("source")}
              className={`flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 transition ${
                mode === "source"
                  ? "bg-white/[0.12] text-zinc-100"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <Code2 className="h-3 w-3" />
              <span className="hidden xl:inline">Src</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeMode("reading")}
              className={`flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 transition ${
                mode === "reading"
                  ? "bg-white/[0.12] text-zinc-100"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <BookOpen className="h-3 w-3" />
              <span className="hidden xl:inline">Read</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
