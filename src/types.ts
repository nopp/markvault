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
  fullHash: string;
  hash: string;
  date: string;
  message: string;
}

export interface GitFileDiff {
  commitHash: string;
  diff: string;
  contentAtCommit: string;
}

export interface GitStatus {
  gitAvailable: boolean;
  isRepo: boolean;
  branch: string;
  remoteUrl: string | null;
  sshKeyPath: string | null;
  ahead: number;
  behind: number;
  changedFiles: GitFileChange[];
  conflictedFiles: string[];
  isRebasing: boolean;
  lastCommit: string | null;
}

export interface SshKeyCandidate {
  name: string;
  path: string;
  displayPath: string;
  keyType: string | null;
  comment: string | null;
  permissionsOk: boolean;
}

export interface SshTestResult {
  success: boolean;
  message: string;
  details: string | null;
  permissionsWarning: string | null;
}

export interface VaultEntryInfo {
  id: string;
  name: string;
  path: string;
  exists: boolean;
  isGitRepo: boolean;
  remoteUrl: string | null;
  sshKeyPath: string | null;
  sshKeyExists: boolean;
  autoSyncEnabled: boolean | null;
  autoSyncIntervalMinutes: number | null;
  syncOnOpen: boolean | null;
  lastOpenedAt: string | null;
}

export interface VaultsState {
  activeVaultId: string | null;
  vaults: VaultEntryInfo[];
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

export type SyncIntervalMinutes = 5 | 15 | 30 | 60;

export interface VaultSettings {
  autoSyncEnabled: boolean;
  autoSyncIntervalMinutes: SyncIntervalMinutes;
  syncOnOpen: boolean;
}

export interface LockStatus {
  enabled: boolean;
  autoLockMinutes: number;
}

export interface BackupResult {
  path: string;
  fileCount: number;
  bytes: number;
  encrypted: boolean;
}

export interface BackupInspection {
  path: string;
  encrypted: boolean;
  format: "mvbackup" | "zip" | string;
  sizeBytes: number;
  fileCount: number | null;
}

export interface RestoreResult {
  destPath: string;
  fileCount: number;
  encrypted: boolean;
}

export interface SecretNote {
  id: string;
  title: string;
  content: string;
  updatedAt: string;
}

export interface BacklinkMatch {
  path: string;
  name: string;
  lineNumber: number;
  lineText: string;
}

export interface TagFileRef {
  path: string;
  name: string;
  lineNumber: number;
}

export interface TagSummary {
  tag: string;
  count: number;
  files: TagFileRef[];
}

export interface McpStatus {
  enabled: boolean;
  running: boolean;
  port: number;
  endpoint: string;
  requireAuth: boolean;
  authToken: string;
  allowWrite: boolean;
  allowedWriteFolders: string[];
  activeVaultPath: string | null;
  locked: boolean;
  executablePath: string;
  requestCount: number;
  lastRequestAt: string | null;
  lastMethod: string | null;
  lastError: string | null;
}

export interface McpVaultChangedEvent {
  action: string;
  path: string;
}

export interface McpAgentTargetStatus {
  id: string;
  name: string;
  mcpConfigPath: string;
  rulePath: string | null;
  detected: boolean;
  configured: boolean;
  ruleConfigured: boolean;
}

export interface McpAgentActionResult {
  target: string;
  message: string;
  updatedFiles: string[];
  targets: McpAgentTargetStatus[];
}

export type WorkspaceView = "notes" | "terminal" | "split";

export type TerminalThemeId =
  | "markvault"
  | "tokyo-night"
  | "catppuccin-mocha"
  | "dracula"
  | "ghostty";

export type TerminalCursorStyle = "block" | "bar" | "underline";

export type TerminalCwdMode = "vault" | "home";

export interface TerminalSettings {
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  opacity: number;
  vibrancy: boolean;
  theme: TerminalThemeId;
  cursorStyle: TerminalCursorStyle;
  cursorBlink: boolean;
  scrollback: number;
  defaultCwdMode: TerminalCwdMode;
  defaultStartupView: WorkspaceView;
  customShell: string;
}

export interface TerminalEnvironmentInfo {
  defaultShell: string;
  homeDir: string;
  vibrancySupported: boolean;
  platform: string;
}

export interface SpawnTerminalResult {
  sessionId: string;
  shell: string;
  cwd: string;
}

export interface TerminalDataEvent {
  sessionId: string;
  data: string;
}

export interface TerminalExitEvent {
  sessionId: string;
  exitCode: number | null;
}
