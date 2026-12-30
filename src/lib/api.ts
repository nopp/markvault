import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import type {
  BacklinkMatch,
  BackupInspection,
  BackupResult,
  FileNode,
  GitCommitInfo,
  GitFileDiff,
  GitStatus,
  GitSyncResult,
  LockStatus,
  McpAgentActionResult,
  McpAgentTargetStatus,
  McpStatus,
  RestoreResult,
  SearchMatch,
  SecretNote,
  SshKeyCandidate,
  SshTestResult,
  SpawnTerminalResult,
  TagSummary,
  TerminalEnvironmentInfo,
  VaultEntryInfo,
  VaultsState,
} from "../types";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function isWebServerRuntime(): boolean {
  if (isTauriRuntime() || typeof document === "undefined") return false;
  const meta = document.querySelector('meta[name="markvault-runtime"]');
  return meta?.getAttribute("content") === "server";
}

export function isBackendConnected(): boolean {
  return isTauriRuntime() || isWebServerRuntime();
}

export interface ServerRuntimeStatus {
  mode: "server";
  version: string;
  authRequired: boolean;
  authenticated: boolean;
  remoteBound: boolean;
  autoLockMinutes: number;
}

async function callBackend<T>(
  cmd: string,
  args?: Record<string, unknown>,
): Promise<T> {
  if (isTauriRuntime()) {
    return invoke<T>(cmd, args);
  }
  const res = await fetch(`/api/${cmd}`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(args ?? {}),
  });
  if (res.status === 401) {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("markvault-auth-required"));
    }
    throw new Error("Authentication required");
  }
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const payload = (await res.json()) as { error?: string };
      if (payload?.error) message = payload.error;
    } catch {
      // ignore json parse errors
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export async function getServerRuntimeStatus(): Promise<ServerRuntimeStatus | null> {
  if (!isWebServerRuntime()) return null;
  const res = await fetch("/api/runtime", { credentials: "same-origin" });
  if (!res.ok) return null;
  return (await res.json()) as ServerRuntimeStatus;
}

export async function lockServerSession(): Promise<void> {
  if (!isWebServerRuntime()) return;
  await fetch("/api/auth/logout", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  }).catch(() => {});
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export async function pickBrowserBackupFile(): Promise<{
  fileName: string;
  dataBase64: string;
} | null> {
  if (typeof document === "undefined") return null;
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".mvbackup,.zip";
    input.style.display = "none";
    document.body.appendChild(input);

    let settled = false;
    const finish = (val: { fileName: string; dataBase64: string } | null) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(val);
    };

    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) {
        finish(null);
        return;
      }
      try {
        const buf = await file.arrayBuffer();
        finish({
          fileName: file.name,
          dataBase64: arrayBufferToBase64(buf),
        });
      } catch {
        finish(null);
      }
    });

    input.addEventListener("cancel", () => finish(null));
    input.click();
  });
}

export async function downloadVaultBackup(
  vaultPath: string,
  fileName: string,
  password?: string,
  includeGit = false,
): Promise<BackupResult> {
  const res = await fetch("/api/backup_vault_download", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      vaultPath,
      fileName,
      password: password ?? null,
      includeGit,
    }),
  });
  if (res.status === 401) {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("markvault-auth-required"));
    }
    throw new Error("Authentication required");
  }
  if (!res.ok) {
    let message = `Backup download failed (${res.status})`;
    try {
      const payload = (await res.json()) as { error?: string };
      if (payload?.error) message = payload.error;
    } catch {
      // ignore
    }
    throw new Error(message);
  }

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);

  const fileCount = Number(res.headers.get("X-MarkVault-File-Count") ?? "0") || 0;
  const encrypted = res.headers.get("X-MarkVault-Encrypted") === "true";

  return {
    path: fileName,
    fileCount,
    bytes: blob.size,
    encrypted,
  };
}

export async function inspectBackupUpload(
  fileName: string,
  dataBase64: string,
): Promise<BackupInspection> {
  return callBackend<BackupInspection>("inspect_backup_upload", {
    fileName,
    dataBase64,
  });
}

export async function restoreVaultUpload(
  dataBase64: string,
  destVaultPath: string,
  password?: string,
): Promise<RestoreResult> {
  return callBackend<RestoreResult>("restore_vault_upload", {
    dataBase64,
    destVaultPath,
    password: password ?? null,
  });
}

// Lightweight in-memory demo vault when previewing with `npm run dev` outside Tauri.
const demoFiles: Record<string, string> = {
  "Welcome.md": `# Welcome to MarkVault

MarkVault is a fast, **local-first** Markdown notes app built with **Tauri v2 + Rust + CodeMirror 6**, synced directly via **Git** — with zero third-party cloud lock-in.

## Core Highlights
- [x] **Live Preview** — rich formatting inline; click any line to edit raw Markdown (\`Ctrl/Cmd+E\`)
- [x] Clickable [[Architecture|wikilinks]] with \`[[\` autocomplete and automatic **Backlinks**
- [x] Native **Git Sync** (\`Ctrl/Cmd+Shift+S\`) with 5m / 15m / 30m / 1h schedule
- [x] **Hidden Encrypted Notes** (\`Ctrl/Cmd+Shift+H\`) protected by AES-256-GCM + Argon2id
- [x] One-click **Backup & Restore** (\`.zip\` or encrypted \`.mvbackup\`)

> All your regular notes stay plain \`.md\` files on disk, while sensitive notes live encrypted in \`.vault-secrets/vault.mvsec\`.

## Quick Links
- Review [[Projects/Roadmap|v0.2.0 Roadmap]]
- Check [[Daily/2026-12-15|Today's Daily Note]]
`,
  "Architecture.md": `# Architecture

Connected from [[Welcome]] and [[Projects/Roadmap]].

## Stack
- **Backend:** Native Rust (Tauri v2) handling filesystem, full-text search, Git CLI, Argon2id, and AES-256-GCM
- **Editor:** CodeMirror 6 with custom Live Preview decorations & wikilink autocomplete
- **Sync:** Your own SSH key + private GitHub repository

\`\`\`bash
# Safe sync pipeline executed locally
git add -A && git commit && git pull --rebase --autostash && git push
\`\`\`
`,
  "Projects/Roadmap.md": `# v0.2.0 Roadmap

Linked from [[Welcome]].

- [x] Vault file tree, tabs & Quick Switcher (\`Ctrl/Cmd+O\`)
- [x] Live Preview, Source & Reading modes
- [x] Native Git sync with conflict recovery & scheduling
- [x] Encrypted Backup / Restore (\`.mvbackup\` / \`.zip\`)
- [x] Hidden Encrypted Notes (AES-256-GCM)
- [x] Bidirectional [[Architecture|Wikilinks]] & Backlinks
`,
  "Daily/2026-12-15.md": `# 2026-12-15

- [x] Tested MarkVault v0.2.0 on macOS & Fedora Linux
- [x] Synced vault with [[Welcome]] and [[Projects/Roadmap]]
- [ ] Publish product landing page on GitHub Pages
`,
};

function buildDemoTree(): FileNode[] {
  const root: FileNode[] = [];
  const folders = new Map<string, FileNode>();

  const ensureFolder = (folderPath: string): FileNode => {
    const existing = folders.get(folderPath);
    if (existing) return existing;
    const parts = folderPath.split("/");
    const name = parts[parts.length - 1];
    const node: FileNode = { name, path: folderPath, isDir: true, children: [] };
    folders.set(folderPath, node);
    if (parts.length === 1) {
      root.push(node);
    } else {
      ensureFolder(parts.slice(0, -1).join("/")).children.push(node);
    }
    return node;
  };

  for (const path of Object.keys(demoFiles)) {
    const parts = path.split("/");
    const name = parts[parts.length - 1];
    const fileNode: FileNode = { name, path, isDir: false, children: [] };
    if (parts.length === 1) {
      root.push(fileNode);
    } else {
      ensureFolder(parts.slice(0, -1).join("/")).children.push(fileNode);
    }
  }

  const sortNodes = (nodes: FileNode[]) => {
    nodes.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    });
    nodes.forEach((n) => sortNodes(n.children));
  };
  sortNodes(root);
  return root;
}

export async function pickVaultFolder(): Promise<string | null> {
  if (isWebServerRuntime()) {
    const entered = window.prompt(
      "Enter the absolute vault folder path on the server (e.g. /data/vault):",
      "/data/vault",
    );
    return entered?.trim() || null;
  }
  if (!isTauriRuntime()) {
    return "/demo-vault";
  }
  const selected = await open({
    directory: true,
    multiple: false,
    title: "Select Vault Folder",
  });
  if (typeof selected === "string") {
    return selected;
  }
  return null;
}

export async function pickSshKeyFile(): Promise<string | null> {
  if (isWebServerRuntime()) {
    const entered = window.prompt(
      "Enter the SSH private key file path on the server (e.g. ~/.ssh/id_ed25519_work):",
      "~/.ssh/",
    );
    return entered?.trim() || null;
  }
  if (!isTauriRuntime()) {
    return "~/.ssh/id_ed25519_custom";
  }
  const selected = await open({
    directory: false,
    multiple: false,
    title: "Select SSH Private Key File",
  });
  if (typeof selected === "string") {
    return selected;
  }
  return null;
}

export async function listVaultTree(vaultPath: string): Promise<FileNode[]> {
  if (!isBackendConnected()) {
    return buildDemoTree();
  }
  return callBackend<FileNode[]>("list_vault_tree", { vaultPath });
}

export async function readNote(vaultPath: string, relPath: string): Promise<string> {
  if (!isBackendConnected()) {
    if (!(relPath in demoFiles)) throw new Error(`Note not found: ${relPath}`);
    return demoFiles[relPath];
  }
  return callBackend<string>("read_note", { vaultPath, relPath });
}

export async function writeNote(
  vaultPath: string,
  relPath: string,
  content: string,
): Promise<void> {
  if (!isBackendConnected()) {
    demoFiles[relPath] = content;
    return;
  }
  return callBackend<void>("write_note", { vaultPath, relPath, content });
}

export async function createNote(
  vaultPath: string,
  relPath: string,
  initialContent?: string,
): Promise<string> {
  if (!isBackendConnected()) {
    const normalized = relPath.endsWith(".md") ? relPath : `${relPath}.md`;
    const stem = normalized.split("/").pop()?.replace(/\.md$/i, "") ?? "Untitled";
    demoFiles[normalized] = initialContent ?? `# ${stem}\n\n`;
    return normalized;
  }
  return callBackend<string>("create_note", { vaultPath, relPath, initialContent });
}

export async function createFolder(vaultPath: string, relPath: string): Promise<string> {
  if (!isBackendConnected()) {
    return relPath;
  }
  return callBackend<string>("create_folder", { vaultPath, relPath });
}

export async function renameEntry(
  vaultPath: string,
  oldRelPath: string,
  newRelPath: string,
): Promise<string> {
  if (!isBackendConnected()) {
    if (oldRelPath in demoFiles) {
      demoFiles[newRelPath] = demoFiles[oldRelPath];
      delete demoFiles[oldRelPath];
    }
    return newRelPath;
  }
  return callBackend<string>("rename_entry", { vaultPath, oldRelPath, newRelPath });
}

export async function deleteEntry(vaultPath: string, relPath: string): Promise<void> {
  if (!isBackendConnected()) {
    delete demoFiles[relPath];
    return;
  }
  return callBackend<void>("delete_entry", { vaultPath, relPath });
}

export async function searchVault(
  vaultPath: string,
  query: string,
  caseSensitive = false,
): Promise<SearchMatch[]> {
  if (!isBackendConnected()) {
    const q = caseSensitive ? query.trim() : query.trim().toLowerCase();
    if (!q) return [];
    const results: SearchMatch[] = [];
    for (const [path, content] of Object.entries(demoFiles)) {
      const name = path.split("/").pop() ?? path;
      content.split("\n").forEach((line, idx) => {
        const hay = caseSensitive ? line : line.toLowerCase();
        const pos = hay.indexOf(q);
        if (pos !== -1) {
          results.push({
            path,
            name,
            lineNumber: idx + 1,
            lineText: line,
            matchStart: pos,
            matchEnd: pos + q.length,
          });
        }
      });
    }
    return results;
  }
  return callBackend<SearchMatch[]>("search_vault", { vaultPath, query, caseSensitive });
}

export async function gitStatus(vaultPath: string): Promise<GitStatus> {
  if (!isBackendConnected()) {
    const demoVault = demoVaultsState.vaults.find((v) => v.path === vaultPath);
    return {
      gitAvailable: true,
      isRepo: true,
      branch: "main",
      remoteUrl: demoVault?.remoteUrl ?? "git@github.com:nopp/personal-vault.git",
      sshKeyPath: demoVault?.sshKeyPath ?? "~/.ssh/id_ed25519_personal",
      ahead: 1,
      behind: 0,
      changedFiles: [
        { path: "Daily/2026-12-15.md", status: "modified" },
        { path: ".vault-secrets/vault.mvsec", status: "modified" },
      ],
      conflictedFiles: [],
      isRebasing: false,
      lastCommit: "9f4c2a1 vault sync: 2026-12-15 14:40 (12 minutes ago)",
    };
  }
  return callBackend<GitStatus>("git_status", { vaultPath });
}

export async function gitInit(
  vaultPath: string,
  remoteUrl?: string,
  sshKeyPath?: string | null,
): Promise<GitStatus> {
  if (!isBackendConnected()) return gitStatus(vaultPath);
  return callBackend<GitStatus>("git_init", {
    vaultPath,
    remoteUrl: remoteUrl ?? null,
    sshKeyPath: sshKeyPath ?? null,
  });
}

export async function gitSetRemote(
  vaultPath: string,
  remoteUrl: string,
): Promise<GitStatus> {
  if (!isBackendConnected()) return gitStatus(vaultPath);
  return callBackend<GitStatus>("git_set_remote", { vaultPath, remoteUrl });
}

export async function gitSync(
  vaultPath: string,
  commitMessage?: string,
  sshKeyPath?: string | null,
): Promise<GitSyncResult> {
  if (!isBackendConnected()) {
    return {
      success: true,
      summary: "Demo mode: simulated Git sync",
      committed: false,
      pulled: false,
      pushed: false,
      hasConflicts: false,
      conflictedFiles: [],
      logs: ["Demo mode active (run via Tauri desktop app for real Git sync)."],
    };
  }
  return callBackend<GitSyncResult>("git_sync", {
    vaultPath,
    commitMessage: commitMessage ?? null,
    sshKeyPath: sshKeyPath ?? null,
  });
}

export async function gitAbortRebase(vaultPath: string): Promise<GitStatus> {
  if (!isBackendConnected()) return gitStatus(vaultPath);
  return callBackend<GitStatus>("git_abort_rebase", { vaultPath });
}

export async function gitContinueRebase(vaultPath: string): Promise<GitStatus> {
  if (!isBackendConnected()) return gitStatus(vaultPath);
  return callBackend<GitStatus>("git_continue_rebase", { vaultPath });
}

export async function gitRecentCommits(
  vaultPath: string,
  limit = 12,
): Promise<GitCommitInfo[]> {
  if (!isBackendConnected()) {
    return [
      { fullHash: "9f4c2a1000000000", hash: "9f4c2a1", date: "12 minutes ago", message: "vault sync: 2026-12-15 14:40:12" },
      { fullHash: "4b8e110000000000", hash: "4b8e110", date: "2 hours ago", message: "Update Architecture & Roadmap notes" },
      { fullHash: "d2a7f03000000000", hash: "d2a7f03", date: "yesterday", message: "vault sync: 2026-12-14 21:15:44" },
    ];
  }
  return callBackend<GitCommitInfo[]>("git_recent_commits", { vaultPath, limit });
}

export async function gitFileHistory(
  vaultPath: string,
  relPath: string,
  limit = 30,
): Promise<GitCommitInfo[]> {
  if (!isBackendConnected()) {
    return gitRecentCommits(vaultPath, limit);
  }
  return callBackend<GitCommitInfo[]>("git_file_history", {
    vaultPath,
    relPath,
    limit,
  });
}

export async function gitFileDiff(
  vaultPath: string,
  relPath: string,
  commitHash: string,
): Promise<GitFileDiff> {
  if (!isBackendConnected()) {
    const content = demoFiles[relPath] ?? "";
    return {
      commitHash,
      diff: `--- a/${relPath}\n+++ b/${relPath}\n@@ -1,3 +1,5 @@\n # Demo Diff\n-Old line\n+Updated line in ${commitHash.slice(0, 7)}\n`,
      contentAtCommit: content,
    };
  }
  return callBackend<GitFileDiff>("git_file_diff", {
    vaultPath,
    relPath,
    commitHash,
  });
}

export async function listVaultTags(vaultPath: string): Promise<TagSummary[]> {
  if (!isBackendConnected()) {
    return [
      {
        tag: "roadmap",
        count: 2,
        files: [
          { path: "Projects/Roadmap.md", name: "Roadmap.md", lineNumber: 1 },
          { path: "Welcome.md", name: "Welcome.md", lineNumber: 12 },
        ],
      },
      {
        tag: "architecture",
        count: 1,
        files: [{ path: "Architecture.md", name: "Architecture.md", lineNumber: 1 }],
      },
    ];
  }
  return callBackend<TagSummary[]>("list_vault_tags", { vaultPath });
}

// --- App Lock / Security ---

export async function getLockStatus(): Promise<LockStatus> {
  if (!isBackendConnected()) {
    return { enabled: false, autoLockMinutes: 0 };
  }
  return callBackend<LockStatus>("get_lock_status");
}

export async function setAppPassword(
  newPassword: string,
  currentPassword?: string,
  autoLockMinutes?: number,
): Promise<LockStatus> {
  if (!isBackendConnected()) {
    return { enabled: true, autoLockMinutes: autoLockMinutes ?? 0 };
  }
  return callBackend<LockStatus>("set_app_password", {
    currentPassword: currentPassword ?? null,
    newPassword,
    autoLockMinutes: autoLockMinutes ?? null,
  });
}

export async function verifyAppPassword(password: string): Promise<boolean> {
  if (!isBackendConnected()) {
    return true;
  }
  return callBackend<boolean>("verify_app_password", { password });
}

export async function disableAppPassword(
  currentPassword: string,
): Promise<LockStatus> {
  if (!isBackendConnected()) {
    return { enabled: false, autoLockMinutes: 0 };
  }
  return callBackend<LockStatus>("disable_app_password", { currentPassword });
}

export async function setAutoLockMinutes(minutes: number): Promise<LockStatus> {
  if (!isBackendConnected()) {
    return { enabled: true, autoLockMinutes: minutes };
  }
  return callBackend<LockStatus>("set_auto_lock_minutes", { minutes });
}

// --- Backup & Restore ---

export async function pickBackupSavePath(
  defaultFileName: string,
  encrypted: boolean,
): Promise<string | null> {
  if (!isTauriRuntime()) {
    return `/tmp/${defaultFileName}`;
  }
  const selected = await save({
    title: "Save MarkVault Backup",
    defaultPath: defaultFileName,
    filters: encrypted
      ? [{ name: "Encrypted MarkVault Backup", extensions: ["mvbackup"] }]
      : [{ name: "ZIP Archive", extensions: ["zip"] }],
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickBackupOpenPath(): Promise<string | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  const selected = await open({
    directory: false,
    multiple: false,
    title: "Select Backup File to Restore",
    filters: [
      { name: "MarkVault Backups", extensions: ["mvbackup", "zip"] },
    ],
  });
  return typeof selected === "string" ? selected : null;
}

export async function backupVault(
  vaultPath: string,
  destPath: string,
  password?: string,
  includeGit = false,
): Promise<BackupResult> {
  if (!isBackendConnected()) {
    return {
      path: destPath,
      fileCount: Object.keys(demoFiles).length,
      bytes: 1024,
      encrypted: Boolean(password),
    };
  }
  return callBackend<BackupResult>("backup_vault", {
    vaultPath,
    destPath,
    password: password ?? null,
    includeGit,
  });
}

export async function inspectBackup(
  backupPath: string,
): Promise<BackupInspection> {
  return callBackend<BackupInspection>("inspect_backup", { backupPath });
}

export async function restoreVault(
  backupPath: string,
  destVaultPath: string,
  password?: string,
): Promise<RestoreResult> {
  return callBackend<RestoreResult>("restore_vault", {
    backupPath,
    destVaultPath,
    password: password ?? null,
  });
}

// --- Backlinks ---

export async function findBacklinks(
  vaultPath: string,
  targetRelPath: string,
): Promise<BacklinkMatch[]> {
  if (!isBackendConnected()) {
    const base = targetRelPath.replace(/\.(md|markdown|txt)$/i, "").toLowerCase();
    const stem = base.split("/").pop() ?? base;
    const matches: BacklinkMatch[] = [];
    for (const [path, content] of Object.entries(demoFiles)) {
      if (path.toLowerCase() === targetRelPath.toLowerCase()) continue;
      const name = path.split("/").pop() ?? path;
      content.split("\n").forEach((line, idx) => {
        const lower = line.toLowerCase();
        if (lower.includes(`[[${stem}`) || lower.includes(`[[${base}`)) {
          matches.push({
            path,
            name,
            lineNumber: idx + 1,
            lineText: line.trim(),
          });
        }
      });
    }
    return matches;
  }
  return callBackend<BacklinkMatch[]>("find_backlinks", {
    vaultPath,
    targetRelPath,
  });
}

// --- Hidden Encrypted Secret Notes ---

let demoSecretNotes: SecretNote[] | null = [
  {
    id: "sec_demo_1",
    title: "Recovery Codes & Keys",
    content: `# Encrypted Recovery Codes\n\nGitHub 2FA Backup:\n  - 7491-2834-A9F2\n  - 5104-8821-C3D7\n\nSSH Hardware Key PIN:\n  - Stored in YubiKey Slot #2\n\nAll content & titles are encrypted with AES-256-GCM + Argon2id\nand synced safely as .vault-secrets/vault.mvsec.`,
    updatedAt: "2026-12-15T14:30:00Z",
  },
  {
    id: "sec_demo_2",
    title: "Server Credentials",
    content: `# Home Lab\n\nProxmox Cluster: 10.0.10.2\nWireGuard Peer Key: [REDACTED]`,
    updatedAt: "2026-12-14T19:10:00Z",
  },
  {
    id: "sec_demo_3",
    title: "Personal Journal (Private)",
    content: `# Private Notes\n\nNever visible in the file tree, Quick Switcher, or vault search.`,
    updatedAt: "2026-12-12T09:00:00Z",
  },
];
let demoSecretPassword: string | null = "demo";

export async function hasSecretVault(vaultPath: string): Promise<boolean> {
  if (!isBackendConnected()) {
    return demoSecretNotes !== null;
  }
  return callBackend<boolean>("has_secret_vault", { vaultPath });
}

export async function unlockSecretNotes(
  vaultPath: string,
  password: string,
): Promise<SecretNote[]> {
  if (!isBackendConnected()) {
    if (demoSecretPassword !== password || !demoSecretNotes) {
      throw new Error("Incorrect password for hidden notes.");
    }
    return demoSecretNotes;
  }
  return callBackend<SecretNote[]>("unlock_secret_notes", { vaultPath, password });
}

export async function saveSecretNotes(
  vaultPath: string,
  password: string,
  notes: SecretNote[],
): Promise<void> {
  if (!isBackendConnected()) {
    demoSecretPassword = password;
    demoSecretNotes = notes;
    return;
  }
  return callBackend<void>("save_secret_notes", { vaultPath, password, notes });
}

export function getDemoSnapshot() {
  return {
    tree: buildDemoTree(),
    tabs: [
      {
        path: "Architecture.md",
        name: "Architecture.md",
        content: demoFiles["Architecture.md"],
        savedContent: demoFiles["Architecture.md"],
      },
      {
        path: "Welcome.md",
        name: "Welcome.md",
        content: demoFiles["Welcome.md"],
        savedContent: demoFiles["Welcome.md"],
      },
    ],
    activePath: "Welcome.md",
    git: {
      gitAvailable: true,
      isRepo: true,
      branch: "main",
      remoteUrl: "git@github.com:nopp/personal-vault.git",
      sshKeyPath: "~/.ssh/id_ed25519_personal",
      ahead: 1,
      behind: 0,
      changedFiles: [
        { path: "Daily/2026-12-15.md", status: "modified" },
        { path: ".vault-secrets/vault.mvsec", status: "modified" },
      ],
      conflictedFiles: [],
      isRebasing: false,
      lastCommit: "9f4c2a1 vault sync: 2026-12-15 14:40 (12 minutes ago)",
    } as GitStatus,
    secretNotes: demoSecretNotes ?? [],
    backlinks: [
      {
        path: "Architecture.md",
        name: "Architecture.md",
        lineNumber: 3,
        lineText: "Connected from [[Welcome]] and [[Projects/Roadmap]].",
      },
      {
        path: "Daily/2026-12-15.md",
        name: "2026-12-15.md",
        lineNumber: 4,
        lineText: "- [x] Synced vault with [[Welcome]] and [[Projects/Roadmap]]",
      },
      {
        path: "Projects/Roadmap.md",
        name: "Roadmap.md",
        lineNumber: 3,
        lineText: "Linked from [[Welcome]].",
      },
    ] as BacklinkMatch[],
  };
}

export async function changeSecretVaultPassword(
  vaultPath: string,
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  if (!isBackendConnected()) {
    if (demoSecretPassword !== currentPassword) {
      throw new Error("Incorrect password for hidden notes.");
    }
    demoSecretPassword = newPassword;
    return;
  }
  return callBackend<void>("change_secret_vault_password", {
    vaultPath,
    currentPassword,
    newPassword,
  });
}

// --- MCP Server (AI Read/Write Integration) ---

let demoMcpStatus: McpStatus = {
  enabled: true,
  running: true,
  port: 27124,
  endpoint: "http://127.0.0.1:27124/mcp",
  requireAuth: true,
  authToken: "mv_demo_token_4f8a92c1e6b03d71a928f4c3",
  allowWrite: false,
  allowedWriteFolders: ["AI-Memory"],
  activeVaultPath: "/PersonalVault",
  locked: false,
  executablePath: "/Applications/MarkVault.app/Contents/MacOS/MarkVault",
  requestCount: 12,
  lastRequestAt: "2026-12-15T14:42:00Z",
  lastMethod: "tools/call:read_note",
  lastError: null,
};

export async function getMcpStatus(): Promise<McpStatus> {
  if (!isBackendConnected()) {
    return { ...demoMcpStatus };
  }
  return callBackend<McpStatus>("get_mcp_status");
}

export async function updateMcpConfig(
  enabled: boolean,
  port: number,
  requireAuth: boolean,
  allowWrite?: boolean,
  allowedWriteFolders?: string[],
): Promise<McpStatus> {
  if (!isBackendConnected()) {
    demoMcpStatus = {
      ...demoMcpStatus,
      enabled,
      running: enabled,
      port,
      endpoint: `http://127.0.0.1:${port}/mcp`,
      requireAuth,
      allowWrite: allowWrite ?? demoMcpStatus.allowWrite,
      allowedWriteFolders:
        allowedWriteFolders ?? demoMcpStatus.allowedWriteFolders,
      lastError: null,
    };
    return { ...demoMcpStatus };
  }
  return callBackend<McpStatus>("update_mcp_config", {
    enabled,
    port,
    requireAuth,
    allowWrite: allowWrite ?? null,
    allowedWriteFolders: allowedWriteFolders ?? null,
  });
}

export async function regenerateMcpToken(): Promise<McpStatus> {
  if (!isBackendConnected()) {
    const randHex = Array.from({ length: 24 }, () =>
      Math.floor(Math.random() * 16).toString(16),
    ).join("");
    demoMcpStatus = {
      ...demoMcpStatus,
      authToken: `mv_${randHex}`,
    };
    return { ...demoMcpStatus };
  }
  return callBackend<McpStatus>("regenerate_mcp_token");
}

export async function syncMcpContext(
  vaultPath: string | null,
  locked: boolean,
): Promise<McpStatus> {
  if (!isBackendConnected()) {
    demoMcpStatus = {
      ...demoMcpStatus,
      activeVaultPath: vaultPath,
      locked,
    };
    return { ...demoMcpStatus };
  }
  return callBackend<McpStatus>("sync_mcp_context", { vaultPath, locked });
}

let demoAgentTargets: McpAgentTargetStatus[] = [
  {
    id: "antigravity",
    name: "Antigravity",
    mcpConfigPath: "~/.gemini/config/mcp_config.json",
    rulePath: "~/.gemini/config/GEMINI.md",
    detected: true,
    configured: false,
    ruleConfigured: false,
  },
  {
    id: "claude-code",
    name: "Claude Code",
    mcpConfigPath: "~/.claude.json",
    rulePath: "~/.claude/CLAUDE.md",
    detected: true,
    configured: false,
    ruleConfigured: false,
  },
  {
    id: "cursor",
    name: "Cursor",
    mcpConfigPath: "~/.cursor/mcp.json",
    rulePath: "~/.cursor/rules/markvault-memory.mdc",
    detected: false,
    configured: false,
    ruleConfigured: false,
  },
  {
    id: "claude-desktop",
    name: "Claude Desktop",
    mcpConfigPath: "~/Library/Application Support/Claude/claude_desktop_config.json",
    rulePath: null,
    detected: false,
    configured: false,
    ruleConfigured: false,
  },
];

export async function listMcpAgentTargets(): Promise<McpAgentTargetStatus[]> {
  if (!isBackendConnected()) {
    return demoAgentTargets.map((t) => ({ ...t }));
  }
  return callBackend<McpAgentTargetStatus[]>("list_mcp_agent_targets");
}

export async function configureMcpAgent(
  target: string,
  includeRule = true,
): Promise<McpAgentActionResult> {
  if (!isBackendConnected()) {
    demoAgentTargets = demoAgentTargets.map((t) =>
      t.id === target
        ? {
            ...t,
            detected: true,
            configured: true,
            ruleConfigured: includeRule && Boolean(t.rulePath),
          }
        : t,
    );
    const found = demoAgentTargets.find((t) => t.id === target);
    return {
      target,
      message: `${found?.name ?? target} configured with MarkVault MCP + global memory rule.`,
      updatedFiles: found
        ? [found.mcpConfigPath, ...(includeRule && found.rulePath ? [found.rulePath] : [])]
        : [],
      targets: demoAgentTargets.map((t) => ({ ...t })),
    };
  }
  return callBackend<McpAgentActionResult>("configure_mcp_agent", {
    target,
    includeRule,
  });
}

export async function removeMcpAgentConfig(
  target: string,
): Promise<McpAgentActionResult> {
  if (!isBackendConnected()) {
    demoAgentTargets = demoAgentTargets.map((t) =>
      t.id === target ? { ...t, configured: false, ruleConfigured: false } : t,
    );
    const found = demoAgentTargets.find((t) => t.id === target);
    return {
      target,
      message: `Removed MarkVault MCP configuration from ${found?.name ?? target}.`,
      updatedFiles: [],
      targets: demoAgentTargets.map((t) => ({ ...t })),
    };
  }
  return callBackend<McpAgentActionResult>("remove_mcp_agent_config", { target });
}


// --- Multiple Vaults & Per-Vault SSH Keys ---

let demoVaultsState: VaultsState = {
  activeVaultId: "v_demo_personal",
  vaults: [
    {
      id: "v_demo_personal",
      name: "PersonalVault",
      path: "/PersonalVault",
      exists: true,
      isGitRepo: true,
      remoteUrl: "git@github.com:nopp/personal-vault.git",
      sshKeyPath: "~/.ssh/id_ed25519_personal",
      sshKeyExists: true,
      autoSyncEnabled: true,
      autoSyncIntervalMinutes: 15,
      syncOnOpen: false,
      lastOpenedAt: "2026-12-28T15:00:00Z",
    },
    {
      id: "v_demo_work",
      name: "WorkVault",
      path: "/WorkVault",
      exists: true,
      isGitRepo: true,
      remoteUrl: "git@github.com:company/work-notes.git",
      sshKeyPath: "~/.ssh/id_ed25519_work",
      sshKeyExists: true,
      autoSyncEnabled: true,
      autoSyncIntervalMinutes: 5,
      syncOnOpen: true,
      lastOpenedAt: "2026-12-27T18:30:00Z",
    },
  ],
};

const demoSshKeys: SshKeyCandidate[] = [
  {
    name: "id_ed25519_personal",
    path: "~/.ssh/id_ed25519_personal",
    displayPath: "~/.ssh/id_ed25519_personal",
    keyType: "ssh-ed25519",
    comment: "personal@example.com",
    permissionsOk: true,
  },
  {
    name: "id_ed25519_work",
    path: "~/.ssh/id_ed25519_work",
    displayPath: "~/.ssh/id_ed25519_work",
    keyType: "ssh-ed25519",
    comment: "work@company.com",
    permissionsOk: true,
  },
];

function cloneDemoVaultsState(): VaultsState {
  return {
    activeVaultId: demoVaultsState.activeVaultId,
    vaults: demoVaultsState.vaults.map((v) => ({ ...v })),
  };
}

export async function listVaults(): Promise<VaultsState> {
  if (!isBackendConnected()) {
    return cloneDemoVaultsState();
  }
  return callBackend<VaultsState>("list_vaults");
}

export async function registerVault(
  path: string,
  name?: string,
  sshKeyPath?: string | null,
  setActive = true,
): Promise<VaultsState> {
  if (!isBackendConnected()) {
    const existing = demoVaultsState.vaults.find((v) => v.path === path);
    if (existing) {
      if (name) existing.name = name;
      if (sshKeyPath !== undefined) existing.sshKeyPath = sshKeyPath;
      if (setActive) demoVaultsState.activeVaultId = existing.id;
    } else {
      const id = `v_demo_${Date.now()}`;
      const label = name || path.split(/[/\\]/).filter(Boolean).pop() || "Vault";
      const entry: VaultEntryInfo = {
        id,
        name: label,
        path,
        exists: true,
        isGitRepo: false,
        remoteUrl: null,
        sshKeyPath: sshKeyPath ?? null,
        sshKeyExists: true,
        autoSyncEnabled: null,
        autoSyncIntervalMinutes: null,
        syncOnOpen: null,
        lastOpenedAt: new Date().toISOString(),
      };
      demoVaultsState.vaults.push(entry);
      if (setActive) demoVaultsState.activeVaultId = id;
    }
    return cloneDemoVaultsState();
  }
  return callBackend<VaultsState>("register_vault", {
    path,
    name: name ?? null,
    sshKeyPath: sshKeyPath ?? null,
    setActive,
  });
}

export async function renameVault(id: string, name: string): Promise<VaultsState> {
  if (!isBackendConnected()) {
    demoVaultsState.vaults = demoVaultsState.vaults.map((v) =>
      v.id === id ? { ...v, name } : v,
    );
    return cloneDemoVaultsState();
  }
  return callBackend<VaultsState>("rename_vault", { id, name });
}

export async function setVaultSshKey(
  id: string,
  sshKeyPath: string | null,
): Promise<VaultsState> {
  if (!isBackendConnected()) {
    demoVaultsState.vaults = demoVaultsState.vaults.map((v) =>
      v.id === id ? { ...v, sshKeyPath, sshKeyExists: true } : v,
    );
    return cloneDemoVaultsState();
  }
  return callBackend<VaultsState>("set_vault_ssh_key", { id, sshKeyPath });
}

export async function setVaultSyncSettings(
  id: string,
  autoSyncEnabled: boolean,
  autoSyncIntervalMinutes: number,
  syncOnOpen: boolean,
): Promise<VaultsState> {
  if (!isBackendConnected()) {
    demoVaultsState.vaults = demoVaultsState.vaults.map((v) =>
      v.id === id
        ? {
            ...v,
            autoSyncEnabled,
            autoSyncIntervalMinutes,
            syncOnOpen,
          }
        : v,
    );
    return cloneDemoVaultsState();
  }
  return callBackend<VaultsState>("set_vault_sync_settings", {
    id,
    autoSyncEnabled,
    autoSyncIntervalMinutes,
    syncOnOpen,
  });
}

export async function setActiveVault(id: string | null): Promise<VaultsState> {
  if (!isBackendConnected()) {
    demoVaultsState.activeVaultId = id;
    return cloneDemoVaultsState();
  }
  return callBackend<VaultsState>("set_active_vault", { id });
}

export async function removeVault(id: string): Promise<VaultsState> {
  if (!isBackendConnected()) {
    demoVaultsState.vaults = demoVaultsState.vaults.filter((v) => v.id !== id);
    if (demoVaultsState.activeVaultId === id) {
      demoVaultsState.activeVaultId = demoVaultsState.vaults[0]?.id ?? null;
    }
    return cloneDemoVaultsState();
  }
  return callBackend<VaultsState>("remove_vault", { id });
}

export async function importLegacyVaults(
  paths: string[],
  activePath?: string | null,
): Promise<VaultsState> {
  if (!isBackendConnected()) {
    return cloneDemoVaultsState();
  }
  return callBackend<VaultsState>("import_legacy_vaults", {
    paths,
    activePath: activePath ?? null,
  });
}

export async function listSshKeys(): Promise<SshKeyCandidate[]> {
  if (!isBackendConnected()) {
    return demoSshKeys.map((k) => ({ ...k }));
  }
  return callBackend<SshKeyCandidate[]>("list_ssh_keys");
}

export async function gitTestSsh(
  vaultPath?: string | null,
  remoteUrl?: string | null,
  sshKeyPath?: string | null,
): Promise<SshTestResult> {
  if (!isBackendConnected()) {
    return {
      success: true,
      message: "Demo mode: SSH key authentication succeeded.",
      details: sshKeyPath
        ? `Key ${sshKeyPath} connected to ${remoteUrl ?? "remote"}`
        : "Using system default SSH configuration.",
      permissionsWarning: null,
    };
  }
  return callBackend<SshTestResult>("git_test_ssh", {
    vaultPath: vaultPath ?? null,
    remoteUrl: remoteUrl ?? null,
    sshKeyPath: sshKeyPath ?? null,
  });
}

export async function gitCloneVault(
  remoteUrl: string,
  destPath: string,
  vaultName?: string,
  sshKeyPath?: string | null,
): Promise<VaultsState> {
  if (!isBackendConnected()) {
    return registerVault(destPath, vaultName, sshKeyPath, true);
  }
  return callBackend<VaultsState>("git_clone_vault", {
    remoteUrl,
    destPath,
    vaultName: vaultName ?? null,
    sshKeyPath: sshKeyPath ?? null,
  });
}

// ---------- Integrated Terminal (Desktop / Tauri only) ----------

export async function getTerminalEnvInfo(): Promise<TerminalEnvironmentInfo | null> {
  if (!isTauriRuntime()) return null;
  return invoke<TerminalEnvironmentInfo>("get_terminal_env_info");
}

export async function terminalSpawn(options: {
  cwd?: string | null;
  cols?: number;
  rows?: number;
  shell?: string | null;
  initialCommand?: string | null;
  vaultPath?: string | null;
}): Promise<SpawnTerminalResult> {
  if (!isTauriRuntime()) {
    throw new Error("Integrated terminal is only available in the MarkVault desktop app.");
  }
  return invoke<SpawnTerminalResult>("terminal_spawn", {
    cwd: options.cwd ?? null,
    cols: options.cols ?? 100,
    rows: options.rows ?? 30,
    shell: options.shell ?? null,
    initialCommand: options.initialCommand ?? null,
    vaultPath: options.vaultPath ?? null,
  });
}

export async function terminalWrite(sessionId: string, data: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("terminal_write", { sessionId, data });
}

export async function terminalResize(
  sessionId: string,
  cols: number,
  rows: number,
): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("terminal_resize", { sessionId, cols, rows });
}

export async function terminalKill(sessionId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("terminal_kill", { sessionId });
}

export async function setWindowVibrancy(enabled: boolean): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return invoke<boolean>("set_window_vibrancy", { enabled });
}

export async function listMonospaceFonts(): Promise<string[]> {
  if (!isTauriRuntime()) return [];
  return invoke<string[]>("list_monospace_fonts");
}
