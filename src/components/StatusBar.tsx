import {
  AlertTriangle,
  CheckCircle2,
  GitBranch,
  RefreshCw,
} from "lucide-react";
import type { EditorMode, GitStatus, VaultSettings } from "../types";

interface StatusBarProps {
  git: GitStatus | null;
  syncing: boolean;
  lastSyncText: string | null;
  settings: VaultSettings;
  activeContent: string | null;
  mode: EditorMode;
  onSyncNow: () => void;
  onOpenGitModal: () => void;
}

export function StatusBar({
  git,
  syncing,
  lastSyncText,
  settings,
  activeContent,
  mode,
  onSyncNow,
  onOpenGitModal,
}: StatusBarProps) {
  const words = activeContent
    ? activeContent.trim().split(/\s+/).filter(Boolean).length
    : 0;
  const chars = activeContent ? activeContent.length : 0;

  const hasConflict =
    Boolean(git?.isRebasing) || (git?.conflictedFiles.length ?? 0) > 0;
  const dirtyCount = git?.changedFiles.length ?? 0;

  return (
    <footer className="flex h-7 shrink-0 items-center justify-between border-t border-[#2a2a30] bg-[#161618] px-3 text-[11px] text-zinc-400 select-none">
      {/* Left: Git status & sync */}
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={onOpenGitModal}
          className={`flex cursor-pointer items-center gap-1.5 rounded px-1.5 py-0.5 transition hover:bg-white/10 ${
            hasConflict
              ? "bg-amber-500/20 text-amber-300"
              : git?.isRepo
                ? "text-zinc-300"
                : "text-zinc-500"
          }`}
          title="Open Git Sync settings & history (Ctrl/Cmd+G)"
        >
          {hasConflict ? (
            <AlertTriangle className="h-3 w-3 text-amber-400" />
          ) : (
            <GitBranch className="h-3 w-3 text-orange-400" />
          )}
          <span>
            {!git
              ? "Git"
              : !git.gitAvailable
                ? "Git missing"
                : !git.isRepo
                  ? "Git: Not initialized"
                  : git.branch}
          </span>

          {git?.isRepo && dirtyCount > 0 && !hasConflict && (
            <span className="rounded bg-orange-500/25 px-1 text-[10px] text-orange-200">
              {dirtyCount}
            </span>
          )}
          {git?.isRepo && (git.ahead > 0 || git.behind > 0) && (
            <span className="font-mono text-[10px] text-zinc-400">
              {git.ahead > 0 ? `↑${git.ahead}` : ""}
              {git.behind > 0 ? `↓${git.behind}` : ""}
            </span>
          )}
          {hasConflict && (
            <span className="font-semibold text-amber-300">Conflict!</span>
          )}
        </button>

        {git?.isRepo && (
          <button
            type="button"
            disabled={syncing}
            onClick={onSyncNow}
            title="Sync with Git now (Ctrl/Cmd+Shift+S)"
            className="flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-zinc-300 transition hover:bg-white/10 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3 w-3 ${syncing ? "animate-spin text-orange-400" : ""}`}
            />
            <span>{syncing ? "Syncing..." : "Sync"}</span>
          </button>
        )}

        {lastSyncText && (
          <span className="hidden items-center gap-1 text-zinc-500 sm:inline-flex">
            <CheckCircle2 className="h-3 w-3 text-emerald-500/80" />
            <span className="max-w-[260px] truncate">{lastSyncText}</span>
          </span>
        )}

        {settings.autoSyncEnabled && git?.isRepo && (
          <span className="hidden text-[10px] text-zinc-600 md:inline">
            Auto ({settings.autoSyncIntervalMinutes}m)
          </span>
        )}
      </div>

      {/* Right: Note stats, mode & version */}
      <div className="flex items-center gap-3 text-zinc-500">
        {activeContent !== null && (
          <>
            <span>{words} words</span>
            <span>{chars} chars</span>
            <span className="capitalize text-zinc-400">
              {mode === "live"
                ? "Live Preview"
                : mode === "source"
                  ? "Source"
                  : "Reading"}
            </span>
          </>
        )}
        <span className="font-mono text-[10px] text-zinc-500" title="MarkVault version">
          v{__APP_VERSION__}
        </span>
      </div>
    </footer>
  );
}
