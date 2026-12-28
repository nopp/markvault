import { useEffect, useState } from "react";
import { FolderOpen, GitBranch, KeyRound, RefreshCw, X } from "lucide-react";
import type { VaultsState } from "../types";
import { gitCloneVault, pickVaultFolder } from "../lib/api";
import {
  deriveRepoFolderName,
  joinVaultDestination,
} from "../lib/vaultHelpers";
import { SshKeyPicker } from "./SshKeyPicker";

interface CloneVaultModalProps {
  open: boolean;
  onClose: () => void;
  onCloned: (nextState: VaultsState) => void;
}

export function CloneVaultModal({
  open,
  onClose,
  onCloned,
}: CloneVaultModalProps) {
  const [remoteUrl, setRemoteUrl] = useState("");
  const [parentDir, setParentDir] = useState("");
  const [folderName, setFolderName] = useState("");
  const [folderEdited, setFolderEdited] = useState(false);
  const [vaultName, setVaultName] = useState("");
  const [nameEdited, setNameEdited] = useState(false);
  const [sshKeyPath, setSshKeyPath] = useState<string | null>(null);
  const [cloning, setCloning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setRemoteUrl("");
      setParentDir("");
      setFolderName("");
      setFolderEdited(false);
      setVaultName("");
      setNameEdited(false);
      setSshKeyPath(null);
      setError(null);
      setCloning(false);
    }
  }, [open]);

  if (!open) return null;

  const handleUrlChange = (nextUrl: string) => {
    setRemoteUrl(nextUrl);
    const derived = deriveRepoFolderName(nextUrl);
    if (!folderEdited) {
      setFolderName(derived);
    }
    if (!nameEdited) {
      setVaultName(derived);
    }
  };

  const handlePickParent = async () => {
    const picked = await pickVaultFolder();
    if (picked) {
      setParentDir(picked);
    }
  };

  const destinationPath = joinVaultDestination(parentDir, folderName);

  const handleClone = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!remoteUrl.trim()) {
      setError("Enter a Git repository URL (SSH or HTTPS).");
      return;
    }
    if (!parentDir.trim()) {
      setError("Choose a parent folder where the vault will be cloned.");
      return;
    }
    if (!folderName.trim()) {
      setError("Enter a folder name for the cloned vault.");
      return;
    }

    setCloning(true);
    try {
      const nextState = await gitCloneVault(
        remoteUrl.trim(),
        destinationPath,
        vaultName.trim() || folderName.trim(),
        sshKeyPath,
      );
      onCloned(nextState);
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setCloning(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-[2px]"
      onMouseDown={() => {
        if (!cloning) onClose();
      }}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-xl border border-[#34343d] bg-[#1e1e24] shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#2c2c34] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <GitBranch className="h-4 w-4 text-orange-400" />
            <h2 className="text-sm font-semibold text-zinc-100">
              Clone Git Vault
            </h2>
          </div>
          <button
            type="button"
            disabled={cloning}
            onClick={onClose}
            className="cursor-pointer rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100 disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleClone(e)} className="space-y-4 p-5 text-xs">
          {error && (
            <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-red-200">
              {error}
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block font-medium text-zinc-300">
              Git Repository URL
            </label>
            <input
              autoFocus
              value={remoteUrl}
              onChange={(e) => handleUrlChange(e.target.value)}
              placeholder="git@github.com:org/work-notes.git"
              className="w-full rounded-lg border border-[#34343d] bg-[#141418] px-3 py-2 font-mono text-xs text-zinc-100 outline-none focus:border-orange-500"
            />
          </div>

          <div className="space-y-1.5">
            <label className="flex items-center gap-1.5 font-medium text-zinc-300">
              <KeyRound className="h-3.5 w-3.5 text-orange-400" />
              <span>SSH Key for this Vault</span>
            </label>
            <SshKeyPicker
              value={sshKeyPath}
              onChange={setSshKeyPath}
              remoteUrl={remoteUrl.trim() || null}
              disabled={cloning}
            />
            <p className="text-[11px] text-zinc-500">
              Used for cloning and saved exclusively for this vault&apos;s future
              Git syncs (<code className="text-zinc-400">IdentitiesOnly=yes</code>).
            </p>
          </div>

          <div className="space-y-1.5">
            <label className="block font-medium text-zinc-300">
              Parent Folder
            </label>
            <div className="flex gap-2">
              <input
                value={parentDir}
                onChange={(e) => setParentDir(e.target.value)}
                placeholder="/Users/you/Notes"
                className="min-w-0 flex-1 rounded-lg border border-[#34343d] bg-[#141418] px-3 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-orange-500"
              />
              <button
                type="button"
                disabled={cloning}
                onClick={() => void handlePickParent()}
                className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-[#383842] bg-[#24242b] px-3 py-1.5 text-xs text-zinc-200 hover:bg-[#2e2e37] disabled:opacity-50"
              >
                <FolderOpen className="h-3.5 w-3.5 text-orange-400" />
                Choose...
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="block font-medium text-zinc-300">
                Folder Name
              </label>
              <input
                value={folderName}
                onChange={(e) => {
                  setFolderEdited(true);
                  setFolderName(e.target.value);
                }}
                placeholder="work-notes"
                className="w-full rounded-lg border border-[#34343d] bg-[#141418] px-3 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-orange-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block font-medium text-zinc-300">
                Vault Display Name
              </label>
              <input
                value={vaultName}
                onChange={(e) => {
                  setNameEdited(true);
                  setVaultName(e.target.value);
                }}
                placeholder="Work Notes"
                className="w-full rounded-lg border border-[#34343d] bg-[#141418] px-3 py-1.5 text-xs text-zinc-100 outline-none focus:border-orange-500"
              />
            </div>
          </div>

          {parentDir.trim() && folderName.trim() && (
            <div className="rounded-lg border border-[#2c2c34] bg-[#141418] px-3 py-2 font-mono text-[11px] text-zinc-400">
              Destination:{" "}
              <span className="text-zinc-200">{destinationPath}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-[#2c2c34] pt-3">
            <button
              type="button"
              disabled={cloning}
              onClick={onClose}
              className="cursor-pointer rounded-lg border border-[#34343d] px-3.5 py-1.5 text-xs text-zinc-300 hover:bg-white/5 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={cloning}
              className="flex cursor-pointer items-center gap-1.5 rounded-lg bg-orange-600 px-4 py-1.5 text-xs font-medium text-white transition hover:bg-orange-500 disabled:opacity-50"
            >
              {cloning ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <GitBranch className="h-3.5 w-3.5" />
              )}
              {cloning ? "Cloning..." : "Clone & Open Vault"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
