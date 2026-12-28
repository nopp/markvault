import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FolderOpen,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import type { SshKeyCandidate, SshTestResult } from "../types";
import { gitTestSsh, listSshKeys, pickSshKeyFile } from "../lib/api";

interface SshKeyPickerProps {
  value: string | null;
  onChange: (nextPath: string | null) => void | Promise<void>;
  vaultPath?: string | null;
  remoteUrl?: string | null;
  disabled?: boolean;
  showTestButton?: boolean;
  compact?: boolean;
  knownKeys?: SshKeyCandidate[];
}

export function SshKeyPicker({
  value,
  onChange,
  vaultPath = null,
  remoteUrl = null,
  disabled = false,
  showTestButton = true,
  compact = false,
  knownKeys,
}: SshKeyPickerProps) {
  const [discoveredKeys, setDiscoveredKeys] = useState<SshKeyCandidate[]>(
    () => knownKeys ?? [],
  );
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<SshTestResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (knownKeys) {
      setDiscoveredKeys(knownKeys);
      return;
    }
    let cancelled = false;
    listSshKeys()
      .then((keys) => {
        if (!cancelled) setDiscoveredKeys(keys);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [knownKeys]);

  useEffect(() => {
    setTestResult(null);
    setError(null);
  }, [value, remoteUrl]);

  const normalizedValue = value?.trim() || "";
  const matchedCandidate = discoveredKeys.find(
    (k) => k.path === normalizedValue || k.displayPath === normalizedValue,
  );
  const selectValue = matchedCandidate
    ? matchedCandidate.path
    : normalizedValue;
  const isCustomPath = Boolean(normalizedValue) && !matchedCandidate;

  const handleSelectChange = async (next: string) => {
    setError(null);
    setTestResult(null);
    try {
      await onChange(next || null);
    } catch (e) {
      setError(String(e));
    }
  };

  const handleBrowse = async () => {
    setError(null);
    setTestResult(null);
    const picked = await pickSshKeyFile();
    if (!picked) return;
    try {
      await onChange(picked);
    } catch (e) {
      setError(String(e));
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setError(null);
    setTestResult(null);
    try {
      const res = await gitTestSsh(vaultPath, remoteUrl, value);
      setTestResult(res);
    } catch (e) {
      setError(String(e));
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className={compact ? "space-y-1.5" : "space-y-2"}>
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="relative min-w-0 flex-1">
          <KeyRound className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
          <select
            disabled={disabled}
            value={selectValue}
            onChange={(e) => void handleSelectChange(e.target.value)}
            className="w-full cursor-pointer truncate rounded-lg border border-[#32323a] bg-[#121216] py-1.5 pr-3 pl-8 text-xs text-zinc-100 outline-none focus:border-orange-500 disabled:opacity-50"
          >
            <option value="">System default (~/.ssh/config or ssh-agent)</option>
            {discoveredKeys.map((k) => {
              const labelParts = [k.name];
              if (k.comment) labelParts.push(`(${k.comment})`);
              else if (k.keyType) labelParts.push(`[${k.keyType}]`);
              if (!k.permissionsOk) labelParts.push("— chmod 600 needed");
              return (
                <option key={k.path} value={k.path}>
                  {labelParts.join(" ")}
                </option>
              );
            })}
            {isCustomPath && (
              <option value={normalizedValue}>Custom: {normalizedValue}</option>
            )}
          </select>
        </div>

        <button
          type="button"
          disabled={disabled}
          onClick={() => void handleBrowse()}
          title="Browse for any SSH private key file"
          className="flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-[#383842] bg-[#24242b] px-2.5 py-1.5 text-xs text-zinc-200 transition hover:bg-[#2e2e37] disabled:opacity-50"
        >
          <FolderOpen className="h-3.5 w-3.5 text-orange-400" />
          <span>Browse</span>
        </button>

        {normalizedValue && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => void handleSelectChange("")}
            title="Reset to system default SSH key"
            className="shrink-0 cursor-pointer rounded-lg border border-[#32323a] bg-[#1a1a20] p-1.5 text-zinc-400 transition hover:bg-white/10 hover:text-zinc-200 disabled:opacity-50"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}

        {showTestButton && (
          <button
            type="button"
            disabled={disabled || testing}
            onClick={() => void handleTest()}
            title="Test SSH key and remote connectivity"
            className="flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-[#383842] bg-[#24242b] px-2.5 py-1.5 text-xs text-zinc-200 transition hover:border-orange-500/50 hover:text-orange-200 disabled:opacity-50"
          >
            {testing ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin text-orange-400" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5 text-orange-400" />
            )}
            <span>{testing ? "Testing..." : "Test SSH"}</span>
          </button>
        )}
      </div>

      {matchedCandidate && !matchedCandidate.permissionsOk && (
        <div className="flex items-center gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>
            Key permissions are too open. Run{" "}
            <code className="font-mono">chmod 600 &apos;{matchedCandidate.displayPath}&apos;</code>
          </span>
        </div>
      )}

      {error && (
        <div className="rounded-md border border-red-500/40 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-200">
          {error}
        </div>
      )}

      {testResult && (
        <div
          className={`space-y-1 rounded-md border px-2.5 py-1.5 text-[11px] ${
            testResult.success
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
              : "border-red-500/40 bg-red-500/10 text-red-200"
          }`}
        >
          <div className="flex items-center gap-1.5 font-medium">
            {testResult.success ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
            ) : (
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-400" />
            )}
            <span>{testResult.message}</span>
          </div>
          {testResult.details && (
            <div className="break-words font-mono text-[10.5px] opacity-85">
              {testResult.details}
            </div>
          )}
          {testResult.permissionsWarning && (
            <div className="text-amber-300">{testResult.permissionsWarning}</div>
          )}
        </div>
      )}
    </div>
  );
}
