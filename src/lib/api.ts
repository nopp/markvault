import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import type {
  BacklinkMatch,
  BackupInspection,
  BackupResult,
  FileNode,
  GitCommitInfo,
  GitStatus,
  GitSyncResult,
  LockStatus,
  RestoreResult,
  SearchMatch,
  SecretNote,
} from "../types";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

// Lightweight in-memory demo vault when previewing with `npm run dev` outside Tauri.
const demoFiles: Record<string, string> = {
  "Welcome.md": `# Welcome to MarkVault

MarkVault is a fast, local-first Markdown notes app built with **Tauri + Rust + CodeMirror 6**, synced directly via **Git**.

## Features
- [x] **Live Preview** (move cursor onto a line to edit raw Markdown, press \`Ctrl/Cmd+E\` to switch modes)
- [x] Clickable [[Getting Started|wikilinks]] with \`[[\` autocomplete
- [x] Quick Switcher (\`Ctrl/Cmd+O\`) and Vault Search (\`Ctrl/Cmd+Shift+F\`)
- [x] Native Git sync (\`Ctrl/Cmd+Shift+S\`) with conflict detection

> Tip: Open any local folder using the Vault button in the sidebar when running inside the Tauri desktop app.
`,
  "Getting Started.md": `# Getting Started

Welcome! You navigated here via a wikilink from [[Welcome]].

## Useful Shortcuts
| Shortcut | Action |
| --- | --- |
| \`Ctrl/Cmd + O\` | Quick Switcher (open or create note) |
| \`Ctrl/Cmd + Shift + F\` | Search across all notes |
| \`Ctrl/Cmd + E\` | Cycle Live Preview / Source / Reading |
| \`Ctrl/Cmd + S\` | Save current note |
| \`Ctrl/Cmd + Shift + S\` | Sync vault with Git |
| \`Ctrl/Cmd + N\` | New note |

Try typing \`[[\` anywhere below to link or create a new note!
`,
  "Projects/Roadmap.md": `# Roadmap

- [x] Vault file tree & tabs
- [x] Live Preview editor
- [x] Git sync with rebase & conflict alerts
- [ ] Clipboard image pasting
- [ ] Backlinks panel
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

export async function listVaultTree(vaultPath: string): Promise<FileNode[]> {
  if (!isTauriRuntime()) {
    return buildDemoTree();
  }
  return invoke<FileNode[]>("list_vault_tree", { vaultPath });
}

export async function readNote(vaultPath: string, relPath: string): Promise<string> {
  if (!isTauriRuntime()) {
    if (!(relPath in demoFiles)) throw new Error(`Note not found: ${relPath}`);
    return demoFiles[relPath];
  }
  return invoke<string>("read_note", { vaultPath, relPath });
}

export async function writeNote(
  vaultPath: string,
  relPath: string,
  content: string,
): Promise<void> {
  if (!isTauriRuntime()) {
    demoFiles[relPath] = content;
    return;
  }
  return invoke<void>("write_note", { vaultPath, relPath, content });
}

export async function createNote(
  vaultPath: string,
  relPath: string,
  initialContent?: string,
): Promise<string> {
  if (!isTauriRuntime()) {
    const normalized = relPath.endsWith(".md") ? relPath : `${relPath}.md`;
    const stem = normalized.split("/").pop()?.replace(/\.md$/i, "") ?? "Untitled";
    demoFiles[normalized] = initialContent ?? `# ${stem}\n\n`;
    return normalized;
  }
  return invoke<string>("create_note", { vaultPath, relPath, initialContent });
}

export async function createFolder(vaultPath: string, relPath: string): Promise<string> {
  if (!isTauriRuntime()) {
    return relPath;
  }
  return invoke<string>("create_folder", { vaultPath, relPath });
}

export async function renameEntry(
  vaultPath: string,
  oldRelPath: string,
  newRelPath: string,
): Promise<string> {
  if (!isTauriRuntime()) {
    if (oldRelPath in demoFiles) {
      demoFiles[newRelPath] = demoFiles[oldRelPath];
      delete demoFiles[oldRelPath];
    }
    return newRelPath;
  }
  return invoke<string>("rename_entry", { vaultPath, oldRelPath, newRelPath });
}

export async function deleteEntry(vaultPath: string, relPath: string): Promise<void> {
  if (!isTauriRuntime()) {
    delete demoFiles[relPath];
    return;
  }
  return invoke<void>("delete_entry", { vaultPath, relPath });
}

export async function searchVault(
  vaultPath: string,
  query: string,
  caseSensitive = false,
): Promise<SearchMatch[]> {
  if (!isTauriRuntime()) {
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
  return invoke<SearchMatch[]>("search_vault", { vaultPath, query, caseSensitive });
}

export async function gitStatus(vaultPath: string): Promise<GitStatus> {
  if (!isTauriRuntime()) {
    return {
      gitAvailable: true,
      isRepo: true,
      branch: "main",
      remoteUrl: "git@github.com:user/vault-demo.git",
      ahead: 0,
      behind: 0,
      changedFiles: [],
      conflictedFiles: [],
      isRebasing: false,
      lastCommit: "a1b2c3d demo commit (just now)",
    };
  }
  return invoke<GitStatus>("git_status", { vaultPath });
}

export async function gitInit(
  vaultPath: string,
  remoteUrl?: string,
): Promise<GitStatus> {
  if (!isTauriRuntime()) return gitStatus(vaultPath);
  return invoke<GitStatus>("git_init", { vaultPath, remoteUrl: remoteUrl ?? null });
}

export async function gitSetRemote(
  vaultPath: string,
  remoteUrl: string,
): Promise<GitStatus> {
  if (!isTauriRuntime()) return gitStatus(vaultPath);
  return invoke<GitStatus>("git_set_remote", { vaultPath, remoteUrl });
}

export async function gitSync(
  vaultPath: string,
  commitMessage?: string,
): Promise<GitSyncResult> {
  if (!isTauriRuntime()) {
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
  return invoke<GitSyncResult>("git_sync", {
    vaultPath,
    commitMessage: commitMessage ?? null,
  });
}

export async function gitAbortRebase(vaultPath: string): Promise<GitStatus> {
  if (!isTauriRuntime()) return gitStatus(vaultPath);
  return invoke<GitStatus>("git_abort_rebase", { vaultPath });
}

export async function gitContinueRebase(vaultPath: string): Promise<GitStatus> {
  if (!isTauriRuntime()) return gitStatus(vaultPath);
  return invoke<GitStatus>("git_continue_rebase", { vaultPath });
}

export async function gitRecentCommits(
  vaultPath: string,
  limit = 12,
): Promise<GitCommitInfo[]> {
  if (!isTauriRuntime()) {
    return [{ hash: "a1b2c3d", date: "just now", message: "vault sync: demo" }];
  }
  return invoke<GitCommitInfo[]>("git_recent_commits", { vaultPath, limit });
}

// --- App Lock / Security ---

export async function getLockStatus(): Promise<LockStatus> {
  if (!isTauriRuntime()) {
    return { enabled: false, autoLockMinutes: 0 };
  }
  return invoke<LockStatus>("get_lock_status");
}

export async function setAppPassword(
  newPassword: string,
  currentPassword?: string,
  autoLockMinutes?: number,
): Promise<LockStatus> {
  if (!isTauriRuntime()) {
    return { enabled: true, autoLockMinutes: autoLockMinutes ?? 0 };
  }
  return invoke<LockStatus>("set_app_password", {
    currentPassword: currentPassword ?? null,
    newPassword,
    autoLockMinutes: autoLockMinutes ?? null,
  });
}

export async function verifyAppPassword(password: string): Promise<boolean> {
  if (!isTauriRuntime()) {
    return true;
  }
  return invoke<boolean>("verify_app_password", { password });
}

export async function disableAppPassword(
  currentPassword: string,
): Promise<LockStatus> {
  if (!isTauriRuntime()) {
    return { enabled: false, autoLockMinutes: 0 };
  }
  return invoke<LockStatus>("disable_app_password", { currentPassword });
}

export async function setAutoLockMinutes(minutes: number): Promise<LockStatus> {
  if (!isTauriRuntime()) {
    return { enabled: true, autoLockMinutes: minutes };
  }
  return invoke<LockStatus>("set_auto_lock_minutes", { minutes });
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
  if (!isTauriRuntime()) {
    return {
      path: destPath,
      fileCount: Object.keys(demoFiles).length,
      bytes: 1024,
      encrypted: Boolean(password),
    };
  }
  return invoke<BackupResult>("backup_vault", {
    vaultPath,
    destPath,
    password: password ?? null,
    includeGit,
  });
}

export async function inspectBackup(
  backupPath: string,
): Promise<BackupInspection> {
  return invoke<BackupInspection>("inspect_backup", { backupPath });
}

export async function restoreVault(
  backupPath: string,
  destVaultPath: string,
  password?: string,
): Promise<RestoreResult> {
  return invoke<RestoreResult>("restore_vault", {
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
  if (!isTauriRuntime()) {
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
  return invoke<BacklinkMatch[]>("find_backlinks", {
    vaultPath,
    targetRelPath,
  });
}

// --- Hidden Encrypted Secret Notes ---

let demoSecretNotes: SecretNote[] | null = null;
let demoSecretPassword: string | null = null;

export async function hasSecretVault(vaultPath: string): Promise<boolean> {
  if (!isTauriRuntime()) {
    return demoSecretNotes !== null;
  }
  return invoke<boolean>("has_secret_vault", { vaultPath });
}

export async function unlockSecretNotes(
  vaultPath: string,
  password: string,
): Promise<SecretNote[]> {
  if (!isTauriRuntime()) {
    if (demoSecretPassword !== password || !demoSecretNotes) {
      throw new Error("Incorrect password for hidden notes.");
    }
    return demoSecretNotes;
  }
  return invoke<SecretNote[]>("unlock_secret_notes", { vaultPath, password });
}

export async function saveSecretNotes(
  vaultPath: string,
  password: string,
  notes: SecretNote[],
): Promise<void> {
  if (!isTauriRuntime()) {
    demoSecretPassword = password;
    demoSecretNotes = notes;
    return;
  }
  return invoke<void>("save_secret_notes", { vaultPath, password, notes });
}

export async function changeSecretVaultPassword(
  vaultPath: string,
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  if (!isTauriRuntime()) {
    if (demoSecretPassword !== currentPassword) {
      throw new Error("Incorrect password for hidden notes.");
    }
    demoSecretPassword = newPassword;
    return;
  }
  return invoke<void>("change_secret_vault_password", {
    vaultPath,
    currentPassword,
    newPassword,
  });
}
