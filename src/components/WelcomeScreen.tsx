import { FolderOpen, GitBranch, Settings, Upload } from "lucide-react";
import { isTauriRuntime } from "../lib/api";

interface WelcomeScreenProps {
  onOpenVault: () => void;
  onOpenRestore: () => void;
  onOpenSecurity: () => void;
  recentVaults: string[];
  onSelectRecent: (path: string) => void;
}

export function WelcomeScreen({
  onOpenVault,
  onOpenRestore,
  onOpenSecurity,
  recentVaults,
  onSelectRecent,
}: WelcomeScreenProps) {
  const isTauri = isTauriRuntime();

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
          Open any local folder as your vault. Your notes stay as plain{" "}
          <code className="rounded bg-zinc-800 px-1.5 py-0.5 text-xs text-orange-300">
            .md
          </code>{" "}
          files synced directly to your private Git repository.
        </p>

        <div className="space-y-2">
          <button
            type="button"
            onClick={onOpenVault}
            className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-orange-600 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-orange-500"
          >
            <FolderOpen className="h-4 w-4" />
            {isTauri ? "Open Vault Folder" : "Open Demo Vault"}
          </button>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onOpenRestore}
              className="flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[#34343d] bg-white/[0.03] px-3 py-2 text-xs font-medium text-zinc-300 transition hover:bg-white/[0.07]"
            >
              <Upload className="h-3.5 w-3.5 text-orange-400" />
              Restore Backup
            </button>
            <button
              type="button"
              onClick={onOpenSecurity}
              className="flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[#34343d] bg-white/[0.03] px-3 py-2 text-xs font-medium text-zinc-300 transition hover:bg-white/[0.07]"
            >
              <Settings className="h-3.5 w-3.5 text-zinc-400" />
              Settings
            </button>
          </div>
        </div>

        {recentVaults.length > 0 && (
          <div className="mt-6 border-t border-[#2e2e36] pt-4">
            <div className="mb-2 text-xs font-medium uppercase tracking-wider text-zinc-500">
              Recent Vaults
            </div>
            <div className="space-y-1">
              {recentVaults.map((vault) => {
                const label = vault.split(/[/\\]/).filter(Boolean).pop() || vault;
                return (
                  <button
                    key={vault}
                    type="button"
                    onClick={() => onSelectRecent(vault)}
                    className="flex w-full cursor-pointer flex-col rounded-lg px-3 py-2 text-left transition hover:bg-white/5"
                  >
                    <span className="text-sm font-medium text-zinc-200">
                      {label}
                    </span>
                    <span className="truncate text-xs text-zinc-500">
                      {vault}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="mt-6 flex items-center gap-2 rounded-lg bg-white/[0.03] px-3 py-2 text-xs text-zinc-500">
          <GitBranch className="h-3.5 w-3.5 shrink-0 text-orange-400" />
          <span>Uses your system SSH / Git credentials — zero third-party cloud.</span>
        </div>
      </div>
    </div>
  );
}
