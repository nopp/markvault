export interface FileNode {
  name: string;
  path: string;
  isDir: boolean;
  children: FileNode[];
}

export interface NoteIndexItem {
  name: string;
  basename: string;
  path: string;
  folder: string;
}

export interface SearchMatch {
  path: string;
  name: string;
  lineNumber: number;
  lineText: string;
  matchStart: number;
  matchEnd: number;
}

export interface GitFileChange {
  path: string;
  status: "modified" | "added" | "deleted" | "untracked" | "renamed" | "conflicted" | string;
}

export interface GitCommitInfo {
  hash: string;
  date: string;
  message: string;
}

export interface GitStatus {
  gitAvailable: boolean;
  isRepo: boolean;
  branch: string;
  remoteUrl: string | null;
  ahead: number;
  behind: number;
  changedFiles: GitFileChange[];
  conflictedFiles: string[];
  isRebasing: boolean;
  lastCommit: string | null;
}

export interface GitSyncResult {
  success: boolean;
  summary: string;
  committed: boolean;
  pulled: boolean;
  pushed: boolean;
  hasConflicts: boolean;
  conflictedFiles: string[];
  logs: string[];
}

export type EditorMode = "live" | "source" | "reading";

export interface OpenTab {
  path: string;
  name: string;
  content: string;
  savedContent: string;
}

export interface VaultSettings {
  autoSyncEnabled: boolean;
  autoSyncIntervalMinutes: number;
  syncOnOpen: boolean;
}
