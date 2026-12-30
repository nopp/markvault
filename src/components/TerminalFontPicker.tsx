import { useMemo, useState } from "react";
import { Check, ChevronDown, Search, Type } from "lucide-react";
import {
  buildTerminalFontStack,
  resolveAvailableTerminalFonts,
} from "../lib/terminalThemes";

interface TerminalFontPickerProps {
  value: string;
  systemFonts: string[];
  fontSize?: number;
  compact?: boolean;
  onChange: (fontFamily: string) => void;
}

export function TerminalFontPicker({
  value,
  systemFonts,
  fontSize = 13,
  compact = false,
  onChange,
}: TerminalFontPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const allFonts = useMemo(
    () => resolveAvailableTerminalFonts(systemFonts, value),
    [systemFonts, value],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allFonts;
    return allFonts.filter((f) => f.toLowerCase().includes(q));
  }, [allFonts, query]);

  const trimmedQuery = query.trim();
  const canUseCustomQuery =
    trimmedQuery.length > 0 &&
    !allFonts.some((f) => f.toLowerCase() === trimmedQuery.toLowerCase());

  const selectFont = (font: string) => {
    onChange(font);
    setOpen(false);
    setQuery("");
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px] font-medium text-zinc-300">
        <span className="flex items-center gap-1.5">
          <Type className="h-3 w-3 text-zinc-400" />
          <span>Font Family</span>
        </span>
        <span className="text-[10px] text-zinc-500">
          {allFonts.length} installed
        </span>
      </div>

      {/* Trigger button showing selected font in its own typeface */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-[#32323c] bg-[#121216] px-2.5 py-1.5 text-left text-xs text-zinc-100 transition hover:border-zinc-500 focus:border-orange-500 focus:outline-none"
      >
        <span
          className="truncate"
          style={{ fontFamily: buildTerminalFontStack(value) }}
        >
          {value}
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-zinc-400 transition-transform ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {/* Live visual preview of the chosen font */}
      {!compact && (
        <div
          className="truncate rounded-md border border-white/[0.06] bg-black/35 px-2.5 py-1.5 text-zinc-300"
          style={{
            fontFamily: buildTerminalFontStack(value),
            fontSize: `${Math.min(16, Math.max(11, fontSize))}px`,
          }}
        >
          $ git status — 0O 1lI =&gt; !=
        </div>
      )}

      {/* Searchable dropdown with live typeface preview per item */}
      {open && (
        <div className="rounded-lg border border-[#34343e] bg-[#111115] p-1.5 shadow-xl">
          <div className="mb-1.5 flex items-center gap-1.5 rounded-md border border-[#2a2a33] bg-[#18181f] px-2 py-1">
            <Search className="h-3 w-3 shrink-0 text-zinc-500" />
            <input
              autoFocus
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (filtered.length > 0) {
                    selectFont(filtered[0]);
                  } else if (trimmedQuery) {
                    selectFont(trimmedQuery);
                  }
                } else if (e.key === "Escape") {
                  setOpen(false);
                }
              }}
              placeholder="Search or type font name..."
              className="w-full bg-transparent text-[11px] text-zinc-100 placeholder-zinc-500 outline-none"
            />
          </div>

          <div className="max-h-44 space-y-0.5 overflow-y-auto pr-0.5">
            {filtered.map((font) => {
              const isSelected = font === value;
              return (
                <button
                  key={font}
                  type="button"
                  onClick={() => selectFont(font)}
                  className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition ${
                    isSelected
                      ? "bg-orange-500/20 text-orange-200"
                      : "text-zinc-300 hover:bg-white/[0.07] hover:text-white"
                  }`}
                >
                  <span
                    className="truncate"
                    style={{ fontFamily: buildTerminalFontStack(font) }}
                  >
                    {font}
                  </span>
                  {isSelected && (
                    <Check className="h-3.5 w-3.5 shrink-0 text-orange-400" />
                  )}
                </button>
              );
            })}

            {canUseCustomQuery && (
              <button
                type="button"
                onClick={() => selectFont(trimmedQuery)}
                className="flex w-full cursor-pointer items-center justify-between rounded-md border border-dashed border-orange-500/35 bg-orange-500/10 px-2 py-1.5 text-left text-[11px] text-orange-200 hover:bg-orange-500/20"
              >
                <span>Use custom font &quot;{trimmedQuery}&quot;</span>
              </button>
            )}

            {filtered.length === 0 && !canUseCustomQuery && (
              <div className="px-2 py-2 text-center text-[11px] text-zinc-500">
                No matching fonts
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
