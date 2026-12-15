import { useEffect, useRef, useState } from "react";
import { CaseSensitive, FileText, Loader2, Search, X } from "lucide-react";
import type { SearchMatch } from "../types";
import { searchVault } from "../lib/api";
import { stripMarkdownExt } from "../lib/wikilinks";

interface SearchPanelProps {
  vaultPath: string;
  focusToken: number;
  onOpenMatch: (path: string, lineNumber: number) => void;
}

export function SearchPanel({
  vaultPath,
  focusToken,
  onOpenMatch,
}: SearchPanelProps) {
  const [query, setQuery] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [results, setResults] = useState<SearchMatch[]>([]);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusToken]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const matches = await searchVault(vaultPath, trimmed, caseSensitive);
        if (!cancelled) {
          setResults(matches);
        }
      } catch {
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [vaultPath, query, caseSensitive]);

  // Group results by file path
  const grouped = results.reduce<Map<string, SearchMatch[]>>((acc, item) => {
    const list = acc.get(item.path) ?? [];
    list.push(item);
    acc.set(item.path, list);
    return acc;
  }, new Map());

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <div className="border-b border-[#25252b] p-2.5">
        <div className="flex items-center gap-1.5 rounded-lg border border-[#32323a] bg-[#111114] px-2 py-1.5 focus-within:border-orange-500">
          <Search className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search in vault..."
            className="min-w-0 flex-1 bg-transparent text-xs text-zinc-100 outline-none placeholder:text-zinc-500"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="cursor-pointer text-zinc-500 hover:text-zinc-200"
              title="Clear"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setCaseSensitive((v) => !v)}
            title="Match case"
            className={`cursor-pointer rounded p-0.5 transition ${
              caseSensitive
                ? "bg-orange-600/30 text-orange-300"
                : "text-zinc-500 hover:text-zinc-200"
            }`}
          >
            <CaseSensitive className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="mt-1.5 flex items-center justify-between text-[11px] text-zinc-500">
          <span>
            {loading ? (
              <span className="inline-flex items-center gap-1">
                <Loader2 className="h-3 w-3 animate-spin" /> Searching...
              </span>
            ) : query.trim() ? (
              `${results.length} match${results.length === 1 ? "" : "es"} in ${grouped.size} file${grouped.size === 1 ? "" : "s"}`
            ) : (
              "Type to search across all notes"
            )}
          </span>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2">
        {Array.from(grouped.entries()).map(([path, fileMatches]) => (
          <div key={path} className="mb-3">
            <div className="mb-1 flex items-center gap-1.5 px-1 text-xs font-medium text-zinc-300">
              <FileText className="h-3 w-3 shrink-0 text-orange-400" />
              <span className="truncate" title={path}>
                {stripMarkdownExt(fileMatches[0].name)}
              </span>
              <span className="ml-auto text-[10px] text-zinc-500">
                {fileMatches.length}
              </span>
            </div>

            <div className="space-y-1">
              {fileMatches.map((m, idx) => {
                const before = m.lineText.slice(0, m.matchStart);
                const hit = m.lineText.slice(m.matchStart, m.matchEnd);
                const after = m.lineText.slice(m.matchEnd);
                return (
                  <button
                    key={`${m.path}:${m.lineNumber}:${idx}`}
                    type="button"
                    onClick={() => onOpenMatch(m.path, m.lineNumber)}
                    className="block w-full cursor-pointer rounded-md bg-white/[0.02] px-2 py-1.5 text-left text-[11.5px] leading-snug text-zinc-400 transition hover:bg-orange-500/15 hover:text-zinc-200"
                  >
                    <span className="mr-1.5 font-mono text-[10px] text-zinc-600">
                      :{m.lineNumber}
                    </span>
                    <span className="break-all">
                      {before}
                      <mark className="rounded bg-orange-500/35 px-0.5 text-orange-100">
                        {hit}
                      </mark>
                      {after}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
