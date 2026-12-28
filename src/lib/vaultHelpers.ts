import type {
  SyncIntervalMinutes,
  VaultEntryInfo,
  VaultSettings,
} from "../types";

export function normalizeSyncInterval(value: unknown): SyncIntervalMinutes {
  const num = Number(value);
  if (num === 5 || num === 15 || num === 30 || num === 60) return num;
  if (num <= 10) return 5;
  if (num <= 22) return 15;
  if (num <= 45) return 30;
  return 60;
}

export function sshKeyShortName(keyPath: string | null | undefined): string | null {
  if (!keyPath) return null;
  const trimmed = keyPath.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(/[/\\]/).filter(Boolean);
  return parts[parts.length - 1] ?? trimmed;
}

export function deriveRepoFolderName(remoteUrl: string): string {
  const trimmed = remoteUrl.trim().replace(/[\\/]+$/, "");
  if (!trimmed) return "";
  const afterColon = trimmed.includes("://")
    ? trimmed
    : trimmed.split(":").pop() ?? trimmed;
  const lastSegment = afterColon.split(/[\\/]/).filter(Boolean).pop() ?? "";
  const withoutGit = lastSegment.replace(/\.git$/i, "");
  return withoutGit.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
}

export function joinVaultDestination(parentDir: string, folderName: string): string {
  const cleanParent = parentDir.trim().replace(/[\\/]+$/, "");
  const cleanFolder = folderName.trim().replace(/^[\\/]+|[\\/]+$/g, "");
  if (!cleanParent) return cleanFolder;
  if (!cleanFolder) return cleanParent;
  const sep = cleanParent.includes("\\") && !cleanParent.includes("/") ? "\\" : "/";
  return `${cleanParent}${sep}${cleanFolder}`;
}

export function resolveVaultSettings(
  vault: VaultEntryInfo | null | undefined,
  globalDefaults: VaultSettings,
): VaultSettings {
  if (!vault) return globalDefaults;
  return {
    autoSyncEnabled: vault.autoSyncEnabled ?? globalDefaults.autoSyncEnabled,
    autoSyncIntervalMinutes: normalizeSyncInterval(
      vault.autoSyncIntervalMinutes ?? globalDefaults.autoSyncIntervalMinutes,
    ),
    syncOnOpen: vault.syncOnOpen ?? globalDefaults.syncOnOpen,
  };
}
