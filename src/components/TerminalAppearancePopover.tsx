import { useMemo } from "react";
import { Minus, Plus, RotateCcw, Sparkles, Type } from "lucide-react";
import type {
  TerminalCursorStyle,
  TerminalCwdMode,
  TerminalSettings,
  TerminalThemeId,
} from "../types";
import {
  CURATED_TERMINAL_FONTS,
  DEFAULT_TERMINAL_SETTINGS,
  TERMINAL_THEMES,
} from "../lib/terminalThemes";

interface TerminalAppearancePopoverProps {
  settings: TerminalSettings;
  systemFonts: string[];
  vibrancySupported: boolean;
  onChange: (patch: Partial<TerminalSettings>) => void;
  onClose: () => void;
}

const OPACITY_PRESETS = [
  { label: "65%", value: 0.65 },
  { label: "80%", value: 0.8 },
  { label: "90%", value: 0.9 },
  { label: "100%", value: 1.0 },
];

export function TerminalAppearancePopover({
  settings,
  systemFonts,
  vibrancySupported,
  onChange,
  onClose,
}: TerminalAppearancePopoverProps) {
  const fontOptions = useMemo(() => {
    const merged = new Set<string>();
    if (settings.fontFamily.trim()) merged.add(settings.fontFamily.trim());
    for (const f of systemFonts) merged.add(f);
    for (const f of CURATED_TERMINAL_FONTS) merged.add(f);
    return Array.from(merged).sort((a, b) => a.localeCompare(b));
  }, [systemFonts, settings.fontFamily]);

  const opacityPct = Math.round(settings.opacity * 100);

  return (
    <div
      className="absolute top-11 right-2 z-50 w-80 rounded-xl border border-[#34343e] bg-[#18181d]/95 p-3.5 text-xs text-zinc-200 shadow-2xl backdrop-blur-xl"
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-1.5 font-medium text-zinc-100">
          <Sparkles className="h-3.5 w-3.5 text-orange-400" />
          <span>Terminal Appearance</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onChange(DEFAULT_TERMINAL_SETTINGS)}
            title="Reset terminal appearance to defaults"
            className="cursor-pointer rounded p-1 text-zinc-400 transition hover:bg-white/10 hover:text-zinc-100"
          >
            <RotateCcw className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded px-1.5 py-0.5 text-[11px] text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
          >
            Done
          </button>
        </div>
      </div>

      <div className="space-y-3.5">
        {/* Opacity / Transparency */}
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[11px] font-medium text-zinc-300">
              Background Opacity
            </span>
            <span className="font-mono text-[11px] text-orange-300">
              {opacityPct}%
            </span>
          </div>
          <input
            type="range"
            min={35}
            max={100}
            step={1}
            value={opacityPct}
            onChange={(e) =>
              onChange({ opacity: Number(e.target.value) / 100 })
            }
            className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-zinc-700 accent-orange-500"
          />
          <div className="mt-1.5 flex items-center gap-1">
            {OPACITY_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => onChange({ opacity: p.value })}
                className={`flex-1 cursor-pointer rounded border py-0.5 text-[10.5px] transition ${
                  Math.abs(settings.opacity - p.value) < 0.015
                    ? "border-orange-500/60 bg-orange-500/20 text-orange-200"
                    : "border-white/10 bg-white/[0.03] text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        {/* Native Window Vibrancy / Blur */}
        {vibrancySupported && (
          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-white/[0.07] bg-white/[0.025] px-2.5 py-2">
            <div>
              <div className="text-[11px] font-medium text-zinc-200">
                Window Blur (Vibrancy)
              </div>
              <div className="text-[10px] text-zinc-500">
                Native OS frosted glass when opacity &lt; 100%
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.vibrancy}
              onChange={(e) => onChange({ vibrancy: e.target.checked })}
              className="h-3.5 w-3.5 cursor-pointer accent-orange-500"
            />
          </label>
        )}

        {/* Font Family */}
        <div>
          <label className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-zinc-300">
            <Type className="h-3 w-3 text-zinc-400" />
            <span>Font Family</span>
            {systemFonts.length > 0 && (
              <span className="ml-auto text-[10px] text-zinc-500">
                {systemFonts.length} system fonts
              </span>
            )}
          </label>
          <select
            value={settings.fontFamily}
            onChange={(e) => onChange({ fontFamily: e.target.value })}
            className="w-full cursor-pointer rounded-lg border border-[#30303a] bg-[#121216] px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-orange-500"
          >
            {fontOptions.map((font) => (
              <option key={font} value={font}>
                {font}
              </option>
            ))}
          </select>
        </div>

        {/* Font Size & Line Height */}
        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <div className="mb-1 text-[11px] font-medium text-zinc-300">
              Font Size
            </div>
            <div className="flex items-center justify-between rounded-lg border border-[#30303a] bg-[#121216] px-1.5 py-1">
              <button
                type="button"
                onClick={() =>
                  onChange({ fontSize: Math.max(10, settings.fontSize - 0.5) })
                }
                className="cursor-pointer rounded p-0.5 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
              >
                <Minus className="h-3 w-3" />
              </button>
              <span className="font-mono text-[11px] text-zinc-100">
                {settings.fontSize.toFixed(1)}px
              </span>
              <button
                type="button"
                onClick={() =>
                  onChange({ fontSize: Math.min(28, settings.fontSize + 0.5) })
                }
                className="cursor-pointer rounded p-0.5 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>
          </div>

          <div>
            <div className="mb-1 text-[11px] font-medium text-zinc-300">
              Line Height
            </div>
            <div className="flex items-center justify-between rounded-lg border border-[#30303a] bg-[#121216] px-1.5 py-1">
              <button
                type="button"
                onClick={() =>
                  onChange({
                    lineHeight: Math.max(
                      1.0,
                      Number((settings.lineHeight - 0.05).toFixed(2)),
                    ),
                  })
                }
                className="cursor-pointer rounded p-0.5 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
              >
                <Minus className="h-3 w-3" />
              </button>
              <span className="font-mono text-[11px] text-zinc-100">
                {settings.lineHeight.toFixed(2)}
              </span>
              <button
                type="button"
                onClick={() =>
                  onChange({
                    lineHeight: Math.min(
                      2.0,
                      Number((settings.lineHeight + 0.05).toFixed(2)),
                    ),
                  })
                }
                className="cursor-pointer rounded p-0.5 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>
          </div>
        </div>

        {/* Color Theme */}
        <div>
          <div className="mb-1.5 text-[11px] font-medium text-zinc-300">
            Color Theme
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {(Object.keys(TERMINAL_THEMES) as TerminalThemeId[]).map((id) => {
              const preset = TERMINAL_THEMES[id];
              const active = settings.theme === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onChange({ theme: id })}
                  className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2 py-1.5 text-left text-[11px] transition ${
                    active
                      ? "border-orange-500/70 bg-orange-500/15 text-zinc-100"
                      : "border-white/10 bg-white/[0.02] text-zinc-400 hover:border-white/20 hover:text-zinc-200"
                  }`}
                >
                  <span
                    className="h-3.5 w-3.5 shrink-0 rounded-full border border-white/20"
                    style={{ backgroundColor: preset.baseHex }}
                  />
                  <span className="truncate">{preset.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Cursor & Start Directory */}
        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <div className="mb-1 text-[11px] font-medium text-zinc-300">
              Cursor
            </div>
            <div className="flex rounded-lg border border-[#30303a] bg-[#121216] p-0.5 text-[10.5px]">
              {(["bar", "block", "underline"] as TerminalCursorStyle[]).map(
                (style) => (
                  <button
                    key={style}
                    type="button"
                    onClick={() => onChange({ cursorStyle: style })}
                    className={`flex-1 cursor-pointer rounded py-0.5 capitalize transition ${
                      settings.cursorStyle === style
                        ? "bg-orange-500/30 text-orange-200"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {style === "underline" ? "Line" : style}
                  </button>
                ),
              )}
            </div>
          </div>

          <div>
            <div className="mb-1 text-[11px] font-medium text-zinc-300">
              Start Folder
            </div>
            <div className="flex rounded-lg border border-[#30303a] bg-[#121216] p-0.5 text-[10.5px]">
              {(["vault", "home"] as TerminalCwdMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => onChange({ defaultCwdMode: mode })}
                  className={`flex-1 cursor-pointer rounded py-0.5 capitalize transition ${
                    settings.defaultCwdMode === mode
                      ? "bg-orange-500/30 text-orange-200"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
