import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, FileText, Link2 } from "lucide-react";
import type { BacklinkMatch } from "../types";
import { findBacklinks, getDemoSnapshot, isTauriRuntime } from "../lib/api";
import { stripMarkdownExt } from "../lib/wikilinks";

interface BacklinksBarProps {
  vaultPath: string;
  activePath: string;
  refreshToken: number;
  onOpenBacklink: (path: string, lineNumber: number) => void;
}

export function BacklinksBar({
  vaultPath,
  activePath,
  refreshToken,
  onOpenBacklink,
}: BacklinksBarProps) {
  const isEditorPreview =
    !isTauriRuntime() &&
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("preview") === "editor";
  const [backlinks, setBacklinks] = useState<BacklinkMatch[]>(() =>
    isEditorPreview ? getDemoSnapshot().backlinks : [],
  );
  const [expanded, setExpanded] = useState(isEditorPreview);

  useEffect(() => {
    let cancelled = false;
    findBacklinks(vaultPath, activePath)
      .then((res) => {
        if (!cancelled) setBacklinks(res);
      })
      .catch(() => {
        if (!cancelled) setBacklinks([]);
      });
    return () => {
      cancelled = true;
    };
  }, [vaultPath, activePath, refreshToken]);

  if (backlinks.length === 0) return null;

  return (
    <div className="shrink-0 border-t border-[#2a2a30] bg-[#18181c]">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full cursor-pointer items-center gap-2 px-4 py-1.5 text-xs text-zinc-400 transition hover:bg-white/[0.03] hover:text-zinc-200"
      >
        {expanded ? (
          <ChevronDown className="h-3.5 w-3.5 text-zinc-500" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 text-zinc-500" />
        )}
        <Link2 className="h-3.5 w-3.5 text-orange-400" />
        <span className="font-medium">
          Backlinks ({backlinks.length})
        </span>
      </button>

      {expanded && (
        <div className="max-h-40 space-y-1 overflow-y-auto px-4 pb-2.5">
          {backlinks.map((bl, idx) => (
            <button
              key={`${bl.path}:${bl.lineNumber}:${idx}`}
              type="button"
              onClick={() => onOpenBacklink(bl.path, bl.lineNumber)}
              className="flex w-full cursor-pointer items-center gap-2 rounded-md bg-white/[0.02] px-2.5 py-1.5 text-left text-xs text-zinc-300 transition hover:bg-orange-500/15"
            >
              <FileText className="h-3.5 w-3.5 shrink-0 text-orange-400" />
              <span className="shrink-0 font-medium text-zinc-200">
                {stripMarkdownExt(bl.name)}
              </span>
              <span className="font-mono text-[10px] text-zinc-500">
                :{bl.lineNumber}
              </span>
              <span className="min-w-0 flex-1 truncate text-zinc-400">
                {bl.lineText}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
