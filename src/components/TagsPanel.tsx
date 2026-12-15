import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, FileText, Hash, Search, X } from "lucide-react";
import type { TagSummary } from "../types";
import { listVaultTags } from "../lib/api";
import { stripMarkdownExt } from "../lib/wikilinks";

interface TagsPanelProps {
  vaultPath: string;
  refreshToken: number;
  onOpenNote: (path: string, lineNumber: number) => void;
}

export function TagsPanel({
  vaultPath,
  refreshToken,
  onOpenNote,
}: TagsPanelProps) {
  const [tags, setTags] = useState<TagSummary[]>([]);
  const [filter, setFilter] = useState("");
  const [expandedTag, setExpandedTag] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    listVaultTags(vaultPath)
      .then((res) => {
        if (!cancelled) setTags(res);
      })
      .catch(() => {
        if (!cancelled) setTags([]);
      });
    return () => {
      cancelled = true;
    };
  }, [vaultPath, refreshToken]);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase().replace(/^#/, "");
    if (!q) return tags;
    return tags.filter((t) => t.tag.includes(q));
  }, [tags, filter]);

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <div className="border-b border-[#25252b] p-2.5">
        <div className="flex items-center gap-1.5 rounded-lg border border-[#32323a] bg-[#111114] px-2 py-1.5 focus-within:border-orange-500">
          <Search className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter #tags..."
            className="min-w-0 flex-1 bg-transparent text-xs text-zinc-100 outline-none placeholder:text-zinc-500"
          />
          {filter && (
            <button
              type="button"
              onClick={() => setFilter("")}
              className="cursor-pointer text-zinc-500 hover:text-zinc-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <div className="mt-1.5 text-[11px] text-zinc-500">
          {filtered.length} tag{filtered.length === 1 ? "" : "s"} in vault
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2">
        {filtered.length === 0 ? (
          <div className="px-2 py-8 text-center text-xs leading-relaxed text-zinc-500">
            No tags found yet. Add{" "}
            <code className="rounded bg-zinc-800 px-1 py-0.5 text-orange-300">
              #project
            </code>{" "}
            or{" "}
            <code className="rounded bg-zinc-800 px-1 py-0.5 text-orange-300">
              #daily
            </code>{" "}
            to any note.
          </div>
        ) : (
          <div className="space-y-1">
            {filtered.map((item) => {
              const isOpen = expandedTag === item.tag;
              return (
                <div key={item.tag}>
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedTag((prev) =>
                        prev === item.tag ? null : item.tag,
                      )
                    }
                    className={`flex w-full cursor-pointer items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs transition ${
                      isOpen
                        ? "bg-orange-500/15 text-orange-200"
                        : "text-zinc-300 hover:bg-white/[0.05]"
                    }`}
                  >
                    {isOpen ? (
                      <ChevronDown className="h-3 w-3 shrink-0 text-zinc-500" />
                    ) : (
                      <ChevronRight className="h-3 w-3 shrink-0 text-zinc-500" />
                    )}
                    <Hash className="h-3 w-3 shrink-0 text-orange-400" />
                    <span className="min-w-0 flex-1 truncate font-medium">
                      {item.tag}
                    </span>
                    <span className="rounded bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                      {item.count}
                    </span>
                  </button>

                  {isOpen && (
                    <div className="mt-1 ml-4 space-y-0.5 border-l border-[#2c2c34] pl-2">
                      {item.files.map((f) => (
                        <button
                          key={`${item.tag}:${f.path}`}
                          type="button"
                          onClick={() => onOpenNote(f.path, f.lineNumber)}
                          className="flex w-full cursor-pointer items-center gap-1.5 rounded px-2 py-1 text-left text-[12px] text-zinc-400 transition hover:bg-white/[0.05] hover:text-zinc-100"
                          title={f.path}
                        >
                          <FileText className="h-3 w-3 shrink-0 text-orange-400/80" />
                          <span className="min-w-0 flex-1 truncate">
                            {stripMarkdownExt(f.name)}
                          </span>
                          <span className="font-mono text-[10px] text-zinc-600">
                            :{f.lineNumber}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
