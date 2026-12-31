import { useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Archive,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  GitBranch,
  Globe,
  KeyRound,
  Lock,
  PenLine,
  Plug,
  Plus,
  RefreshCw,
  Shield,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type {
  BackupInspection,
  BackupResult,
  GitStatus,
  LockStatus,
  McpAgentTargetStatus,
  McpStatus,
  SshKeyCandidate,
  SyncIntervalMinutes,
  TerminalCursorStyle,
  TerminalCwdMode,
  TerminalEnvironmentInfo,
  TerminalSettings,
  TerminalThemeId,
  VaultEntryInfo,
  VaultSettings,
  WorkspaceView,
} from "../types";
import {
  DEFAULT_TERMINAL_SETTINGS,
  TERMINAL_THEMES,
} from "../lib/terminalThemes";
import { TerminalFontPicker } from "./TerminalFontPicker";
import {
  backupVault,
  configureMcpAgent,
  disableAppPassword,
  downloadVaultBackup,
  getMcpStatus,
  inspectBackup,
  inspectBackupUpload,
  isWebServerRuntime,
  listMcpAgentTargets,
  listSshKeys,
  pickBackupOpenPath,
  pickBackupSavePath,
  pickBrowserBackupFile,
  pickVaultFolder,
  regenerateMcpToken,
  removeMcpAgentConfig,
  restoreVault,
  restoreVaultUpload,
  setAppPassword,
  setAutoLockMinutes,
  updateMcpConfig,
} from "../lib/api";
import {
  buildClaudeCodeCommand,
  buildHttpClientConfig,
  buildMemoryRulePrompt,
  buildStdioClientConfig,
  parseWriteFoldersInput,
} from "../lib/mcpConfig";
import { SshKeyPicker } from "./SshKeyPicker";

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

export type SettingsTab =
  | "vaults"
  | "sync"
  | "backup"
  | "security"
  | "mcp"
  | "terminal";

const MCP_TOOLS_SUMMARY: Array<{ name: string; desc: string }> = [
  { name: "list_notes", desc: "List notes filtered by folder or query" },
  { name: "read_note", desc: "Read the Markdown content of a single note" },
  { name: "read_notes", desc: "Batch-read up to 10 notes in one call" },
  { name: "search_notes", desc: "Full-text search with line numbers & excerpts" },
  { name: "list_tags", desc: "List #tags across the vault with note refs" },
  { name: "find_backlinks", desc: "Find [[wikilink]] references to a note" },
  { name: "get_vault_info", desc: "Overview of notes, folders, tags & recent edits" },
];

const MCP_WRITE_TOOLS_SUMMARY: Array<{ name: string; desc: string }> = [
  { name: "create_note", desc: "Create a new Markdown note (no overwrite by default)" },
  { name: "append_to_note", desc: "Append memory/logs to a note without overwriting" },
  { name: "update_note", desc: "Replace note content or apply targeted find/replace" },
  { name: "create_folder", desc: "Create folders to organize project memory notes" },
];

interface SettingsModalProps {
  open: boolean;
  initialTab?: SettingsTab;
  vaultPath: string | null;
  vaults: VaultEntryInfo[];
  activeVault: VaultEntryInfo | null;
  git: GitStatus | null;
  settings: VaultSettings;
  lockStatus: LockStatus;
  mcpStatus: McpStatus | null;
  terminalAvailable?: boolean;
  terminalSettings?: TerminalSettings;
  terminalEnvInfo?: TerminalEnvironmentInfo | null;
  systemFonts?: string[];
  onUpdateTerminalSettings?: (patch: Partial<TerminalSettings>) => void;
  onClose: () => void;
  onSelectVault: (vaultId: string) => void;
  onAddVault: () => Promise<void>;
  onCloneVault: () => void;
  onRenameVault: (vaultId: string, name: string) => Promise<void>;
  onSetVaultSshKey: (vaultId: string, sshKeyPath: string | null) => Promise<void>;
  onRemoveVault: (vaultId: string) => Promise<void>;
  onUpdateSettings: (next: VaultSettings) => void;
  onUpdateLockStatus: (next: LockStatus) => void;
  onUpdateMcpStatus: (next: McpStatus) => void;
  onLockNow: () => void;
  onBeforeBackup: () => Promise<void>;
  onRestoredVault: (destVaultPath: string, switchToVault: boolean) => Promise<void>;
  onOpenGitModal: () => void;
}

export function SettingsModal({
  open,
  initialTab = "vaults",
  vaultPath,
  vaults,
  activeVault,
  git,
  settings,
  lockStatus,
  mcpStatus,
  terminalAvailable = false,
  terminalSettings,
  terminalEnvInfo,
  systemFonts = [],
  onUpdateTerminalSettings,
  onClose,
  onSelectVault,
  onAddVault,
  onCloneVault,
  onRenameVault,
  onSetVaultSshKey,
  onRemoveVault,
  onUpdateSettings,
  onUpdateLockStatus,
  onUpdateMcpStatus,
  onLockNow,
  onBeforeBackup,
  onRestoredVault,
  onOpenGitModal,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>(initialTab);

  // Vaults & SSH keys state
  const [sshKeys, setSshKeys] = useState<SshKeyCandidate[]>([]);
  const [editingVaultId, setEditingVaultId] = useState<string | null>(null);
  const [editingVaultName, setEditingVaultName] = useState("");
  const [vaultActionError, setVaultActionError] = useState<string | null>(null);
  const [vaultActionNotice, setVaultActionNotice] = useState<string | null>(null);
  const [vaultBusyId, setVaultBusyId] = useState<string | null>(null);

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
  const [restoreUploadBase64, setRestoreUploadBase64] = useState<string | null>(null);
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

  // MCP state
  const [mcpPortInput, setMcpPortInput] = useState("27124");
  const [mcpFoldersInput, setMcpFoldersInput] = useState("");
  const [mcpBusy, setMcpBusy] = useState(false);
  const [mcpError, setMcpError] = useState<string | null>(null);
  const [mcpNotice, setMcpNotice] = useState<string | null>(null);
  const [showMcpToken, setShowMcpToken] = useState(false);
  const [mcpClientTab, setMcpClientTab] = useState<
    "http" | "claude-code" | "stdio" | "memory-rule"
  >("http");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [agentTargets, setAgentTargets] = useState<McpAgentTargetStatus[]>([]);
  const [agentBusyId, setAgentBusyId] = useState<string | null>(null);
  const [agentIncludeRule, setAgentIncludeRule] = useState(true);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setBackupError(null);
      setRestoreError(null);
      setRestoreSuccess(null);
      setSecError(null);
      setSecNotice(null);
      setMcpError(null);
      setMcpNotice(null);
      setVaultActionError(null);
      setVaultActionNotice(null);
      setEditingVaultId(null);
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (!open || tab !== "vaults") return;
    let cancelled = false;
    listSshKeys()
      .then((keys) => {
        if (!cancelled) setSshKeys(keys);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, tab]);

  useEffect(() => {
    if (mcpStatus) {
      setMcpPortInput(String(mcpStatus.port));
    }
  }, [mcpStatus?.port]);

  useEffect(() => {
    if (mcpStatus) {
      setMcpFoldersInput(mcpStatus.allowedWriteFolders.join(", "));
    }
  }, [mcpStatus?.allowedWriteFolders.join(",")]);

  useEffect(() => {
    if (!open || tab !== "mcp") return;
    let cancelled = false;
    const refresh = () => {
      getMcpStatus()
        .then((next) => {
          if (!cancelled) onUpdateMcpStatus(next);
        })
        .catch(() => {});
    };
    refresh();
    listMcpAgentTargets()
      .then((targets) => {
        if (!cancelled) setAgentTargets(targets);
      })
      .catch(() => {});
    const id = window.setInterval(refresh, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [open, tab, onUpdateMcpStatus]);

  if (!open) return null;

  const copyToClipboard = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((curr) => (curr === key ? null : curr));
      }, 1800);
    } catch {
      setMcpError("Failed to copy to clipboard.");
    }
  };

  const applyMcpSettings = async (
    enabled: boolean,
    port: number,
    requireAuth: boolean,
    noticeText?: string,
    allowWrite?: boolean,
    allowedWriteFolders?: string[],
  ) => {
    setMcpError(null);
    setMcpNotice(null);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      setMcpError("Port must be a whole number between 1024 and 65535.");
      return;
    }
    setMcpBusy(true);
    try {
      const next = await updateMcpConfig(
        enabled,
        port,
        requireAuth,
        allowWrite ?? mcpStatus?.allowWrite,
        allowedWriteFolders ?? mcpStatus?.allowedWriteFolders,
      );
      onUpdateMcpStatus(next);
      if (noticeText) setMcpNotice(noticeText);
    } catch (err) {
      setMcpError(String(err));
    } finally {
      setMcpBusy(false);
    }
  };

  const handleRegenerateMcpToken = async () => {
    setMcpError(null);
    setMcpNotice(null);
    setMcpBusy(true);
    try {
      const next = await regenerateMcpToken();
      onUpdateMcpStatus(next);
      setMcpNotice("Bearer token regenerated. Update your AI client configuration.");
    } catch (err) {
      setMcpError(String(err));
    } finally {
      setMcpBusy(false);
    }
  };

  const handleRefreshMcpStatus = async () => {
    try {
      const [next, targets] = await Promise.all([
        getMcpStatus(),
        listMcpAgentTargets(),
      ]);
      onUpdateMcpStatus(next);
      setAgentTargets(targets);
    } catch (err) {
      setMcpError(String(err));
    }
  };

  const handleConfigureAgent = async (targetId: string) => {
    setMcpError(null);
    setMcpNotice(null);
    setAgentBusyId(targetId);
    try {
      const res = await configureMcpAgent(targetId, agentIncludeRule);
      setAgentTargets(res.targets);
      setMcpNotice(res.message);
    } catch (err) {
      setMcpError(String(err));
    } finally {
      setAgentBusyId(null);
    }
  };

  const handleRemoveAgent = async (targetId: string) => {
    setMcpError(null);
    setMcpNotice(null);
    setAgentBusyId(targetId);
    try {
      const res = await removeMcpAgentConfig(targetId);
      setAgentTargets(res.targets);
      setMcpNotice(res.message);
    } catch (err) {
      setMcpError(String(err));
    } finally {
      setAgentBusyId(null);
    }
  };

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
      if (isWebServerRuntime()) {
        const res = await downloadVaultBackup(
          vaultPath,
          defaultName,
          encryptBackup ? backupPassword.trim() : undefined,
          includeGit,
        );
        setLastBackup(res);
      } else {
        const destPath = await pickBackupSavePath(defaultName, encryptBackup);
        if (!destPath) return;

        const res = await backupVault(
          vaultPath,
          destPath,
          encryptBackup ? backupPassword.trim() : undefined,
          includeGit,
        );
        setLastBackup(res);
      }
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
    setRestoreUploadBase64(null);
    try {
      if (isWebServerRuntime()) {
        const uploaded = await pickBrowserBackupFile();
        if (!uploaded) return;
        const inspection = await inspectBackupUpload(
          uploaded.fileName,
          uploaded.dataBase64,
        );
        setRestoreUploadBase64(uploaded.dataBase64);
        setRestoreFile(inspection);
      } else {
        const selected = await pickBackupOpenPath();
        if (!selected) return;
        const inspection = await inspectBackup(selected);
        setRestoreFile(inspection);
      }
    } catch (e) {
      setRestoreFile(null);
      setRestoreUploadBase64(null);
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
      const res =
        isWebServerRuntime() && restoreUploadBase64
          ? await restoreVaultUpload(
              restoreUploadBase64,
              destination,
              restoreFile.encrypted ? restorePassword.trim() : undefined,
            )
          : await restoreVault(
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
      setRestoreUploadBase64(null);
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
        className="flex max-h-[86vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-[#34343d] bg-[#1e1e24] shadow-2xl"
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
        <div className="flex flex-wrap gap-1 border-b border-[#2c2c34] bg-[#18181d] px-4 py-2 text-xs">
          <button
            type="button"
            onClick={() => setTab("vaults")}
            className={`flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition ${
              tab === "vaults"
                ? "bg-orange-600/20 text-orange-200 ring-1 ring-orange-500/30"
                : "text-zinc-400 hover:bg-white/5 hover:text-zinc-200"
            }`}
          >
            <FolderOpen className="h-3.5 w-3.5" />
            Vaults
            {vaults.length > 0 && (
              <span className="rounded bg-white/10 px-1.5 py-0.2 font-mono text-[10px] text-zinc-300">
                {vaults.length}
              </span>
            )}
          </button>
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
          <button
            type="button"
            onClick={() => setTab("mcp")}
            className={`flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition ${
              tab === "mcp"
                ? "bg-orange-600/20 text-orange-200 ring-1 ring-orange-500/30"
                : "text-zinc-400 hover:bg-white/5 hover:text-zinc-200"
            }`}
          >
            <Plug className="h-3.5 w-3.5" />
            MCP (AI)
            {mcpStatus?.running && (
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            )}
          </button>
          {terminalAvailable && terminalSettings && onUpdateTerminalSettings && (
            <button
              type="button"
              onClick={() => setTab("terminal")}
              className={`flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition ${
                tab === "terminal"
                  ? "bg-orange-600/20 text-orange-200 ring-1 ring-orange-500/30"
                  : "text-zinc-400 hover:bg-white/5 hover:text-zinc-200"
              }`}
            >
              <Terminal className="h-3.5 w-3.5" />
              Terminal
            </button>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-5 text-sm">
          {tab === "vaults" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#2c2c34] bg-[#18181d] p-3.5">
                <div className="space-y-0.5">
                  <div className="text-xs font-semibold text-zinc-100">
                    Multiple Vaults &amp; Dedicated SSH Keys
                  </div>
                  <div className="text-[11px] text-zinc-400">
                    Register as many local or cloned vaults as you need, each
                    with its own SSH private key (<code className="text-zinc-300">IdentitiesOnly=yes</code>).
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void onAddVault()}
                    className="flex cursor-pointer items-center gap-1.5 rounded-lg bg-orange-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-orange-500"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Folder
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onCloneVault();
                    }}
                    className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#383842] bg-[#24242b] px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-[#2e2e37]"
                  >
                    <GitBranch className="h-3.5 w-3.5 text-orange-400" />
                    Clone Git
                  </button>
                  <button
                    type="button"
                    title="Rescan ~/.ssh for private keys"
                    onClick={() => {
                      listSshKeys()
                        .then((keys) => {
                          setSshKeys(keys);
                          setVaultActionNotice(
                            `Found ${keys.length} SSH private key${keys.length === 1 ? "" : "s"} in ~/.ssh.`,
                          );
                        })
                        .catch((e) => setVaultActionError(String(e)));
                    }}
                    className="cursor-pointer rounded-lg border border-[#32323a] bg-[#141418] p-1.5 text-zinc-400 transition hover:bg-white/10 hover:text-zinc-100"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {vaultActionError && (
                <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-200">
                  {vaultActionError}
                </div>
              )}

              {vaultActionNotice && (
                <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>{vaultActionNotice}</span>
                </div>
              )}

              {vaults.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[#34343d] bg-[#16161b] p-6 text-center text-xs text-zinc-400">
                  No vaults registered yet. Click <strong>Add Folder</strong> or{" "}
                  <strong>Clone Git</strong> above to add your first vault.
                </div>
              ) : (
                <div className="space-y-3">
                  {vaults.map((v) => {
                    const isActive = activeVault?.id === v.id;
                    const isEditing = editingVaultId === v.id;
                    const isBusy = vaultBusyId === v.id;

                    const commitRename = async () => {
                      const trimmed = editingVaultName.trim();
                      setEditingVaultId(null);
                      if (!trimmed || trimmed === v.name) return;
                      setVaultActionError(null);
                      setVaultActionNotice(null);
                      setVaultBusyId(v.id);
                      try {
                        await onRenameVault(v.id, trimmed);
                        setVaultActionNotice(`Renamed vault to "${trimmed}".`);
                      } catch (err) {
                        setVaultActionError(String(err));
                      } finally {
                        setVaultBusyId(null);
                      }
                    };

                    return (
                      <div
                        key={v.id}
                        className={`space-y-3 rounded-lg border p-4 transition ${
                          isActive
                            ? "border-orange-500/45 bg-[#1b1a1f]"
                            : "border-[#2c2c34] bg-[#18181d]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              {isEditing ? (
                                <form
                                  className="flex items-center gap-1.5"
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    void commitRename();
                                  }}
                                >
                                  <input
                                    autoFocus
                                    value={editingVaultName}
                                    onChange={(e) =>
                                      setEditingVaultName(e.target.value)
                                    }
                                    onKeyDown={(e) => {
                                      if (e.key === "Escape")
                                        setEditingVaultId(null);
                                    }}
                                    className="rounded border border-orange-500 bg-[#121216] px-2 py-0.5 text-xs text-zinc-100 outline-none"
                                  />
                                  <button
                                    type="submit"
                                    className="cursor-pointer rounded bg-orange-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-orange-500"
                                  >
                                    Save
                                  </button>
                                </form>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingVaultId(v.id);
                                    setEditingVaultName(v.name);
                                  }}
                                  title="Click to rename vault"
                                  className="group/name flex cursor-pointer items-center gap-1.5 text-left text-xs font-semibold text-zinc-100 hover:text-orange-200"
                                >
                                  <span>{v.name}</span>
                                  <PenLine className="h-3 w-3 text-zinc-500 opacity-0 transition group-hover/name:opacity-100" />
                                </button>
                              )}

                              {isActive && (
                                <span className="rounded bg-orange-500/20 px-1.5 py-0.5 text-[10px] font-medium text-orange-300 ring-1 ring-orange-500/30">
                                  Active
                                </span>
                              )}
                              {v.isGitRepo && (
                                <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-zinc-300">
                                  Git
                                </span>
                              )}
                              {!v.exists && (
                                <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
                                  <AlertTriangle className="h-3 w-3" />
                                  Folder missing
                                </span>
                              )}
                            </div>

                            <div
                              className="truncate font-mono text-[11px] text-zinc-400"
                              title={v.path}
                            >
                              {v.path}
                            </div>

                            {v.remoteUrl && (
                              <div
                                className="truncate font-mono text-[10.5px] text-zinc-500"
                                title={v.remoteUrl}
                              >
                                origin: {v.remoteUrl}
                              </div>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {!isActive && (
                              <button
                                type="button"
                                disabled={!v.exists || isBusy}
                                onClick={() => {
                                  onSelectVault(v.id);
                                  onClose();
                                }}
                                className="cursor-pointer rounded-md bg-orange-600/90 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-orange-500 disabled:opacity-40"
                              >
                                Switch
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={async () => {
                                setVaultActionError(null);
                                setVaultActionNotice(null);
                                setVaultBusyId(v.id);
                                try {
                                  await onRemoveVault(v.id);
                                  setVaultActionNotice(
                                    `Removed "${v.name}" from MarkVault (files on disk were not deleted).`,
                                  );
                                } catch (err) {
                                  setVaultActionError(String(err));
                                } finally {
                                  setVaultBusyId(null);
                                }
                              }}
                              title="Remove from list (files on disk are untouched)"
                              className="cursor-pointer rounded-md border border-[#34343d] bg-[#1e1e24] p-1 text-zinc-400 transition hover:border-red-500/40 hover:text-red-300 disabled:opacity-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* Per-Vault SSH Key */}
                        <div className="space-y-1.5 border-t border-[#2a2a32] pt-3">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="flex items-center gap-1.5 font-medium text-zinc-300">
                              <KeyRound className="h-3 w-3 text-orange-400" />
                              SSH Key
                            </span>
                            {v.sshKeyPath && !v.sshKeyExists && (
                              <span className="text-amber-300">
                                Key file not found on disk
                              </span>
                            )}
                          </div>
                          <SshKeyPicker
                            compact
                            value={v.sshKeyPath}
                            knownKeys={sshKeys}
                            vaultPath={v.exists ? v.path : null}
                            remoteUrl={v.remoteUrl}
                            disabled={isBusy}
                            onChange={async (nextKey) => {
                              setVaultActionError(null);
                              setVaultActionNotice(null);
                              setVaultBusyId(v.id);
                              try {
                                await onSetVaultSshKey(v.id, nextKey);
                                setVaultActionNotice(
                                  nextKey
                                    ? `Updated SSH key for "${v.name}".`
                                    : `Reset "${v.name}" to system default SSH.`,
                                );
                              } catch (err) {
                                setVaultActionError(String(err));
                                throw err;
                              } finally {
                                setVaultBusyId(null);
                              }
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {tab === "sync" && (
            <div className="space-y-4">
              {activeVault && (
                <div className="flex items-center justify-between rounded-lg border border-[#2c2c34] bg-[#151519] px-3.5 py-2 text-xs text-zinc-400">
                  <span>
                    Configuring sync schedule for{" "}
                    <strong className="text-zinc-200">{activeVault.name}</strong>
                  </span>
                  <span className="text-[11px] text-zinc-500">
                    Saved per vault
                  </span>
                </div>
              )}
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
                      Sync automatically on startup
                    </div>
                    <div className="text-[11px] text-zinc-500">
                      Off by default so MarkVault opens instantly. When disabled, a reminder prompts you to sync with Git as soon as possible.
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

          {tab === "mcp" && (
            <div className="space-y-4">
              {/* Status & Enable Toggle */}
              <div className="space-y-3 rounded-lg border border-[#2c2c34] bg-[#18181d] p-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
                      <Plug className="h-4 w-4 text-orange-400" />
                      <span>
                        Local MCP Server (
                        {mcpStatus?.allowWrite ? "Read & Write · No Delete" : "Read-Only"})
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                          mcpStatus?.running
                            ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30"
                            : "bg-zinc-800 text-zinc-400"
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            mcpStatus?.running ? "bg-emerald-400" : "bg-zinc-500"
                          }`}
                        />
                        {mcpStatus?.running ? "Running" : "Stopped"}
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-400">
                      Lets AI assistants (Claude, Cursor, Windsurf, VS Code, Antigravity)
                      list, search, read{mcpStatus?.allowWrite ? ", and write" : ""} your Markdown notes over localhost{" "}
                      <code className="text-zinc-300">127.0.0.1</code> or stdio{" "}
                      <code className="text-zinc-300">--mcp</code>.
                    </p>
                  </div>

                  <label className="flex shrink-0 cursor-pointer items-center gap-2 pt-0.5 text-xs text-zinc-200">
                    <input
                      type="checkbox"
                      disabled={mcpBusy || !mcpStatus}
                      checked={Boolean(mcpStatus?.enabled)}
                      onChange={(e) => {
                        if (!mcpStatus) return;
                        const port = Number(mcpPortInput) || mcpStatus.port;
                        void applyMcpSettings(
                          e.target.checked,
                          port,
                          mcpStatus.requireAuth,
                          e.target.checked
                            ? `MCP server started at http://127.0.0.1:${port}/mcp`
                            : "MCP server stopped.",
                        );
                      }}
                      className="h-4 w-4 accent-orange-500"
                    />
                    <span className="font-medium">Enable</span>
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-[#2a2a32] pt-2.5 text-[11px] text-zinc-400">
                  <span
                    className={`rounded px-2 py-0.5 ${
                      mcpStatus?.allowWrite
                        ? "bg-orange-500/15 text-orange-200 ring-1 ring-orange-500/30"
                        : "bg-white/[0.04] text-zinc-300"
                    }`}
                  >
                    {mcpStatus?.allowWrite
                      ? "Read & Write enabled (no delete)"
                      : "Read-only access"}
                  </span>
                  <span className="rounded bg-white/[0.04] px-2 py-0.5 text-zinc-300">
                    Hidden encrypted notes excluded
                  </span>
                  {lockStatus.enabled && (
                    <span className="rounded bg-amber-500/10 px-2 py-0.5 text-amber-300">
                      Pauses while App Lock is active
                    </span>
                  )}
                </div>

                {!vaultPath && (
                  <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      Open a vault so AI clients have notes to read.
                    </span>
                  </div>
                )}

                {mcpStatus?.running && (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-[#2a2a32] bg-[#131317] px-3 py-2 text-xs">
                    <div className="flex min-w-0 items-center gap-2">
                      <Globe className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      <code className="truncate font-mono text-[11px] text-zinc-200">
                        {mcpStatus.endpoint}
                      </code>
                    </div>
                    <button
                      type="button"
                      onClick={() => void copyToClipboard("endpoint", mcpStatus.endpoint)}
                      className="flex shrink-0 cursor-pointer items-center gap-1 rounded bg-white/5 px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/10"
                    >
                      {copiedKey === "endpoint" ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-400" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          Copy URL
                        </>
                      )}
                    </button>
                  </div>
                )}

                {mcpStatus && (
                  <div className="flex items-center justify-between text-[11px] text-zinc-500">
                    <div className="flex items-center gap-1.5">
                      <Activity className="h-3 w-3 text-zinc-400" />
                      <span>
                        {mcpStatus.requestCount} request
                        {mcpStatus.requestCount === 1 ? "" : "s"} served
                        {mcpStatus.lastMethod ? ` · last: ${mcpStatus.lastMethod}` : ""}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleRefreshMcpStatus()}
                      className="flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-zinc-400 hover:bg-white/5 hover:text-zinc-200"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Refresh
                    </button>
                  </div>
                )}
              </div>

              {(mcpError || mcpStatus?.lastError) && (
                <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-200">
                  {mcpError ?? mcpStatus?.lastError}
                </div>
              )}

              {mcpNotice && (
                <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>{mcpNotice}</span>
                </div>
              )}

              {/* Server & Auth Configuration */}
              {mcpStatus && (
                <div className="space-y-3 rounded-lg border border-[#2c2c34] bg-[#18181d] p-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
                    <KeyRound className="h-3.5 w-3.5 text-orange-400" />
                    <span>Connection &amp; Authentication</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <label className="text-xs text-zinc-400" htmlFor="mcp-port-input">
                      Localhost Port
                    </label>
                    <input
                      id="mcp-port-input"
                      type="number"
                      min={1024}
                      max={65535}
                      value={mcpPortInput}
                      onChange={(e) => setMcpPortInput(e.target.value)}
                      className="w-28 rounded-lg border border-[#32323a] bg-[#121216] px-2.5 py-1 font-mono text-xs text-zinc-100 outline-none focus:border-orange-500"
                    />
                    <button
                      type="button"
                      disabled={mcpBusy || Number(mcpPortInput) === mcpStatus.port}
                      onClick={() =>
                        void applyMcpSettings(
                          mcpStatus.enabled,
                          Number(mcpPortInput),
                          mcpStatus.requireAuth,
                          `MCP port updated to ${mcpPortInput}.`,
                        )
                      }
                      className="cursor-pointer rounded-lg bg-white/10 px-3 py-1 text-xs font-medium text-zinc-200 hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Apply Port
                    </button>
                  </div>

                  <label className="flex cursor-pointer items-center justify-between gap-4 border-t border-[#2a2a32] pt-3">
                    <div>
                      <div className="text-xs font-medium text-zinc-200">
                        Require Bearer token authentication
                      </div>
                      <div className="text-[11px] text-zinc-500">
                        Recommended. Protects your local HTTP endpoint with an Authorization header.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      disabled={mcpBusy}
                      checked={mcpStatus.requireAuth}
                      onChange={(e) =>
                        void applyMcpSettings(
                          mcpStatus.enabled,
                          mcpStatus.port,
                          e.target.checked,
                          e.target.checked
                            ? "Bearer token authentication enabled."
                            : "Bearer token authentication disabled.",
                        )
                      }
                      className="h-4 w-4 accent-orange-500"
                    />
                  </label>

                  {mcpStatus.requireAuth && (
                    <div className="flex items-center gap-2">
                      <div className="flex min-w-0 flex-1 items-center rounded-lg border border-[#32323a] bg-[#121216] px-2.5 py-1.5">
                        <code className="truncate font-mono text-[11px] text-zinc-200">
                          {showMcpToken
                            ? mcpStatus.authToken
                            : `${mcpStatus.authToken.slice(0, 8)}••••••••••••••••••••`}
                        </code>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowMcpToken((v) => !v)}
                        title={showMcpToken ? "Hide token" : "Reveal token"}
                        className="cursor-pointer rounded-lg border border-[#32323a] bg-[#222229] p-1.5 text-zinc-300 hover:bg-[#2c2c35]"
                      >
                        {showMcpToken ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => void copyToClipboard("token", mcpStatus.authToken)}
                        title="Copy Bearer token"
                        className="flex cursor-pointer items-center gap-1 rounded-lg border border-[#32323a] bg-[#222229] px-2.5 py-1.5 text-xs text-zinc-200 hover:bg-[#2c2c35]"
                      >
                        {copiedKey === "token" ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        <span>{copiedKey === "token" ? "Copied" : "Copy"}</span>
                      </button>
                      <button
                        type="button"
                        disabled={mcpBusy}
                        onClick={() => void handleRegenerateMcpToken()}
                        title="Regenerate Bearer token"
                        className="flex cursor-pointer items-center gap-1 rounded-lg border border-[#32323a] bg-[#222229] px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-[#2c2c35] disabled:opacity-50"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        <span>Rotate</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Write Access (AI Memory) */}
              {mcpStatus && (
                <div className="space-y-3 rounded-lg border border-[#2c2c34] bg-[#18181d] p-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
                    <PenLine className="h-3.5 w-3.5 text-orange-400" />
                    <span>Write Access (AI Project Memory)</span>
                  </div>

                  <label className="flex cursor-pointer items-center justify-between gap-4">
                    <div>
                      <div className="text-xs font-medium text-zinc-200">
                        Allow AI agents to create &amp; edit notes (no delete)
                      </div>
                      <div className="text-[11px] text-zinc-500">
                        Enables <code className="text-zinc-300">create_note</code>,{" "}
                        <code className="text-zinc-300">append_to_note</code>,{" "}
                        <code className="text-zinc-300">update_note</code>, and{" "}
                        <code className="text-zinc-300">create_folder</code>. Deletion is never permitted.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      disabled={mcpBusy}
                      checked={mcpStatus.allowWrite}
                      onChange={(e) =>
                        void applyMcpSettings(
                          mcpStatus.enabled,
                          mcpStatus.port,
                          mcpStatus.requireAuth,
                          e.target.checked
                            ? "MCP write access enabled (no delete)."
                            : "MCP switched back to read-only mode.",
                          e.target.checked,
                          parseWriteFoldersInput(mcpFoldersInput),
                        )
                      }
                      className="h-4 w-4 accent-orange-500"
                    />
                  </label>

                  {mcpStatus.allowWrite && (
                    <div className="space-y-2 border-t border-[#2a2a32] pt-3">
                      <label
                        className="block text-xs font-medium text-zinc-300"
                        htmlFor="mcp-write-folders"
                      >
                        Allowed write folders (optional, comma-separated)
                      </label>
                      <div className="flex gap-2">
                        <input
                          id="mcp-write-folders"
                          type="text"
                          value={mcpFoldersInput}
                          onChange={(e) => setMcpFoldersInput(e.target.value)}
                          placeholder="e.g. AI-Memory, Projects (leave empty for entire vault)"
                          className="min-w-0 flex-1 rounded-lg border border-[#32323a] bg-[#121216] px-2.5 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-orange-500"
                        />
                        <button
                          type="button"
                          disabled={
                            mcpBusy ||
                            parseWriteFoldersInput(mcpFoldersInput).join(",") ===
                              mcpStatus.allowedWriteFolders.join(",")
                          }
                          onClick={() => {
                            const parsed = parseWriteFoldersInput(mcpFoldersInput);
                            void applyMcpSettings(
                              mcpStatus.enabled,
                              mcpStatus.port,
                              mcpStatus.requireAuth,
                              parsed.length > 0
                                ? `Write access restricted to: ${parsed.join(", ")}`
                                : "Write access allowed across all non-hidden vault folders.",
                              true,
                              parsed,
                            );
                          }}
                          className="shrink-0 cursor-pointer rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          Apply
                        </button>
                      </div>
                      <p className="text-[11px] text-zinc-500">
                        Restrict writes to dedicated folders (like{" "}
                        <code className="text-zinc-300">AI-Memory</code>) so agents cannot
                        modify personal notes outside them. Hidden notes and dotfiles are
                        always blocked.
                      </p>

                      {!mcpStatus.requireAuth && (
                        <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          <span>
                            Bearer token authentication is disabled. Enabling it is strongly
                            recommended when write access is active.
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* 1-Click AI Agent Auto-Configure */}
              {mcpStatus && agentTargets.length > 0 && (
                <div className="space-y-3 rounded-lg border border-orange-500/25 bg-[#18181d] p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
                        <Sparkles className="h-3.5 w-3.5 text-orange-400" />
                        <span>1-Click Agent Setup (Automatic Memory)</span>
                      </div>
                      <p className="text-[11px] text-zinc-400">
                        Safely merges <code className="text-zinc-300">markvault</code> into your
                        agent&apos;s MCP config and optionally installs the global memory rule so
                        every new chat remembers automatically. Existing configs are backed up first.
                      </p>
                    </div>
                  </div>

                  <label className="flex cursor-pointer items-center justify-between gap-3 rounded-md border border-[#2a2a32] bg-[#131317] px-3 py-2 text-[11.5px] text-zinc-300">
                    <span>
                      Also install global memory rule (
                      <code className="text-zinc-400">GEMINI.md</code> /{" "}
                      <code className="text-zinc-400">CLAUDE.md</code> /{" "}
                      <code className="text-zinc-400">markvault-memory.mdc</code>)
                    </span>
                    <input
                      type="checkbox"
                      checked={agentIncludeRule}
                      onChange={(e) => setAgentIncludeRule(e.target.checked)}
                      className="h-3.5 w-3.5 accent-orange-500"
                    />
                  </label>

                  <div className="space-y-2">
                    {agentTargets.map((agent) => {
                      const busy = agentBusyId === agent.id;
                      return (
                        <div
                          key={agent.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#2a2a32] bg-[#141419] px-3 py-2.5"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-zinc-100">
                              <span>{agent.name}</span>
                              {agent.configured && (
                                <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300 ring-1 ring-emerald-500/30">
                                  MCP Configured
                                </span>
                              )}
                              {agent.ruleConfigured && (
                                <span className="rounded bg-orange-500/15 px-1.5 py-0.5 text-[10px] font-medium text-orange-200 ring-1 ring-orange-500/30">
                                  Memory Rule
                                </span>
                              )}
                              {!agent.configured && agent.detected && (
                                <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-zinc-400">
                                  Detected
                                </span>
                              )}
                            </div>
                            <div
                              className="truncate font-mono text-[10px] text-zinc-500"
                              title={agent.mcpConfigPath}
                            >
                              {agent.mcpConfigPath}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busy || mcpBusy}
                              onClick={() => void handleConfigureAgent(agent.id)}
                              className="cursor-pointer rounded-md bg-orange-600/90 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-orange-500 disabled:opacity-50"
                            >
                              {busy
                                ? "Saving..."
                                : agent.configured
                                  ? "Update"
                                  : "Configure"}
                            </button>
                            {(agent.configured || agent.ruleConfigured) && (
                              <button
                                type="button"
                                disabled={busy || mcpBusy}
                                onClick={() => void handleRemoveAgent(agent.id)}
                                title={`Remove MarkVault config from ${agent.name}`}
                                className="cursor-pointer rounded-md border border-[#34343d] bg-[#1e1e24] p-1 text-zinc-400 transition hover:border-red-500/40 hover:text-red-300 disabled:opacity-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* AI Client Setup Snippets */}
              {mcpStatus && (
                <div className="space-y-3 rounded-lg border border-[#2c2c34] bg-[#18181d] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
                      <Terminal className="h-3.5 w-3.5 text-orange-400" />
                      <span>Connect Your AI Client</span>
                    </div>
                    <div className="flex flex-wrap gap-1 rounded-lg border border-[#2c2c34] bg-[#121216] p-0.5 text-[11px]">
                      {(
                        [
                          { id: "http", label: "HTTP JSON" },
                          { id: "claude-code", label: "Claude Code" },
                          { id: "stdio", label: "Stdio" },
                          { id: "memory-rule", label: "Memory Rule" },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setMcpClientTab(opt.id)}
                          className={`cursor-pointer rounded-md px-2 py-1 font-medium transition ${
                            mcpClientTab === opt.id
                              ? "bg-orange-600/25 text-orange-200"
                              : "text-zinc-400 hover:text-zinc-200"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {(() => {
                    const snippet =
                      mcpClientTab === "http"
                        ? buildHttpClientConfig(mcpStatus)
                        : mcpClientTab === "claude-code"
                          ? buildClaudeCodeCommand(mcpStatus)
                          : mcpClientTab === "stdio"
                            ? buildStdioClientConfig(mcpStatus, vaultPath)
                            : buildMemoryRulePrompt(mcpStatus);
                    const helperText =
                      mcpClientTab === "http"
                        ? "Paste into Cursor, VS Code, Windsurf, or Antigravity MCP config (requires MarkVault running with MCP enabled)."
                        : mcpClientTab === "claude-code"
                          ? "Run in your terminal to register MarkVault with Claude Code."
                          : mcpClientTab === "stdio"
                            ? "Paste into Antigravity (~/.gemini/config/mcp_config.json) or Claude Desktop. Works even when MarkVault's window is closed."
                            : "Paste once into ~/.gemini/config/GEMINI.md (Antigravity), ~/.claude/CLAUDE.md (Claude Code), or AGENTS.md so agents automatically use MarkVault as memory in every chat.";

                    return (
                      <>
                        <p className="text-[11px] text-zinc-400">{helperText}</p>
                        <div className="relative">
                          <pre className="max-h-48 overflow-auto rounded-lg border border-[#2c2c34] bg-[#111115] p-3 font-mono text-[11px] leading-relaxed text-zinc-200">
                            {snippet}
                          </pre>
                          <button
                            type="button"
                            onClick={() =>
                              void copyToClipboard(`snippet-${mcpClientTab}`, snippet)
                            }
                            className="absolute top-2 right-2 flex cursor-pointer items-center gap-1 rounded-md border border-[#34343d] bg-[#1e1e24]/95 px-2 py-1 text-[11px] text-zinc-200 hover:bg-[#2a2a33]"
                          >
                            {copiedKey === `snippet-${mcpClientTab}` ? (
                              <>
                                <Check className="h-3 w-3 text-emerald-400" />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" />
                                Copy
                              </>
                            )}
                          </button>
                        </div>
                      </>
                    );
                  })()}
                </div>
              )}

              {/* Exposed Tools & Resources Reference */}
              <div className="space-y-3 rounded-lg border border-[#2c2c34] bg-[#151519] p-4">
                <div className="text-xs font-semibold text-zinc-200">
                  Available Read Tools &amp; Resources
                </div>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {MCP_TOOLS_SUMMARY.map((t) => (
                    <div
                      key={t.name}
                      className="rounded-md border border-[#26262e] bg-[#1a1a20] px-2.5 py-1.5"
                    >
                      <div className="font-mono text-[11px] text-orange-300">
                        {t.name}
                      </div>
                      <div className="text-[10.5px] text-zinc-400">{t.desc}</div>
                    </div>
                  ))}
                  <div className="rounded-md border border-[#26262e] bg-[#1a1a20] px-2.5 py-1.5">
                    <div className="font-mono text-[11px] text-emerald-300">
                      markvault://note/&#123;path&#125;
                    </div>
                    <div className="text-[10.5px] text-zinc-400">
                      Direct MCP resource URI for any vault note
                    </div>
                  </div>
                </div>

                <div className="border-t border-[#26262e] pt-3">
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="text-xs font-semibold text-zinc-200">
                      Optional Write Tools (No Delete)
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                        mcpStatus?.allowWrite
                          ? "bg-emerald-500/15 text-emerald-300"
                          : "bg-zinc-800 text-zinc-500"
                      }`}
                    >
                      {mcpStatus?.allowWrite ? "Active" : "Disabled (Read-Only)"}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {MCP_WRITE_TOOLS_SUMMARY.map((t) => (
                      <div
                        key={t.name}
                        className={`rounded-md border px-2.5 py-1.5 ${
                          mcpStatus?.allowWrite
                            ? "border-orange-500/25 bg-[#1a1a20]"
                            : "border-[#23232b] bg-[#16161b] opacity-60"
                        }`}
                      >
                        <div className="font-mono text-[11px] text-orange-300">
                          {t.name}
                        </div>
                        <div className="text-[10.5px] text-zinc-400">{t.desc}</div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === "terminal" &&
            terminalAvailable &&
            terminalSettings &&
            onUpdateTerminalSettings && (
              <div className="space-y-4">
                <div className="flex items-center justify-between rounded-lg border border-[#2c2c34] bg-[#18181d] p-3.5">
                  <div className="space-y-0.5">
                    <div className="text-xs font-semibold text-zinc-100">
                      Integrated Terminal (Desktop)
                    </div>
                    <div className="text-[11px] text-zinc-400">
                      Multi-tab terminal with vertical/horizontal split panes, real window transparency, and system font selection. Toggle anytime with{" "}
                      <code className="text-orange-300">Cmd/Ctrl+`</code>.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateTerminalSettings(DEFAULT_TERMINAL_SETTINGS)
                    }
                    className="cursor-pointer rounded-lg border border-[#34343e] bg-[#222229] px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-[#2a2a33] hover:text-white"
                  >
                    Reset Defaults
                  </button>
                </div>

                {/* Startup View (Default View when opening MarkVault) */}
                <div className="space-y-2.5 rounded-lg border border-[#2c2c34] bg-[#18181d] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-zinc-200">
                        Default Startup View
                      </div>
                      <div className="text-[11px] text-zinc-400">
                        Choose whether MarkVault opens directly in <strong>Terminal</strong>, <strong>Split</strong> (Notes + Terminal), or <strong>Notes</strong> on launch.
                      </div>
                    </div>
                  </div>
                  <div className="flex rounded-lg border border-[#32323c] bg-[#121216] p-0.5 text-xs">
                    {(
                      [
                        { id: "notes", label: "Notes" },
                        { id: "split", label: "Split (Notes + Terminal)" },
                        { id: "terminal", label: "Terminal (Default)" },
                      ] as Array<{ id: WorkspaceView; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          onUpdateTerminalSettings({
                            defaultStartupView: opt.id,
                          })
                        }
                        className={`flex-1 cursor-pointer rounded py-1.5 font-medium transition ${
                          terminalSettings.defaultStartupView === opt.id
                            ? "bg-orange-500/30 text-orange-200"
                            : "text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Transparency & Vibrancy */}
                <div className="space-y-3 rounded-lg border border-[#2c2c34] bg-[#18181d] p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-xs font-semibold text-zinc-200">
                        Background Opacity
                      </div>
                      <div className="text-[11px] text-zinc-400">
                        Controls real window transparency when viewing the Terminal. Notes mode remains opaque for crisp readability.
                      </div>
                    </div>
                    <span className="font-mono text-xs text-orange-300">
                      {Math.round(terminalSettings.opacity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={35}
                    max={100}
                    step={1}
                    value={Math.round(terminalSettings.opacity * 100)}
                    onChange={(e) =>
                      onUpdateTerminalSettings({
                        opacity: Number(e.target.value) / 100,
                      })
                    }
                    className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-zinc-700 accent-orange-500"
                  />

                  {terminalEnvInfo?.vibrancySupported && (
                    <label className="flex cursor-pointer items-center justify-between border-t border-[#26262e] pt-3">
                      <div>
                        <div className="text-xs font-medium text-zinc-200">
                          Native Window Blur (Vibrancy)
                        </div>
                        <div className="text-[11px] text-zinc-400">
                          Applies OS frosted-glass blur behind the transparent terminal window.
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={terminalSettings.vibrancy}
                        onChange={(e) =>
                          onUpdateTerminalSettings({
                            vibrancy: e.target.checked,
                          })
                        }
                        className="h-4 w-4 cursor-pointer accent-orange-500"
                      />
                    </label>
                  )}
                </div>

                {/* Typography */}
                <div className="grid grid-cols-1 gap-3 rounded-lg border border-[#2c2c34] bg-[#18181d] p-4 sm:grid-cols-3">
                  <div className="sm:col-span-3">
                    <TerminalFontPicker
                      value={terminalSettings.fontFamily}
                      systemFonts={systemFonts}
                      fontSize={terminalSettings.fontSize}
                      onChange={(fontFamily) =>
                        onUpdateTerminalSettings({ fontFamily })
                      }
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-300">
                      Font Size ({terminalSettings.fontSize}px)
                    </label>
                    <input
                      type="number"
                      min={10}
                      max={28}
                      step={0.5}
                      value={terminalSettings.fontSize}
                      onChange={(e) =>
                        onUpdateTerminalSettings({
                          fontSize: Math.min(
                            28,
                            Math.max(10, Number(e.target.value) || 13.5),
                          ),
                        })
                      }
                      className="w-full rounded-lg border border-[#32323c] bg-[#121216] px-2.5 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-orange-500"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-300">
                      Line Height
                    </label>
                    <input
                      type="number"
                      min={1.0}
                      max={2.0}
                      step={0.05}
                      value={terminalSettings.lineHeight}
                      onChange={(e) =>
                        onUpdateTerminalSettings({
                          lineHeight: Math.min(
                            2.0,
                            Math.max(1.0, Number(e.target.value) || 1.28),
                          ),
                        })
                      }
                      className="w-full rounded-lg border border-[#32323c] bg-[#121216] px-2.5 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-orange-500"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-300">
                      Scrollback Lines
                    </label>
                    <input
                      type="number"
                      min={500}
                      max={50000}
                      step={500}
                      value={terminalSettings.scrollback}
                      onChange={(e) =>
                        onUpdateTerminalSettings({
                          scrollback: Math.min(
                            50000,
                            Math.max(500, Number(e.target.value) || 5000),
                          ),
                        })
                      }
                      className="w-full rounded-lg border border-[#32323c] bg-[#121216] px-2.5 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-orange-500"
                    />
                  </div>
                </div>

                {/* Theme & Cursor */}
                <div className="space-y-3 rounded-lg border border-[#2c2c34] bg-[#18181d] p-4">
                  <div className="text-xs font-semibold text-zinc-200">
                    Color Theme
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {(Object.keys(TERMINAL_THEMES) as TerminalThemeId[]).map(
                      (id) => {
                        const preset = TERMINAL_THEMES[id];
                        const active = terminalSettings.theme === id;
                        return (
                          <button
                            key={id}
                            type="button"
                            onClick={() =>
                              onUpdateTerminalSettings({ theme: id })
                            }
                            className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-2 text-xs transition ${
                              active
                                ? "border-orange-500/70 bg-orange-500/15 text-zinc-100"
                                : "border-[#2d2d36] bg-[#131318] text-zinc-400 hover:text-zinc-200"
                            }`}
                          >
                            <span
                              className="h-4 w-4 shrink-0 rounded-full border border-white/20"
                              style={{ backgroundColor: preset.baseHex }}
                            />
                            <span className="truncate">{preset.label}</span>
                          </button>
                        );
                      },
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-3 border-t border-[#26262e] pt-3 sm:grid-cols-2">
                    <div>
                      <div className="mb-1 text-xs font-medium text-zinc-300">
                        Cursor Style
                      </div>
                      <div className="flex rounded-lg border border-[#32323c] bg-[#121216] p-0.5 text-xs">
                        {(["bar", "block", "underline"] as TerminalCursorStyle[]).map(
                          (style) => (
                            <button
                              key={style}
                              type="button"
                              onClick={() =>
                                onUpdateTerminalSettings({ cursorStyle: style })
                              }
                              className={`flex-1 cursor-pointer rounded py-1 capitalize transition ${
                                terminalSettings.cursorStyle === style
                                  ? "bg-orange-500/30 text-orange-200"
                                  : "text-zinc-400 hover:text-zinc-200"
                              }`}
                            >
                              {style}
                            </button>
                          ),
                        )}
                      </div>
                    </div>

                    <div>
                      <div className="mb-1 text-xs font-medium text-zinc-300">
                        Default Starting Directory
                      </div>
                      <div className="flex rounded-lg border border-[#32323c] bg-[#121216] p-0.5 text-xs">
                        {(["vault", "home"] as TerminalCwdMode[]).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() =>
                              onUpdateTerminalSettings({ defaultCwdMode: m })
                            }
                            className={`flex-1 cursor-pointer rounded py-1 capitalize transition ${
                              terminalSettings.defaultCwdMode === m
                                ? "bg-orange-500/30 text-orange-200"
                                : "text-zinc-400 hover:text-zinc-200"
                            }`}
                          >
                            {m === "vault" ? "Active Vault" : "Home (~)"}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Shell */}
                <div className="space-y-2 rounded-lg border border-[#2c2c34] bg-[#18181d] p-4">
                  <label className="block text-xs font-semibold text-zinc-200">
                    Custom Shell Path (Optional)
                  </label>
                  <input
                    type="text"
                    value={terminalSettings.customShell}
                    onChange={(e) =>
                      onUpdateTerminalSettings({ customShell: e.target.value })
                    }
                    placeholder={
                      terminalEnvInfo?.defaultShell ?? "/bin/zsh"
                    }
                    className="w-full rounded-lg border border-[#32323c] bg-[#121216] px-3 py-2 font-mono text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-orange-500"
                  />
                  <div className="text-[11px] text-zinc-500">
                    Leave empty to use your system default shell (
                    <code className="text-zinc-300">
                      {terminalEnvInfo?.defaultShell ?? "auto"}
                    </code>
                    ). Takes effect on newly opened tabs/panes.
                  </div>
                </div>
              </div>
            )}
        </div>
      </div>
    </div>
  );
}
