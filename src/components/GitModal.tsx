import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  Clock,
  FileWarning,
  GitBranch,
  History,
  KeyRound,
  Link2,
  RefreshCw,
  RotateCcw,
  X,
} from "lucide-react";
import type {
  GitCommitInfo,
  GitStatus,
  GitSyncResult,
  VaultEntryInfo,
  VaultSettings,
} from "../types";
import {
  gitAbortRebase,
  gitContinueRebase,
  gitInit,
  gitRecentCommits,
  gitSetRemote,
} from "../lib/api";
import { SYNC_INTERVAL_OPTIONS } from "./SettingsModal";
import { SshKeyPicker } from "./SshKeyPicker";

interface GitModalProps {
  open: boolean;
  vaultPath: string;
  activeVault: VaultEntryInfo | null;
  git: GitStatus | null;
  syncing: boolean;
  lastSyncResult: GitSyncResult | null;
  settings: VaultSettings;
  onUpdateSettings: (next: VaultSettings) => void;
  onSetVaultSshKey: (sshKeyPath: string | null) => Promise<void>;
  onClose: () => void;
  onSyncNow: (commitMessage?: string) => Promise<void>;
  onStatusUpdated: (status: GitStatus) => void;
  onOpenConflictedFile: (path: string) => void;
}

export function GitModal({
  open,
  vaultPath,
  activeVault,
  git,
  syncing,
  lastSyncResult,
  settings,
  onUpdateSettings,
  onSetVaultSshKey,
  onClose,
  onSyncNow,
  onStatusUpdated,
  onOpenConflictedFile,
}: GitModalProps) {
  const [remoteInput, setRemoteInput] = useState("");
  const [initSshKey, setInitSshKey] = useState<string | null>(null);
  const [commitMsg, setCommitMsg] = useState("");
  const [commits, setCommits] = useState<GitCommitInfo[]>([]);
  const [busyAction, setBusyAction] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const effectiveSshKey = activeVault?.sshKeyPath ?? git?.sshKeyPath ?? null;

  useEffect(() => {
    if (!open) return;
    setError(null);
    setRemoteInput(git?.remoteUrl ?? "");
    setInitSshKey(effectiveSshKey);
    if (git?.isRepo) {
      gitRecentCommits(vaultPath, 10)
        .then(setCommits)
        .catch(() => setCommits([]));
    }
  }, [open, git?.remoteUrl, git?.isRepo, git?.lastCommit, vaultPath, effectiveSshKey]);

  if (!open) return null;

  const hasConflicts =
    Boolean(git?.isRebasing) || (git?.conflictedFiles.length ?? 0) > 0;

  const handleInit = async () => {
    setBusyAction(true);
    setError(null);
    try {
      const next = await gitInit(
        vaultPath,
        remoteInput.trim() || undefined,
        initSshKey,
      );
      if (initSshKey !== effectiveSshKey) {
        await onSetVaultSshKey(initSshKey);
      }
      onStatusUpdated(next);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusyAction(false);
    }
  };

  const handleSaveRemote = async () => {
    if (!remoteInput.trim()) return;
    setBusyAction(true);
    setError(null);
    try {
      const next = await gitSetRemote(vaultPath, remoteInput.trim());
      onStatusUpdated(next);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusyAction(false);
    }
  };

  const handleSshKeyChange = async (nextKey: string | null) => {
    setBusyAction(true);
    setError(null);
    try {
      await onSetVaultSshKey(nextKey);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusyAction(false);
    }
  };

  const handleAbortRebase = async () => {
    setBusyAction(true);
    setError(null);
    try {
      const next = await gitAbortRebase(vaultPath);
      onStatusUpdated(next);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusyAction(false);
    }
  };

  const handleContinueRebase = async () => {
    setBusyAction(true);
    setError(null);
    try {
      const next = await gitContinueRebase(vaultPath);
      onStatusUpdated(next);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusyAction(false);
    }
  };

  const handleSyncClick = async () => {
    setError(null);
    await onSyncNow(commitMsg.trim() || undefined);
    setCommitMsg("");
    if (git?.isRepo) {
      gitRecentCommits(vaultPath, 10)
        .then(setCommits)
        .catch(() => {});
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-[2px]"
      onMouseDown={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-[#34343d] bg-[#1e1e24] shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#2c2c34] px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2">
            <GitBranch className="h-4 w-4 shrink-0 text-orange-400" />
            <h2 className="truncate text-sm font-semibold text-zinc-100">
              Git Sync{activeVault ? ` — ${activeVault.name}` : ""}
            </h2>
            {git?.isRepo && (
              <span className="shrink-0 rounded bg-zinc-800 px-2 py-0.5 font-mono text-[11px] text-zinc-300">
                {git.branch}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5 text-sm">
          {error && (
            <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-200">
              {error}
            </div>
          )}

          {!git?.gitAvailable ? (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-200">
              Git executable was not found in PATH. Install Git on your system to
              enable vault sync.
            </div>
          ) : !git.isRepo ? (
            <div className="space-y-4">
              <p className="text-xs leading-relaxed text-zinc-400">
                This vault is not a Git repository yet. Initialize it below (a
                clean <code className="text-zinc-200">.gitignore</code> will be
                created automatically) and optionally link your private GitHub
                repository with a dedicated SSH key.
              </p>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-300">
                  Remote Git URL (optional — SSH recommended)
                </label>
                <input
                  value={remoteInput}
                  onChange={(e) => setRemoteInput(e.target.value)}
                  placeholder="git@github.com:your-user/my-notes-vault.git"
                  className="w-full rounded-lg border border-[#34343d] bg-[#141418] px-3 py-2 font-mono text-xs text-zinc-100 outline-none focus:border-orange-500"
                />
              </div>

              <div className="space-y-1.5">
                <label className="flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                  <KeyRound className="h-3.5 w-3.5 text-orange-400" />
                  <span>SSH Key (optional — isolated per vault)</span>
                </label>
                <SshKeyPicker
                  value={initSshKey}
                  onChange={setInitSshKey}
                  vaultPath={vaultPath}
                  remoteUrl={remoteInput.trim() || null}
                  disabled={busyAction}
                />
              </div>

              <button
                type="button"
                disabled={busyAction}
                onClick={() => void handleInit()}
                className="flex cursor-pointer items-center gap-2 rounded-lg bg-orange-600 px-4 py-2 text-xs font-medium text-white transition hover:bg-orange-500 disabled:opacity-50"
              >
                <GitBranch className="h-3.5 w-3.5" />
                Initialize Git Repository
              </button>
            </div>
          ) : (
            <>
              {/* Conflict Alert */}
              {hasConflicts && (
                <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-4">
                  <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-amber-300">
                    <AlertTriangle className="h-4 w-4" />
                    <span>Merge conflict detected during sync</span>
                  </div>
                  <p className="mb-3 text-xs text-amber-100/80">
                    Open the conflicted file(s) below, remove the{" "}
                    <code>&lt;&lt;&lt;&lt;&lt;&lt;&lt;</code> /{" "}
                    <code>&gt;&gt;&gt;&gt;&gt;&gt;&gt;</code> markers and save,
                    then click <strong>Continue Rebase</strong> — or abort to
                    restore your previous local state.
                  </p>

                  {git.conflictedFiles.length > 0 && (
                    <div className="mb-3 space-y-1">
                      {git.conflictedFiles.map((file) => (
                        <button
                          key={file}
                          type="button"
                          onClick={() => {
                            onOpenConflictedFile(file);
                            onClose();
                          }}
                          className="flex w-full cursor-pointer items-center gap-2 rounded bg-black/25 px-2.5 py-1.5 text-left font-mono text-xs text-amber-200 hover:bg-black/40"
                        >
                          <FileWarning className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{file}</span>
                          <span className="ml-auto text-[10px] underline">
                            Open in editor
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => void handleContinueRebase()}
                      className="flex cursor-pointer items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
                    >
                      <Check className="h-3.5 w-3.5" />
                      Continue Rebase
                    </button>
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => void handleAbortRebase()}
                      className="flex cursor-pointer items-center gap-1.5 rounded-md bg-zinc-700 px-3 py-1.5 text-xs font-medium text-zinc-100 hover:bg-zinc-600"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Abort Rebase
                    </button>
                  </div>
                </div>
              )}

              {/* Sync Now Section */}
              <div className="space-y-2.5 rounded-lg border border-[#2c2c34] bg-[#18181d] p-3.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-zinc-200">
                    Manual Sync (commit + pull --rebase + push)
                  </span>
                  <span className="text-zinc-500">
                    {git.changedFiles.length} local change
                    {git.changedFiles.length === 1 ? "" : "s"}
                  </span>
                </div>

                <div className="flex gap-2">
                  <input
                    value={commitMsg}
                    onChange={(e) => setCommitMsg(e.target.value)}
                    placeholder="Optional commit message (default: vault sync timestamp)"
                    className="min-w-0 flex-1 rounded-lg border border-[#32323a] bg-[#121216] px-3 py-1.5 text-xs text-zinc-100 outline-none focus:border-orange-500"
                  />
                  <button
                    type="button"
                    disabled={syncing || hasConflicts}
                    onClick={() => void handleSyncClick()}
                    className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-orange-600 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-orange-500 disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`}
                    />
                    Sync Now
                  </button>
                </div>

                {lastSyncResult && (
                  <div className="rounded bg-[#111115] px-2.5 py-2 font-mono text-[11px] text-zinc-400">
                    <div
                      className={
                        lastSyncResult.success
                          ? "text-emerald-400"
                          : "text-amber-300"
                      }
                    >
                      {lastSyncResult.summary}
                    </div>
                    {lastSyncResult.logs.map((line, idx) => (
                      <div key={idx} className="text-zinc-500">
                        • {line}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Remote URL */}
              <div className="space-y-2">
                <label className="flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                  <Link2 className="h-3.5 w-3.5 text-zinc-400" />
                  Remote Origin
                </label>
                <div className="flex gap-2">
                  <input
                    value={remoteInput}
                    onChange={(e) => setRemoteInput(e.target.value)}
                    placeholder="git@github.com:user/vault.git"
                    className="min-w-0 flex-1 rounded-lg border border-[#32323a] bg-[#141418] px-3 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-orange-500"
                  />
                  <button
                    type="button"
                    disabled={busyAction || !remoteInput.trim()}
                    onClick={() => void handleSaveRemote()}
                    className="cursor-pointer rounded-lg border border-[#383842] bg-[#26262d] px-3 py-1.5 text-xs text-zinc-200 hover:bg-[#30303a] disabled:opacity-50"
                  >
                    Save
                  </button>
                </div>
              </div>

              {/* Per-Vault SSH Key */}
              <div className="space-y-2 rounded-lg border border-[#2c2c34] bg-[#18181d] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-1.5 text-xs font-medium text-zinc-200">
                    <KeyRound className="h-3.5 w-3.5 text-orange-400" />
                    <span>SSH Key for this Vault</span>
                  </label>
                  <span className="text-[10.5px] text-zinc-500">
                    Writes local <code className="text-zinc-400">core.sshCommand</code>
                  </span>
                </div>
                <SshKeyPicker
                  value={effectiveSshKey}
                  onChange={handleSshKeyChange}
                  vaultPath={vaultPath}
                  remoteUrl={remoteInput.trim() || git.remoteUrl}
                  disabled={busyAction || syncing}
                />
                <p className="text-[11px] text-zinc-500">
                  Assign a dedicated SSH private key (with{" "}
                  <code className="text-zinc-400">IdentitiesOnly=yes</code>) so
                  each vault can sync with a different GitHub/GitLab account.
                </p>
              </div>

              {/* Auto-Sync Settings */}
              <div className="space-y-2.5 rounded-lg border border-[#2c2c34] bg-[#18181d] p-3.5">
                <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-200">
                  <Clock className="h-3.5 w-3.5 text-orange-400" />
                  Automatic Sync
                </div>

                <label className="flex cursor-pointer items-center justify-between text-xs text-zinc-300">
                  <span>Periodic background sync</span>
                  <input
                    type="checkbox"
                    checked={settings.autoSyncEnabled}
                    onChange={(e) =>
                      onUpdateSettings({
                        ...settings,
                        autoSyncEnabled: e.target.checked,
                      })
                    }
                    className="accent-orange-500"
                  />
                </label>

                {settings.autoSyncEnabled && (
                  <div className="space-y-1.5">
                    <div className="text-xs text-zinc-400">Sync interval</div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {SYNC_INTERVAL_OPTIONS.map((opt) => {
                        const active =
                          settings.autoSyncIntervalMinutes === opt.minutes;
                        return (
                          <button
                            key={opt.minutes}
                            type="button"
                            onClick={() =>
                              onUpdateSettings({
                                ...settings,
                                autoSyncIntervalMinutes: opt.minutes,
                              })
                            }
                            className={`cursor-pointer rounded-md border px-2 py-1 text-xs font-medium transition ${
                              active
                                ? "border-orange-500 bg-orange-600/25 text-orange-200"
                                : "border-[#32323a] bg-[#121216] text-zinc-400 hover:text-zinc-200"
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <label className="flex cursor-pointer items-center justify-between text-xs text-zinc-300">
                  <span>Sync automatically on startup (off by default)</span>
                  <input
                    type="checkbox"
                    checked={settings.syncOnOpen}
                    onChange={(e) =>
                      onUpdateSettings({
                        ...settings,
                        syncOnOpen: e.target.checked,
                      })
                    }
                    className="accent-orange-500"
                  />
                </label>
              </div>

              {/* Changed Files */}
              {git.changedFiles.length > 0 && (
                <div>
                  <div className="mb-1.5 text-xs font-medium text-zinc-400">
                    Pending Changes ({git.changedFiles.length})
                  </div>
                  <div className="max-h-28 space-y-1 overflow-y-auto rounded-lg border border-[#2c2c34] bg-[#141418] p-2 font-mono text-[11px]">
                    {git.changedFiles.map((f) => (
                      <div
                        key={f.path}
                        className="flex items-center justify-between gap-2 text-zinc-300"
                      >
                        <span className="truncate">{f.path}</span>
                        <span className="shrink-0 rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-zinc-400">
                          {f.status}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Recent Commits */}
              {commits.length > 0 && (
                <div>
                  <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-zinc-400">
                    <History className="h-3.5 w-3.5" />
                    Recent Commits
                  </div>
                  <div className="max-h-36 space-y-1 overflow-y-auto rounded-lg border border-[#2c2c34] bg-[#141418] p-2 text-xs">
                    {commits.map((c) => (
                      <div
                        key={c.hash}
                        className="flex items-center gap-2 text-[11.5px]"
                      >
                        <span className="font-mono text-orange-400">
                          {c.hash}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-zinc-300">
                          {c.message}
                        </span>
                        <span className="shrink-0 text-[10px] text-zinc-500">
                          {c.date}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
