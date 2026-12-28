import {
  AlertTriangle,
  FolderOpen,
  GitBranch,
  KeyRound,
  Settings,
  Trash2,
  Upload,
} from "lucide-react";
import type { VaultEntryInfo } from "../types";
import { isTauriRuntime, isWebServerRuntime } from "../lib/api";
import { sshKeyShortName } from "../lib/vaultHelpers";

interface WelcomeScreenProps {
  onOpenVault: () => void;
  onCloneVault: () => void;
  onOpenRestore: () => void;
  onOpenSettings: () => void;
  vaults: VaultEntryInfo[];
  onSelectVault: (vaultId: string) => void;
  onRemoveVault: (vaultId: string) => void;
}

export function WelcomeScreen({
  onOpenVault,
  onCloneVault,
  onOpenRestore,
  onOpenSettings,
  vaults,
  onSelectVault,
  onRemoveVault,
}: WelcomeScreenProps) {
  const isTauri = isTauriRuntime();
  const isServer = isWebServerRuntime();

  return (
    <div className="flex h-full w-full items-center justify-center bg-[#18181b] p-6">
      <div className="w-full max-w-md rounded-2xl border border-[#2e2e36] bg-[#1e1e23] p-8 shadow-2xl">
        <div className="mb-6 flex items-center gap-3.5">
          <img
            src="/logo.png"
            alt="MarkVault"
            className="h-12 w-12 shrink-0 rounded-xl shadow-lg"
          />
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-semibold text-zinc-100">MarkVault</h1>
              <span className="rounded bg-orange-500/15 px-1.5 py-0.5 font-mono text-[11px] text-orange-300 ring-1 ring-orange-500/30">
                v{__APP_VERSION__}
              </span>
            </div>
            <p className="text-xs text-zinc-400">
              Markdown notes with native Git sync
            </p>
          </div>
        </div>

        <p className="mb-6 text-sm leading-relaxed text-zinc-400">
          Open one or more local folders as vaults. Your notes stay as plain{" "}
          <code className="rounded bg-zinc-800 px-1.5 py-0.5 text-xs text-orange-300">
            .md
          </code>{" "}
          files synced directly to your private Git repositories — each with its
          own SSH key if needed.
        </p>

        <div className="space-y-2">
          <button
            type="button"
            onClick={onOpenVault}
            className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-orange-600 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-orange-500"
          >
            <FolderOpen className="h-4 w-4" />
            {isTauri
              ? "Open Vault Folder"
              : isServer
                ? "Add Server Vault Path"
                : "Open Demo Vault"}
          </button>

          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={onCloneVault}
              className="flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[#34343d] bg-white/[0.03] px-2.5 py-2 text-xs font-medium text-zinc-300 transition hover:bg-white/[0.07]"
            >
              <GitBranch className="h-3.5 w-3.5 text-orange-400" />
              Clone Git
            </button>
            <button
              type="button"
              onClick={onOpenRestore}
              className="flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[#34343d] bg-white/[0.03] px-2.5 py-2 text-xs font-medium text-zinc-300 transition hover:bg-white/[0.07]"
            >
              <Upload className="h-3.5 w-3.5 text-orange-400" />
              Restore
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              className="flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[#34343d] bg-white/[0.03] px-2.5 py-2 text-xs font-medium text-zinc-300 transition hover:bg-white/[0.07]"
            >
              <Settings className="h-3.5 w-3.5 text-zinc-400" />
              Settings
            </button>
          </div>
        </div>

        {vaults.length > 0 && (
          <div className="mt-6 border-t border-[#2e2e36] pt-4">
            <div className="mb-2 text-xs font-medium uppercase tracking-wider text-zinc-500">
              Your Vaults
            </div>
            <div className="max-h-56 space-y-1 overflow-y-auto">
              {vaults.map((vault) => {
                const keyName = sshKeyShortName(vault.sshKeyPath);
                return (
                  <div
                    key={vault.id}
                    className="group flex items-center gap-2 rounded-lg px-2.5 py-2 transition hover:bg-white/5"
                  >
                    <button
                      type="button"
                      disabled={!vault.exists}
                      onClick={() => onSelectVault(vault.id)}
                      className="flex min-w-0 flex-1 cursor-pointer flex-col text-left disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <div className="flex items-center gap-1.5">
                        {!vault.exists && (
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                        )}
                        <span className="truncate text-sm font-medium text-zinc-200">
                          {vault.name}
                        </span>
                        {keyName && (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                            <KeyRound className="h-2.5 w-2.5 text-orange-400" />
                            {keyName}
                          </span>
                        )}
                      </div>
                      <span className="truncate text-xs text-zinc-500">
                        {vault.path}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onRemoveVault(vault.id)}
                      title="Remove from vault list (files on disk are untouched)"
                      className="shrink-0 cursor-pointer rounded p-1 text-zinc-500 opacity-0 transition hover:bg-white/10 hover:text-red-300 group-hover:opacity-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="mt-6 flex items-center gap-2 rounded-lg bg-white/[0.03] px-3 py-2 text-xs text-zinc-500">
          <KeyRound className="h-3.5 w-3.5 shrink-0 text-orange-400" />
          <span>
            Supports per-vault SSH keys &amp; local Git credentials — zero
            third-party cloud.
          </span>
        </div>
      </div>
    </div>
  );
}
