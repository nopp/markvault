import {
  AlertTriangle,
  CheckCircle2,
  EyeOff,
  GitBranch,
  KeyRound,
  Lock,
  Plug,
  RefreshCw,
  Settings,
} from "lucide-react";
import type {
  EditorMode,
  GitStatus,
  LockStatus,
  McpStatus,
  VaultEntryInfo,
  VaultSettings,
} from "../types";
import type { SettingsTab } from "./SettingsModal";
import { sshKeyShortName } from "../lib/vaultHelpers";

interface StatusBarProps {
  activeVault: VaultEntryInfo | null;
  git: GitStatus | null;
  syncing: boolean;
  lastSyncText: string | null;
  settings: VaultSettings;
  lockStatus: LockStatus;
  mcpStatus: McpStatus | null;
  activeContent: string | null;
  mode: EditorMode;
  onSyncNow: () => void;
  onOpenGitModal: () => void;
  onOpenSettings: (tab?: SettingsTab) => void;
  onOpenSecretNotes: () => void;
  onLockNow: () => void;
}

export function StatusBar({
  activeVault,
  git,
  syncing,
  lastSyncText,
  settings,
  lockStatus,
  mcpStatus,
  activeContent,
  mode,
  onSyncNow,
  onOpenGitModal,
  onOpenSettings,
  onOpenSecretNotes,
  onLockNow,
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

        {activeKeyName && (
          <button
            type="button"
            onClick={() => onOpenSettings("vaults")}
            title={`SSH key for this vault: ${activeVault?.sshKeyPath ?? git?.sshKeyPath}`}
            className="hidden cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] text-zinc-400 transition hover:bg-white/10 hover:text-orange-200 lg:inline-flex"
          >
            <KeyRound
              className={`h-2.5 w-2.5 ${
                activeVault?.sshKeyExists === false
                  ? "text-amber-400"
                  : "text-orange-400/80"
              }`}
            />
            <span className="max-w-[140px] truncate">{activeKeyName}</span>
          </button>
        )}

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
          <button
            type="button"
            onClick={() => onOpenSettings("sync")}
            title="Configure scheduled sync"
            className="hidden cursor-pointer rounded px-1.5 py-0.5 text-[10px] text-zinc-400 transition hover:bg-white/10 hover:text-zinc-200 md:inline"
          >
            Auto:{" "}
            {settings.autoSyncIntervalMinutes === 60
              ? "1h"
              : `${settings.autoSyncIntervalMinutes}m`}
          </button>
        )}
      </div>

      {/* Right: Note stats, mode, lock, settings & version */}
      <div className="flex items-center gap-2.5 text-zinc-500">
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
        <button
          type="button"
          onClick={() => onOpenSettings("mcp")}
          title={
            mcpStatus?.running
              ? `MCP Server active (${mcpStatus.allowWrite ? "Read & Write, no delete" : "Read-Only"}) on ${mcpStatus.endpoint}`
              : "Configure MCP Server for AI assistants"
          }
          className={`flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 transition hover:bg-white/10 ${
            mcpStatus?.running
              ? "text-emerald-300"
              : "text-zinc-400 hover:text-zinc-100"
          }`}
        >
          <Plug className="h-3 w-3" />
          <span className="text-[10.5px]">
            {mcpStatus?.running && mcpStatus.allowWrite ? "MCP R/W" : "MCP"}
          </span>
          {mcpStatus?.running && (
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          )}
        </button>
        <button
          type="button"
          onClick={onOpenSecretNotes}
          title="Hidden Encrypted Notes (Ctrl/Cmd+Shift+H)"
          className="cursor-pointer rounded p-0.5 text-zinc-400 hover:bg-white/10 hover:text-orange-300"
        >
          <EyeOff className="h-3 w-3" />
        </button>
        {lockStatus.enabled && (
          <button
            type="button"
            onClick={onLockNow}
            title="Lock MarkVault (Ctrl/Cmd+L)"
            className="cursor-pointer rounded p-0.5 text-zinc-400 hover:bg-white/10 hover:text-orange-300"
          >
            <Lock className="h-3 w-3" />
          </button>
        )}
        <button
          type="button"
          onClick={() => onOpenSettings()}
          title="Settings: Sync Schedule, Backup/Restore, Security (Ctrl/Cmd+,)"
          className="cursor-pointer rounded p-0.5 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
        >
          <Settings className="h-3 w-3" />
        </button>
        <span className="font-mono text-[10px] text-zinc-500" title="MarkVault version">
          v{__APP_VERSION__}
        </span>
      </div>
    </footer>
  );
}
