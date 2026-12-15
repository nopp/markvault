import { BookOpen, Code2, Columns2, Eye, History, Plus, X } from "lucide-react";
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
    <div className="flex h-10 shrink-0 items-center justify-between border-b border-[#2a2a30] bg-[#18181b] px-2">
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
        {tabs.map((tab) => {
          const isActive = tab.path === activePath;
          const isDirty = tab.content !== tab.savedContent;

          return (
            <div
              key={tab.path}
              onClick={() => onSelectTab(tab.path)}
              className={`group flex max-w-[200px] shrink-0 cursor-pointer items-center gap-2 rounded-t-md border-b-2 px-3 py-1.5 text-xs transition ${
                isActive
                  ? "border-orange-500 bg-[#1e1e1e] text-zinc-100"
                  : "border-transparent text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200"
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
                className="ml-0.5 cursor-pointer rounded p-0.5 text-zinc-500 opacity-60 transition hover:bg-white/10 hover:text-zinc-100 group-hover:opacity-100"
                title="Close tab"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          );
        })}

        <button
          type="button"
          onClick={onNewNote}
          title="New note (Ctrl/Cmd+N)"
          className="ml-1 cursor-pointer rounded p-1.5 text-zinc-500 transition hover:bg-white/[0.06] hover:text-zinc-200"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Actions + Mode Switcher */}
      {activePath && (
        <div className="ml-2 flex shrink-0 items-center gap-1.5">
          {canShowHistory && (
            <button
              type="button"
              onClick={onOpenHistory}
              title="Note History & Visual Diff (Ctrl/Cmd+Shift+G)"
              className="flex cursor-pointer items-center gap-1 rounded-md border border-[#2d2d34] bg-[#141417] px-2 py-1 text-[11px] text-zinc-400 transition hover:border-zinc-600 hover:text-zinc-100"
            >
              <History className="h-3 w-3 text-orange-400" />
              <span className="hidden lg:inline">History</span>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleSplit}
            title="Toggle Split View (Ctrl/Cmd+\)"
            className={`flex cursor-pointer items-center gap-1 rounded-md border px-2 py-1 text-[11px] transition ${
              splitOpen
                ? "border-orange-500/50 bg-orange-600/20 text-orange-200"
                : "border-[#2d2d34] bg-[#141417] text-zinc-400 hover:border-zinc-600 hover:text-zinc-100"
            }`}
          >
            <Columns2 className="h-3 w-3" />
            <span className="hidden lg:inline">Split</span>
          </button>

          <div
            className="flex shrink-0 items-center rounded-md border border-[#2d2d34] bg-[#141417] p-0.5 text-[11px]"
            title="Switch editor mode (Ctrl/Cmd+E)"
          >
          <button
            type="button"
            onClick={() => onChangeMode("live")}
            className={`flex cursor-pointer items-center gap-1 rounded px-2 py-1 transition ${
              mode === "live"
                ? "bg-orange-600/30 text-orange-200"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Eye className="h-3 w-3" />
            <span>Live</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeMode("source")}
            className={`flex cursor-pointer items-center gap-1 rounded px-2 py-1 transition ${
              mode === "source"
                ? "bg-orange-600/30 text-orange-200"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Code2 className="h-3 w-3" />
            <span>Source</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeMode("reading")}
            className={`flex cursor-pointer items-center gap-1 rounded px-2 py-1 transition ${
              mode === "reading"
                ? "bg-orange-600/30 text-orange-200"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <BookOpen className="h-3 w-3" />
            <span>Read</span>
          </button>
          </div>
        </div>
      )}
    </div>
  );
}
