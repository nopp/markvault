import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Clock,
  Download,
  FolderOpen,
  Lock,
  Shield,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";
import type {
  BackupInspection,
  BackupResult,
  GitStatus,
  LockStatus,
  SyncIntervalMinutes,
  VaultSettings,
} from "../types";
import {
  backupVault,
  disableAppPassword,
  inspectBackup,
  pickBackupOpenPath,
  pickBackupSavePath,
  pickVaultFolder,
  restoreVault,
  setAppPassword,
  setAutoLockMinutes,
} from "../lib/api";

export const SYNC_INTERVAL_OPTIONS: Array<{
  minutes: SyncIntervalMinutes;
  label: string;
}> = [
  { minutes: 5, label: "5 min" },
  { minutes: 15, label: "15 min" },
  { minutes: 30, label: "30 min" },
  { minutes: 60, label: "1 hr" },
];

const AUTO_LOCK_OPTIONS = [
  { minutes: 0, label: "Never" },
  { minutes: 5, label: "5 min" },
  { minutes: 15, label: "15 min" },
  { minutes: 30, label: "30 min" },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export type SettingsTab = "sync" | "backup" | "security";

interface SettingsModalProps {
  open: boolean;
  initialTab?: SettingsTab;
  vaultPath: string | null;
  git: GitStatus | null;
  settings: VaultSettings;
  lockStatus: LockStatus;
  onClose: () => void;
  onUpdateSettings: (next: VaultSettings) => void;
  onUpdateLockStatus: (next: LockStatus) => void;
  onLockNow: () => void;
  onBeforeBackup: () => Promise<void>;
  onRestoredVault: (destVaultPath: string, switchToVault: boolean) => Promise<void>;
  onOpenGitModal: () => void;
}

export function SettingsModal({
  open,
  initialTab = "sync",
  vaultPath,
  git,
  settings,
  lockStatus,
  onClose,
  onUpdateSettings,
  onUpdateLockStatus,
  onLockNow,
  onBeforeBackup,
  onRestoredVault,
  onOpenGitModal,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>(initialTab);

  // Backup state
  const [encryptBackup, setEncryptBackup] = useState(true);
  const [backupPassword, setBackupPassword] = useState("");
  const [backupPasswordConfirm, setBackupPasswordConfirm] = useState("");
  const [includeGit, setIncludeGit] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [lastBackup, setLastBackup] = useState<BackupResult | null>(null);

  // Restore state
  const [restoreFile, setRestoreFile] = useState<BackupInspection | null>(null);
  const [restorePassword, setRestorePassword] = useState("");
  const [restoreTargetMode, setRestoreTargetMode] = useState<"new" | "current">("new");
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreSuccess, setRestoreSuccess] = useState<string | null>(null);

  // Security state
  const [currentPwd, setCurrentPwd] = useState("");
  const [newPwd, setNewPwd] = useState("");
  const [confirmPwd, setConfirmPwd] = useState("");
  const [disablePwd, setDisablePwd] = useState("");
  const [secBusy, setSecBusy] = useState(false);
  const [secError, setSecError] = useState<string | null>(null);
  const [secNotice, setSecNotice] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setBackupError(null);
      setRestoreError(null);
      setRestoreSuccess(null);
      setSecError(null);
      setSecNotice(null);
    }
  }, [open, initialTab]);

  if (!open) return null;

  const handleExportBackup = async () => {
    if (!vaultPath) return;
    setBackupError(null);
    setLastBackup(null);

    if (encryptBackup) {
      if (backupPassword.trim().length < 4) {
        setBackupError("Backup password must be at least 4 characters.");
        return;
      }
      if (backupPassword !== backupPasswordConfirm) {
        setBackupError("Backup passwords do not match.");
        return;
      }
    }

    const vaultName = (vaultPath.split(/[/\\]/).filter(Boolean).pop() || "vault")
      .replace(/[^a-zA-Z0-9_-]+/g, "-");
    const dateStamp = new Date().toISOString().slice(0, 10);
    const ext = encryptBackup ? "mvbackup" : "zip";
    const defaultName = `${vaultName}-backup-${dateStamp}.${ext}`;

    setBackupBusy(true);
    try {
      await onBeforeBackup();
      const destPath = await pickBackupSavePath(defaultName, encryptBackup);
      if (!destPath) return;

      const res = await backupVault(
        vaultPath,
        destPath,
        encryptBackup ? backupPassword.trim() : undefined,
        includeGit,
      );
      setLastBackup(res);
      setBackupPassword("");
      setBackupPasswordConfirm("");
    } catch (e) {
      setBackupError(String(e));
    } finally {
      setBackupBusy(false);
    }
  };

  const handlePickRestoreFile = async () => {
    setRestoreError(null);
    setRestoreSuccess(null);
    setRestorePassword("");
    try {
      const selected = await pickBackupOpenPath();
      if (!selected) return;
      const inspection = await inspectBackup(selected);
      setRestoreFile(inspection);
    } catch (e) {
      setRestoreFile(null);
      setRestoreError(String(e));
    }
  };

  const handleRunRestore = async () => {
    if (!restoreFile) return;
    setRestoreError(null);
    setRestoreSuccess(null);

    if (restoreFile.encrypted && !restorePassword.trim()) {
      setRestoreError("Enter the backup password to decrypt and restore.");
      return;
    }

    let destination: string | null = null;
    if (restoreTargetMode === "current") {
      if (!vaultPath) {
        setRestoreError("No vault is currently open.");
        return;
      }
      destination = vaultPath;
    } else {
      destination = await pickVaultFolder();
      if (!destination) return;
    }

    setRestoreBusy(true);
    try {
      const res = await restoreVault(
        restoreFile.path,
        destination,
        restoreFile.encrypted ? restorePassword.trim() : undefined,
      );
      await onRestoredVault(res.destPath, restoreTargetMode === "new");
      setRestoreSuccess(
        `Restored ${res.fileCount} file(s) to ${res.destPath}.`,
      );
      setRestorePassword("");
      setRestoreFile(null);
    } catch (e) {
      setRestoreError(String(e));
    } finally {
      setRestoreBusy(false);
    }
  };

  const handleEnableOrChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSecError(null);
    setSecNotice(null);

    if (newPwd.length < 4) {
      setSecError("Password must be at least 4 characters.");
      return;
    }
    if (newPwd !== confirmPwd) {
      setSecError("Passwords do not match.");
      return;
    }

    setSecBusy(true);
    try {
      const next = await setAppPassword(
        newPwd,
        lockStatus.enabled ? currentPwd : undefined,
        lockStatus.autoLockMinutes,
      );
      onUpdateLockStatus(next);
      setCurrentPwd("");
      setNewPwd("");
      setConfirmPwd("");
      setSecNotice(
        lockStatus.enabled
          ? "Password updated successfully."
          : "App password lock enabled.",
      );
    } catch (err) {
      setSecError(String(err));
    } finally {
      setSecBusy(false);
    }
  };

  const handleDisablePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSecError(null);
    setSecNotice(null);
    if (!disablePwd) {
      setSecError("Enter your current password to disable App Lock.");
      return;
    }

    setSecBusy(true);
    try {
      const next = await disableAppPassword(disablePwd);
      onUpdateLockStatus(next);
      setDisablePwd("");
      setSecNotice("App password lock disabled.");
    } catch (err) {
      setSecError(String(err));
    } finally {
      setSecBusy(false);
    }
  };

  const handleChangeAutoLock = async (minutes: number) => {
    setSecError(null);
    try {
      const next = await setAutoLockMinutes(minutes);
      onUpdateLockStatus(next);
    } catch (err) {
      setSecError(String(err));
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-[2px]"
      onMouseDown={onClose}
    >
      <div
        className="flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[#34343d] bg-[#1e1e24] shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#2c2c34] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-zinc-100">Settings</h2>
            <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
              v{__APP_VERSION__}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tab bar */}
        <div className="flex gap-1 border-b border-[#2c2c34] bg-[#18181d] px-4 py-2 text-xs">
          <button
            type="button"
            onClick={() => setTab("sync")}
            className={`flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition ${
              tab === "sync"
                ? "bg-orange-600/20 text-orange-200 ring-1 ring-orange-500/30"
                : "text-zinc-400 hover:bg-white/5 hover:text-zinc-200"
            }`}
          >
            <Clock className="h-3.5 w-3.5" />
            Sync Schedule
          </button>
          <button
            type="button"
            onClick={() => setTab("backup")}
            className={`flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition ${
              tab === "backup"
                ? "bg-orange-600/20 text-orange-200 ring-1 ring-orange-500/30"
                : "text-zinc-400 hover:bg-white/5 hover:text-zinc-200"
            }`}
          >
            <Archive className="h-3.5 w-3.5" />
            Backup &amp; Restore
          </button>
          <button
            type="button"
            onClick={() => setTab("security")}
            className={`flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition ${
              tab === "security"
                ? "bg-orange-600/20 text-orange-200 ring-1 ring-orange-500/30"
                : "text-zinc-400 hover:bg-white/5 hover:text-zinc-200"
            }`}
          >
            <Shield className="h-3.5 w-3.5" />
            Security
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-5 text-sm">
          {tab === "sync" && (
            <div className="space-y-4">
              <div className="space-y-3 rounded-lg border border-[#2c2c34] bg-[#18181d] p-4">
                <label className="flex cursor-pointer items-center justify-between gap-4">
                  <div>
                    <div className="text-xs font-semibold text-zinc-100">
                      Scheduled automatic Git sync
                    </div>
                    <div className="text-[11px] text-zinc-400">
                      Automatically commit, pull (--rebase), and push changes in
                      the background.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.autoSyncEnabled}
                    onChange={(e) =>
                      onUpdateSettings({
                        ...settings,
                        autoSyncEnabled: e.target.checked,
                      })
                    }
                    className="h-4 w-4 accent-orange-500"
                  />
                </label>

                {settings.autoSyncEnabled && (
                  <div className="border-t border-[#2a2a32] pt-3">
                    <div className="mb-2 text-xs font-medium text-zinc-300">
                      Sync interval
                    </div>
                    <div className="grid grid-cols-4 gap-2">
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
                            className={`cursor-pointer rounded-lg border px-3 py-2 text-xs font-medium transition ${
                              active
                                ? "border-orange-500 bg-orange-600/25 text-orange-200"
                                : "border-[#32323a] bg-[#141418] text-zinc-400 hover:border-zinc-600 hover:text-zinc-200"
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <label className="flex cursor-pointer items-center justify-between gap-4 border-t border-[#2a2a32] pt-3">
                  <div>
                    <div className="text-xs font-medium text-zinc-200">
                      Sync when opening vault
                    </div>
                    <div className="text-[11px] text-zinc-500">
                      Pull latest notes immediately upon opening a vault.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.syncOnOpen}
                    onChange={(e) =>
                      onUpdateSettings({
                        ...settings,
                        syncOnOpen: e.target.checked,
                      })
                    }
                    className="h-4 w-4 accent-orange-500"
                  />
                </label>
              </div>

              {vaultPath && (
                <div className="flex items-center justify-between rounded-lg border border-[#2c2c34] bg-[#151519] px-4 py-3 text-xs">
                  <span className="text-zinc-400">
                    {git?.isRepo
                      ? `Git repository connected (${git.branch}${git.remoteUrl ? "" : ", no remote yet"}).`
                      : "Current vault is not initialized as a Git repository yet."}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenGitModal();
                    }}
                    className="cursor-pointer rounded-md bg-white/5 px-2.5 py-1 text-orange-300 hover:bg-white/10"
                  >
                    Open Git Sync
                  </button>
                </div>
              )}
            </div>
          )}

          {tab === "backup" && (
            <div className="space-y-5">
              {/* Export Backup */}
              <div className="space-y-3 rounded-lg border border-[#2c2c34] bg-[#18181d] p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
                  <Download className="h-4 w-4 text-orange-400" />
                  <span>Export Vault Backup</span>
                </div>

                {!vaultPath ? (
                  <p className="text-xs text-zinc-500">
                    Open a vault first to export a backup file.
                  </p>
                ) : (
                  <>
                    <label className="flex cursor-pointer items-center justify-between text-xs text-zinc-300">
                      <span>
                        Encrypt backup with password (AES-256-GCM{" "}
                        <code className="text-orange-300">.mvbackup</code>)
                      </span>
                      <input
                        type="checkbox"
                        checked={encryptBackup}
                        onChange={(e) => setEncryptBackup(e.target.checked)}
                        className="accent-orange-500"
                      />
                    </label>

                    {encryptBackup && (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <input
                          type="password"
                          value={backupPassword}
                          onChange={(e) => setBackupPassword(e.target.value)}
                          placeholder="Backup password (min 4 chars)"
                          className="rounded-lg border border-[#32323a] bg-[#121216] px-3 py-1.5 text-xs text-zinc-100 outline-none focus:border-orange-500"
                        />
                        <input
                          type="password"
                          value={backupPasswordConfirm}
                          onChange={(e) =>
                            setBackupPasswordConfirm(e.target.value)
                          }
                          placeholder="Confirm backup password"
                          className="rounded-lg border border-[#32323a] bg-[#121216] px-3 py-1.5 text-xs text-zinc-100 outline-none focus:border-orange-500"
                        />
                      </div>
                    )}

                    <label className="flex cursor-pointer items-center justify-between text-xs text-zinc-400">
                      <span>Include .git commit history in backup</span>
                      <input
                        type="checkbox"
                        checked={includeGit}
                        onChange={(e) => setIncludeGit(e.target.checked)}
                        className="accent-orange-500"
                      />
                    </label>

                    {backupError && (
                      <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-200">
                        {backupError}
                      </div>
                    )}

                    {lastBackup && (
                      <div className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <div className="min-w-0">
                          <div>
                            Backup saved ({lastBackup.fileCount} files,{" "}
                            {formatBytes(lastBackup.bytes)},{" "}
                            {lastBackup.encrypted ? "AES-256 encrypted" : "ZIP"}).
                          </div>
                          <div className="truncate font-mono text-[10px] text-emerald-300/80">
                            {lastBackup.path}
                          </div>
                        </div>
                      </div>
                    )}

                    <button
                      type="button"
                      disabled={backupBusy}
                      onClick={() => void handleExportBackup()}
                      className="flex cursor-pointer items-center gap-1.5 rounded-lg bg-orange-600 px-3.5 py-2 text-xs font-medium text-white transition hover:bg-orange-500 disabled:opacity-50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      {backupBusy
                        ? "Creating Backup..."
                        : encryptBackup
                          ? "Export Encrypted Backup (.mvbackup)"
                          : "Export ZIP Backup (.zip)"}
                    </button>
                  </>
                )}
              </div>

              {/* Restore Backup */}
              <div className="space-y-3 rounded-lg border border-[#2c2c34] bg-[#18181d] p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
                  <Upload className="h-4 w-4 text-orange-400" />
                  <span>Restore from Backup File</span>
                </div>

                <button
                  type="button"
                  onClick={() => void handlePickRestoreFile()}
                  className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#383842] bg-[#24242b] px-3 py-1.5 text-xs text-zinc-200 hover:bg-[#2e2e37]"
                >
                  <FolderOpen className="h-3.5 w-3.5 text-orange-400" />
                  Choose .mvbackup or .zip file...
                </button>

                {restoreFile && (
                  <div className="space-y-3 rounded-lg border border-[#32323a] bg-[#131317] p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-mono text-zinc-200">
                        {restoreFile.path.split(/[/\\]/).pop()}
                      </span>
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                          restoreFile.encrypted
                            ? "bg-orange-500/20 text-orange-300"
                            : "bg-zinc-700 text-zinc-300"
                        }`}
                      >
                        {restoreFile.encrypted
                          ? "AES-256 Encrypted"
                          : `ZIP (${restoreFile.fileCount ?? "?"} files)`}{" "}
                        · {formatBytes(restoreFile.sizeBytes)}
                      </span>
                    </div>

                    {restoreFile.encrypted && (
                      <input
                        type="password"
                        value={restorePassword}
                        onChange={(e) => setRestorePassword(e.target.value)}
                        placeholder="Enter backup decryption password"
                        className="w-full rounded-lg border border-[#34343d] bg-[#1a1a20] px-3 py-1.5 text-xs text-zinc-100 outline-none focus:border-orange-500"
                      />
                    )}

                    <div className="space-y-1.5">
                      <div className="text-[11px] font-medium text-zinc-400">
                        Restore destination
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setRestoreTargetMode("new")}
                          className={`cursor-pointer rounded-lg border px-3 py-1.5 text-left text-xs transition ${
                            restoreTargetMode === "new"
                              ? "border-orange-500 bg-orange-600/20 text-orange-200"
                              : "border-[#32323a] text-zinc-400 hover:text-zinc-200"
                          }`}
                        >
                          New folder (safe)
                        </button>
                        <button
                          type="button"
                          disabled={!vaultPath}
                          onClick={() => setRestoreTargetMode("current")}
                          className={`cursor-pointer rounded-lg border px-3 py-1.5 text-left text-xs transition disabled:opacity-40 ${
                            restoreTargetMode === "current"
                              ? "border-amber-500 bg-amber-500/15 text-amber-200"
                              : "border-[#32323a] text-zinc-400 hover:text-zinc-200"
                          }`}
                        >
                          Current vault (overwrite)
                        </button>
                      </div>
                      {restoreTargetMode === "current" && (
                        <div className="flex items-center gap-1.5 text-[11px] text-amber-300">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          <span>
                            Files with the same path in the current vault will be
                            overwritten.
                          </span>
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={restoreBusy}
                      onClick={() => void handleRunRestore()}
                      className="flex cursor-pointer items-center gap-1.5 rounded-lg bg-orange-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-orange-500 disabled:opacity-50"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      {restoreBusy
                        ? "Restoring..."
                        : restoreTargetMode === "new"
                          ? "Choose Destination Folder & Restore"
                          : "Restore into Current Vault"}
                    </button>
                  </div>
                )}

                {restoreError && (
                  <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-200">
                    {restoreError}
                  </div>
                )}

                {restoreSuccess && (
                  <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    <span>{restoreSuccess}</span>
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === "security" && (
            <div className="space-y-4">
              {/* Status header */}
              <div className="flex items-center justify-between rounded-lg border border-[#2c2c34] bg-[#18181d] p-4">
                <div className="flex items-center gap-3">
                  {lockStatus.enabled ? (
                    <ShieldCheck className="h-5 w-5 text-emerald-400" />
                  ) : (
                    <Shield className="h-5 w-5 text-zinc-500" />
                  )}
                  <div>
                    <div className="text-xs font-semibold text-zinc-100">
                      App Password Lock:{" "}
                      <span
                        className={
                          lockStatus.enabled
                            ? "text-emerald-400"
                            : "text-zinc-400"
                        }
                      >
                        {lockStatus.enabled ? "Enabled" : "Disabled"}
                      </span>
                    </div>
                    <div className="text-[11px] text-zinc-400">
                      Protects access to MarkVault on launch with an Argon2id
                      hashed password. Notes on disk stay plain Markdown.
                    </div>
                  </div>
                </div>

                {lockStatus.enabled && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onLockNow();
                    }}
                    className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-orange-600/20 px-3 py-1.5 text-xs font-medium text-orange-200 ring-1 ring-orange-500/30 hover:bg-orange-600/30"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    Lock Now
                  </button>
                )}
              </div>

              {secError && (
                <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-200">
                  {secError}
                </div>
              )}

              {secNotice && (
                <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>{secNotice}</span>
                </div>
              )}

              {/* Auto-lock selector (when enabled) */}
              {lockStatus.enabled && (
                <div className="space-y-2 rounded-lg border border-[#2c2c34] bg-[#18181d] p-4">
                  <div className="text-xs font-medium text-zinc-200">
                    Auto-lock after inactivity
                  </div>
                  <div className="grid grid-cols-4 gap-2">
                    {AUTO_LOCK_OPTIONS.map((opt) => {
                      const active = lockStatus.autoLockMinutes === opt.minutes;
                      return (
                        <button
                          key={opt.minutes}
                          type="button"
                          onClick={() => void handleChangeAutoLock(opt.minutes)}
                          className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                            active
                              ? "border-orange-500 bg-orange-600/25 text-orange-200"
                              : "border-[#32323a] bg-[#141418] text-zinc-400 hover:text-zinc-200"
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Enable or Change Password form */}
              <form
                onSubmit={(e) => void handleEnableOrChangePassword(e)}
                className="space-y-3 rounded-lg border border-[#2c2c34] bg-[#18181d] p-4"
              >
                <div className="text-xs font-semibold text-zinc-100">
                  {lockStatus.enabled
                    ? "Change App Password"
                    : "Enable App Password"}
                </div>

                {lockStatus.enabled && (
                  <input
                    type="password"
                    value={currentPwd}
                    onChange={(e) => setCurrentPwd(e.target.value)}
                    placeholder="Current password"
                    className="w-full rounded-lg border border-[#32323a] bg-[#121216] px-3 py-1.5 text-xs text-zinc-100 outline-none focus:border-orange-500"
                  />
                )}

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    type="password"
                    value={newPwd}
                    onChange={(e) => setNewPwd(e.target.value)}
                    placeholder="New password (min 4 chars)"
                    className="rounded-lg border border-[#32323a] bg-[#121216] px-3 py-1.5 text-xs text-zinc-100 outline-none focus:border-orange-500"
                  />
                  <input
                    type="password"
                    value={confirmPwd}
                    onChange={(e) => setConfirmPwd(e.target.value)}
                    placeholder="Confirm new password"
                    className="rounded-lg border border-[#32323a] bg-[#121216] px-3 py-1.5 text-xs text-zinc-100 outline-none focus:border-orange-500"
                  />
                </div>

                <button
                  type="submit"
                  disabled={secBusy}
                  className="cursor-pointer rounded-lg bg-orange-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-orange-500 disabled:opacity-50"
                >
                  {secBusy
                    ? "Saving..."
                    : lockStatus.enabled
                      ? "Update Password"
                      : "Enable Password Lock"}
                </button>
              </form>

              {/* Disable Password form */}
              {lockStatus.enabled && (
                <form
                  onSubmit={(e) => void handleDisablePassword(e)}
                  className="space-y-2.5 rounded-lg border border-red-500/25 bg-red-500/[0.04] p-4"
                >
                  <div className="text-xs font-semibold text-red-200">
                    Disable Password Lock
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="password"
                      value={disablePwd}
                      onChange={(e) => setDisablePwd(e.target.value)}
                      placeholder="Enter current password to confirm"
                      className="min-w-0 flex-1 rounded-lg border border-[#32323a] bg-[#121216] px-3 py-1.5 text-xs text-zinc-100 outline-none focus:border-red-500"
                    />
                    <button
                      type="submit"
                      disabled={secBusy}
                      className="shrink-0 cursor-pointer rounded-lg bg-red-600/80 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-red-600 disabled:opacity-50"
                    >
                      Disable
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
