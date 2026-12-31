import {
  AlertTriangle,
  CheckCircle2,
  GitBranch,
  KeyRound,
  RefreshCw,
} from "lucide-react";
import type {
  EditorMode,
  GitStatus,
  VaultEntryInfo,
  VaultSettings,
  WorkspaceView,
} from "../types";
import type { SettingsTab } from "./SettingsModal";
import { sshKeyShortName } from "../lib/vaultHelpers";

interface StatusBarProps {
  activeVault: VaultEntryInfo | null;
  git: GitStatus | null;
  syncing: boolean;
  lastSyncText: string | null;
  settings: VaultSettings;
  activeContent: string | null;
  mode: EditorMode;
  workspaceView: WorkspaceView;
  translucent?: boolean;
  onSyncNow: () => void;
  onOpenGitModal: () => void;
  onOpenSettings: (tab?: SettingsTab) => void;
}

export function StatusBar({
  activeVault,
  git,
  syncing,
  lastSyncText,
  settings,
  activeContent,
  mode,
  workspaceView,
  translucent = false,
  onSyncNow,
  onOpenGitModal,
  onOpenSettings,
}: StatusBarProps) {
  const words = activeContent
    ? activeContent.trim().split(/\s+/).filter(Boolean).length
    : 0;
  const chars = activeContent ? activeContent.length : 0;

  const hasConflict =
    Boolean(git?.isRebasing) || (git?.conflictedFiles.length ?? 0) > 0;
  const dirtyCount = git?.changedFiles.length ?? 0;
  const activeKeyName = sshKeyShortName(
    activeVault?.sshKeyPath ?? git?.sshKeyPath,
  );

  return (
    <footer
      className={`flex h-6 shrink-0 items-center justify-between border-t px-3 text-[11px] text-zinc-500 select-none ${
        translucent
          ? "border-white/[0.06] bg-black/25 backdrop-blur-md"
          : "border-white/[0.06] bg-[#131316]"
      }`}
    >
      {/* Left: Git status & sync */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onOpenGitModal}
          className={`flex cursor-pointer items-center gap-1.5 rounded px-1.5 py-0.5 transition hover:bg-white/[0.07] ${
            hasConflict
              ? "bg-amber-500/20 text-amber-300"
              : git?.isRepo
                ? "text-zinc-300"
                : "text-zinc-500"
          }`}
          title="Git Sync & History (Cmd/Ctrl+G)"
        >
          {hasConflict ? (
            <AlertTriangle className="h-3 w-3 text-amber-400" />
          ) : (
            <GitBranch className="h-3 w-3 text-orange-400/90" />
          )}
          <span>
            {!git
              ? "Git"
              : !git.gitAvailable
                ? "Git missing"
                : !git.isRepo
                  ? "No Git repo"
                  : git.branch}
          </span>

          {git?.isRepo && dirtyCount > 0 && !hasConflict && (
            <span className="rounded bg-orange-500/20 px-1 text-[10px] text-orange-200">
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
            <span className="font-semibold text-amber-300">Conflict</span>
          )}
        </button>

        {activeKeyName && (
          <button
            type="button"
            onClick={() => onOpenSettings("vaults")}
            title={`SSH key for this vault: ${activeVault?.sshKeyPath ?? git?.sshKeyPath}`}
            className="hidden cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] text-zinc-500 transition hover:bg-white/[0.07] hover:text-zinc-200 lg:inline-flex"
          >
            <KeyRound
              className={`h-2.5 w-2.5 ${
                activeVault?.sshKeyExists === false
                  ? "text-amber-400"
                  : "text-orange-400/75"
              }`}
            />
            <span className="max-w-[130px] truncate">{activeKeyName}</span>
          </button>
        )}

        {git?.isRepo && (
          <button
            type="button"
            disabled={syncing}
            onClick={onSyncNow}
            title={
              !lastSyncText && git.remoteUrl
                ? "Not synced in this session yet — click to sync with Git now (Cmd/Ctrl+Shift+S)"
                : "Sync with Git now (Cmd/Ctrl+Shift+S)"
            }
            className={`flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 transition disabled:opacity-50 ${
              !lastSyncText && git.remoteUrl && !syncing
                ? "bg-amber-500/15 text-amber-300 hover:bg-amber-500/25"
                : "text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100"
            }`}
          >
            <RefreshCw
              className={`h-3 w-3 ${syncing ? "animate-spin text-orange-400" : ""}`}
            />
            <span>
              {syncing
                ? "Syncing..."
                : !lastSyncText && git.remoteUrl
                  ? "Sync now"
                  : "Sync"}
            </span>
          </button>
        )}

        {lastSyncText && (
          <span className="hidden items-center gap-1 text-zinc-500 sm:inline-flex">
            <CheckCircle2 className="h-3 w-3 text-emerald-500/75" />
            <span className="max-w-[240px] truncate">{lastSyncText}</span>
          </span>
        )}

        {settings.autoSyncEnabled && git?.isRepo && (
          <button
            type="button"
            onClick={() => onOpenSettings("sync")}
            title="Configure scheduled sync"
            className="hidden cursor-pointer rounded px-1.5 py-0.5 text-[10px] text-zinc-500 transition hover:bg-white/[0.07] hover:text-zinc-200 md:inline"
          >
            Auto{" "}
            {settings.autoSyncIntervalMinutes === 60
              ? "1h"
              : `${settings.autoSyncIntervalMinutes}m`}
          </button>
        )}
      </div>

      {/* Right: Quiet document stats & version */}
      <div className="flex items-center gap-3 text-zinc-500">
        {activeContent !== null && workspaceView !== "terminal" && (
          <>
            <span>{words} words</span>
            <span className="hidden sm:inline">{chars} chars</span>
            <span className="text-zinc-400">
              {mode === "live"
                ? "Live"
                : mode === "source"
                  ? "Source"
                  : "Read"}
            </span>
          </>
        )}
        <span className="font-mono text-[10px] text-zinc-600" title="MarkVault version">
          v{__APP_VERSION__}
        </span>
      </div>
    </footer>
  );
}
