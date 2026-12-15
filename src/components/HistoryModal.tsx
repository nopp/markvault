import { useEffect, useState } from "react";
import {
  FileCode2,
  GitCommit,
  History,
  Loader2,
  RotateCcw,
  X,
} from "lucide-react";
import type { GitCommitInfo, GitFileDiff } from "../types";
import { gitFileDiff, gitFileHistory } from "../lib/api";
import { stripMarkdownExt } from "../lib/wikilinks";

interface HistoryModalProps {
  open: boolean;
  vaultPath: string;
  filePath: string | null;
  onClose: () => void;
  onRestoreVersion: (content: string, commitHash: string) => Promise<void>;
}

export function HistoryModal({
  open,
  vaultPath,
  filePath,
  onClose,
  onRestoreVersion,
}: HistoryModalProps) {
  const [commits, setCommits] = useState<GitCommitInfo[]>([]);
  const [selectedHash, setSelectedHash] = useState<string | null>(null);
  const [diffData, setDiffData] = useState<GitFileDiff | null>(null);
  const [viewMode, setViewMode] = useState<"diff" | "snapshot">("diff");
  const [loadingList, setLoadingList] = useState(false);
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !filePath) return;
    let cancelled = false;
    setLoadingList(true);
    setError(null);
    setCommits([]);
    setSelectedHash(null);
    setDiffData(null);

    gitFileHistory(vaultPath, filePath, 40)
      .then((list) => {
        if (cancelled) return;
        setCommits(list);
        if (list.length > 0) {
          setSelectedHash(list[0].fullHash);
        }
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      })
      .finally(() => {
        if (!cancelled) setLoadingList(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, vaultPath, filePath]);

  useEffect(() => {
    if (!open || !filePath || !selectedHash) return;
    let cancelled = false;
    setLoadingDiff(true);
    setError(null);

    gitFileDiff(vaultPath, filePath, selectedHash)
      .then((res) => {
        if (!cancelled) setDiffData(res);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      })
      .finally(() => {
        if (!cancelled) setLoadingDiff(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, vaultPath, filePath, selectedHash]);

  if (!open || !filePath) return null;

  const selectedCommit = commits.find((c) => c.fullHash === selectedHash) ?? null;

  const handleRestore = async () => {
    if (!diffData || !selectedCommit || restoring) return;
    setRestoring(true);
    try {
      await onRestoreVersion(diffData.contentAtCommit, selectedCommit.hash);
      onClose();
    } catch (e) {
      setError(String(e));
    } finally {
      setRestoring(false);
    }
  };

  const diffLines = diffData ? diffData.diff.split("\n") : [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]"
      onMouseDown={onClose}
    >
      <div
        className="flex h-[82vh] max-h-[760px] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-[#34343d] bg-[#1a1a20] shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#2b2b33] bg-[#16161b] px-5 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <History className="h-4 w-4 shrink-0 text-orange-400" />
            <h2 className="truncate text-sm font-semibold text-zinc-100">
              History &amp; Diff — {stripMarkdownExt(filePath.split(/[/\\]/).pop() || filePath)}
            </h2>
            <span className="hidden truncate font-mono text-[11px] text-zinc-500 sm:inline">
              {filePath}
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

        {error && (
          <div className="border-b border-red-500/30 bg-red-500/10 px-5 py-2 text-xs text-red-200">
            {error}
          </div>
        )}

        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Left: Commit list */}
          <div className="flex w-72 shrink-0 flex-col border-r border-[#2b2b33] bg-[#15151a]">
            <div className="border-b border-[#24242c] px-3 py-2 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
              Commits ({commits.length})
            </div>

            <div className="flex-1 overflow-y-auto p-1.5">
              {loadingList ? (
                <div className="flex items-center justify-center gap-2 py-10 text-xs text-zinc-500">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Loading history...
                </div>
              ) : commits.length === 0 ? (
                <div className="px-3 py-8 text-center text-xs leading-relaxed text-zinc-500">
                  No Git commits found for this note yet. Run{" "}
                  <strong>Git Sync</strong> to record versions.
                </div>
              ) : (
                <div className="space-y-1">
                  {commits.map((c) => {
                    const active = c.fullHash === selectedHash;
                    return (
                      <button
                        key={c.fullHash}
                        type="button"
                        onClick={() => setSelectedHash(c.fullHash)}
                        className={`flex w-full cursor-pointer flex-col gap-1 rounded-lg px-2.5 py-2 text-left transition ${
                          active
                            ? "bg-orange-500/20 text-zinc-100 ring-1 ring-orange-500/35"
                            : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="inline-flex items-center gap-1 font-mono text-orange-400">
                            <GitCommit className="h-3 w-3" />
                            {c.hash}
                          </span>
                          <span className="truncate text-[10px] text-zinc-500">
                            {c.date}
                          </span>
                        </div>
                        <span className="line-clamp-2 text-xs font-medium">
                          {c.message}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Right: Visual Diff / Snapshot */}
          <div className="flex min-w-0 flex-1 flex-col bg-[#19191f]">
            {selectedCommit ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2b2b33] px-4 py-2.5">
                  <div className="flex items-center gap-1 rounded-md border border-[#2d2d34] bg-[#131317] p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setViewMode("diff")}
                      className={`cursor-pointer rounded px-2.5 py-1 transition ${
                        viewMode === "diff"
                          ? "bg-orange-600/30 text-orange-200"
                          : "text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      Visual Diff
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode("snapshot")}
                      className={`flex cursor-pointer items-center gap-1 rounded px-2.5 py-1 transition ${
                        viewMode === "snapshot"
                          ? "bg-orange-600/30 text-orange-200"
                          : "text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      <FileCode2 className="h-3 w-3" />
                      Snapshot
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={!diffData || loadingDiff || restoring}
                    onClick={() => void handleRestore()}
                    className="flex cursor-pointer items-center gap-1.5 rounded-lg bg-orange-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-orange-500 disabled:opacity-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    {restoring
                      ? "Restoring..."
                      : `Restore ${selectedCommit.hash}`}
                  </button>
                </div>

                <div className="flex-1 overflow-auto p-4 font-mono text-xs leading-relaxed">
                  {loadingDiff ? (
                    <div className="flex items-center justify-center gap-2 py-12 text-zinc-500">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Loading diff...
                    </div>
                  ) : viewMode === "diff" ? (
                    <div className="overflow-hidden rounded-lg border border-[#2c2c35] bg-[#121216]">
                      {diffLines.length === 0 ? (
                        <div className="p-4 text-zinc-500">
                          No line changes in this commit.
                        </div>
                      ) : (
                        diffLines.map((line, idx) => {
                          let rowClass = "text-zinc-300";
                          if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff --git") || line.startsWith("index ")) {
                            rowClass = "bg-white/[0.03] text-zinc-500";
                          } else if (line.startsWith("@@")) {
                            rowClass = "bg-sky-500/10 text-sky-300";
                          } else if (line.startsWith("+")) {
                            rowClass = "bg-emerald-500/15 text-emerald-200";
                          } else if (line.startsWith("-")) {
                            rowClass = "bg-red-500/15 text-red-200";
                          }
                          return (
                            <div
                              key={idx}
                              className={`whitespace-pre-wrap break-all px-3 py-0.5 ${rowClass}`}
                            >
                              {line || " "}
                            </div>
                          );
                        })
                      )}
                    </div>
                  ) : (
                    <pre className="whitespace-pre-wrap break-words rounded-lg border border-[#2c2c35] bg-[#121216] p-4 text-zinc-200">
                      {diffData?.contentAtCommit || "(Empty file at this commit)"}
                    </pre>
                  )}
                </div>
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center text-xs text-zinc-500">
                Select a commit to inspect its visual diff.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
