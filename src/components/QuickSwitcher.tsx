import { useEffect, useMemo, useRef, useState } from "react";
import { FilePlus, FileText, Search } from "lucide-react";
import type { NoteIndexItem } from "../types";
import { fuzzyScore } from "../lib/wikilinks";

interface QuickSwitcherProps {
  open: boolean;
  notes: NoteIndexItem[];
  onClose: () => void;
  onSelectNote: (path: string) => void;
  onCreateNote: (name: string) => void;
}

export function QuickSwitcher({
  open,
  notes,
  onClose,
  onSelectNote,
  onCreateNote,
}: QuickSwitcherProps) {
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedIdx(0);
      window.setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  const items = useMemo(() => {
    const trimmed = query.trim();
    const matched = notes
      .map((note) => ({
        note,
        score: trimmed
          ? Math.max(fuzzyScore(trimmed, note.basename), fuzzyScore(trimmed, note.path))
          : 0,
      }))
      .filter((entry) => entry.score >= 0)
      .sort((a, b) => b.score - a.score || a.note.path.localeCompare(b.note.path))
      .slice(0, 20)
      .map((entry) => ({
        kind: "open" as const,
        note: entry.note,
      }));

    const hasExact =
      trimmed.length > 0 &&
      notes.some(
        (n) =>
          n.basename.toLowerCase() === trimmed.toLowerCase() ||
          n.path.toLowerCase() === trimmed.toLowerCase(),
      );

    if (trimmed && !hasExact) {
      return [...matched, { kind: "create" as const, name: trimmed }];
    }
    return matched;
  }, [notes, query]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  if (!open) return null;

  const activate = (idx: number) => {
    const item = items[idx];
    if (!item) return;
    onClose();
    if (item.kind === "open") {
      onSelectNote(item.note.path);
    } else {
      onCreateNote(item.name);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 pt-[14vh] backdrop-blur-[2px]"
      onMouseDown={onClose}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-xl border border-[#34343d] bg-[#1e1e24] shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-[#2c2c34] px-4 py-3">
          <Search className="h-4 w-4 text-orange-400" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setSelectedIdx((i) => Math.min(i + 1, Math.max(items.length - 1, 0)));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSelectedIdx((i) => Math.max(i - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                activate(selectedIdx);
              }
            }}
            placeholder="Find or create a note..."
            className="w-full bg-transparent text-sm text-zinc-100 outline-none placeholder:text-zinc-500"
          />
          <kbd className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400">
            ESC
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto p-1.5">
          {items.length === 0 ? (
            <div className="py-8 text-center text-xs text-zinc-500">
              No notes found. Type a name and press Enter to create one.
            </div>
          ) : (
            items.map((item, idx) => {
              const selected = idx === selectedIdx;
              if (item.kind === "open") {
                return (
                  <button
                    key={item.note.path}
                    type="button"
                    onMouseEnter={() => setSelectedIdx(idx)}
                    onClick={() => activate(idx)}
                    className={`flex w-full cursor-pointer items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition ${
                      selected
                        ? "bg-orange-600/25 text-white"
                        : "text-zinc-300 hover:bg-white/5"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <FileText className="h-3.5 w-3.5 shrink-0 text-orange-400" />
                      <span className="truncate font-medium">
                        {item.note.basename}
                      </span>
                    </span>
                    {item.note.folder && (
                      <span className="ml-3 shrink-0 text-xs text-zinc-500">
                        {item.note.folder}
                      </span>
                    )}
                  </button>
                );
              }

              return (
                <button
                  key={`create:${item.name}`}
                  type="button"
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => activate(idx)}
                  className={`flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition ${
                    selected
                      ? "bg-orange-600/25 text-white"
                      : "text-zinc-300 hover:bg-white/5"
                  }`}
                >
                  <FilePlus className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span>
                    Create note{" "}
                    <strong className="font-semibold text-emerald-300">
                      {item.name}
                    </strong>
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
