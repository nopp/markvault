import type { ITheme } from "@xterm/xterm";
import type { TerminalSettings, TerminalThemeId } from "../types";

export interface TerminalThemePreset {
  id: TerminalThemeId;
  label: string;
  baseHex: string;
  chromeHex: string;
  theme: ITheme;
}

export const TERMINAL_THEMES: Record<TerminalThemeId, TerminalThemePreset> = {
  markvault: {
    id: "markvault",
    label: "MarkVault Dark",
    baseHex: "#141417",
    chromeHex: "#18181b",
    theme: {
      background: "#141417",
      foreground: "#e4e4e7",
      cursor: "#fb923c",
      cursorAccent: "#141417",
      selectionBackground: "rgba(249, 115, 22, 0.32)",
      selectionInactiveBackground: "rgba(249, 115, 22, 0.16)",
      black: "#27272a",
      red: "#f87171",
      green: "#4ade80",
      yellow: "#facc15",
      blue: "#60a5fa",
      magenta: "#c084fc",
      cyan: "#22d3ee",
      white: "#e4e4e7",
      brightBlack: "#71717a",
      brightRed: "#fca5a5",
      brightGreen: "#86efac",
      brightYellow: "#fde047",
      brightBlue: "#93c5fd",
      brightMagenta: "#d8b4fe",
      brightCyan: "#67e8f9",
      brightWhite: "#fafafa",
    },
  },
  ghostty: {
    id: "ghostty",
    label: "Carbon",
    baseHex: "#0f1014",
    chromeHex: "#14151a",
    theme: {
      background: "#0f1014",
      foreground: "#e6e8ef",
      cursor: "#f97316",
      cursorAccent: "#0f1014",
      selectionBackground: "rgba(249, 115, 22, 0.3)",
      black: "#1d1f27",
      red: "#ff6b6b",
      green: "#5af78e",
      yellow: "#f4f99d",
      blue: "#6cb6ff",
      magenta: "#d2a8ff",
      cyan: "#56d4dd",
      white: "#e6e8ef",
      brightBlack: "#636a7a",
      brightRed: "#ff8787",
      brightGreen: "#8affb0",
      brightYellow: "#fafca8",
      brightBlue: "#96d0ff",
      brightMagenta: "#e2c5ff",
      brightCyan: "#7ce8f0",
      brightWhite: "#ffffff",
    },
  },
  "tokyo-night": {
    id: "tokyo-night",
    label: "Tokyo Night",
    baseHex: "#1a1b26",
    chromeHex: "#16161e",
    theme: {
      background: "#1a1b26",
      foreground: "#c0caf5",
      cursor: "#c0caf5",
      cursorAccent: "#1a1b26",
      selectionBackground: "rgba(122, 162, 247, 0.28)",
      black: "#15161e",
      red: "#f7768e",
      green: "#9ece6a",
      yellow: "#e0af68",
      blue: "#7aa2f7",
      magenta: "#bb9af7",
      cyan: "#7dcfff",
      white: "#a9b1d6",
      brightBlack: "#414868",
      brightRed: "#f7768e",
      brightGreen: "#9ece6a",
      brightYellow: "#e0af68",
      brightBlue: "#7aa2f7",
      brightMagenta: "#bb9af7",
      brightCyan: "#7dcfff",
      brightWhite: "#c0caf5",
    },
  },
  "catppuccin-mocha": {
    id: "catppuccin-mocha",
    label: "Catppuccin Mocha",
    baseHex: "#1e1e2e",
    chromeHex: "#181825",
    theme: {
      background: "#1e1e2e",
      foreground: "#cdd6f4",
      cursor: "#f5e0dc",
      cursorAccent: "#1e1e2e",
      selectionBackground: "rgba(137, 180, 250, 0.28)",
      black: "#45475a",
      red: "#f38ba8",
      green: "#a6e3a1",
      yellow: "#f9e2af",
      blue: "#89b4fa",
      magenta: "#f5c2e7",
      cyan: "#94e2d5",
      white: "#bac2de",
      brightBlack: "#585b70",
      brightRed: "#f38ba8",
      brightGreen: "#a6e3a1",
      brightYellow: "#f9e2af",
      brightBlue: "#89b4fa",
      brightMagenta: "#f5c2e7",
      brightCyan: "#94e2d5",
      brightWhite: "#a6adc8",
    },
  },
  dracula: {
    id: "dracula",
    label: "Dracula",
    baseHex: "#1d1e2a",
    chromeHex: "#171822",
    theme: {
      background: "#1d1e2a",
      foreground: "#f8f8f2",
      cursor: "#f8f8f2",
      cursorAccent: "#1d1e2a",
      selectionBackground: "rgba(189, 147, 249, 0.3)",
      black: "#21222c",
      red: "#ff5555",
      green: "#50fa7b",
      yellow: "#f1fa8c",
      blue: "#bd93f9",
      magenta: "#ff79c6",
      cyan: "#8be9fd",
      white: "#f8f8f2",
      brightBlack: "#6272a4",
      brightRed: "#ff6e6e",
      brightGreen: "#69ff94",
      brightYellow: "#ffffa5",
      brightBlue: "#d6acff",
      brightMagenta: "#ff92df",
      brightCyan: "#a4ffff",
      brightWhite: "#ffffff",
    },
  },
};

export const FALLBACK_TERMINAL_FONTS = [
  "SF Mono",
  "Menlo",
  "Monaco",
  "Courier New",
  "Consolas",
  "monospace",
];

export const DEFAULT_TERMINAL_SETTINGS: TerminalSettings = {
  fontFamily: "SF Mono",
  fontSize: 13.5,
  lineHeight: 1.28,
  opacity: 0.88,
  vibrancy: true,
  theme: "markvault",
  cursorStyle: "bar",
  cursorBlink: true,
  scrollback: 5000,
  defaultCwdMode: "vault",
  defaultStartupView: "notes",
  customShell: "",
};

const STORAGE_TERMINAL_SETTINGS = "markvault:terminal:settings";

export function loadTerminalSettings(): TerminalSettings {
  try {
    const raw = localStorage.getItem(STORAGE_TERMINAL_SETTINGS);
    if (!raw) return DEFAULT_TERMINAL_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<TerminalSettings>;
    const themeId =
      parsed.theme && parsed.theme in TERMINAL_THEMES
        ? parsed.theme
        : DEFAULT_TERMINAL_SETTINGS.theme;
    return {
      fontFamily:
        typeof parsed.fontFamily === "string" && parsed.fontFamily.trim()
          ? parsed.fontFamily.trim()
          : DEFAULT_TERMINAL_SETTINGS.fontFamily,
      fontSize:
        typeof parsed.fontSize === "number" && Number.isFinite(parsed.fontSize)
          ? Math.min(28, Math.max(10, parsed.fontSize))
          : DEFAULT_TERMINAL_SETTINGS.fontSize,
      lineHeight:
        typeof parsed.lineHeight === "number" && Number.isFinite(parsed.lineHeight)
          ? Math.min(2.0, Math.max(1.0, parsed.lineHeight))
          : DEFAULT_TERMINAL_SETTINGS.lineHeight,
      opacity:
        typeof parsed.opacity === "number" && Number.isFinite(parsed.opacity)
          ? Math.min(1, Math.max(0.35, parsed.opacity))
          : DEFAULT_TERMINAL_SETTINGS.opacity,
      vibrancy:
        typeof parsed.vibrancy === "boolean"
          ? parsed.vibrancy
          : DEFAULT_TERMINAL_SETTINGS.vibrancy,
      theme: themeId,
      cursorStyle:
        parsed.cursorStyle === "block" ||
        parsed.cursorStyle === "bar" ||
        parsed.cursorStyle === "underline"
          ? parsed.cursorStyle
          : DEFAULT_TERMINAL_SETTINGS.cursorStyle,
      cursorBlink:
        typeof parsed.cursorBlink === "boolean"
          ? parsed.cursorBlink
          : DEFAULT_TERMINAL_SETTINGS.cursorBlink,
      scrollback:
        typeof parsed.scrollback === "number" && Number.isFinite(parsed.scrollback)
          ? Math.min(50000, Math.max(500, Math.round(parsed.scrollback)))
          : DEFAULT_TERMINAL_SETTINGS.scrollback,
      defaultCwdMode:
        parsed.defaultCwdMode === "home" || parsed.defaultCwdMode === "vault"
          ? parsed.defaultCwdMode
          : DEFAULT_TERMINAL_SETTINGS.defaultCwdMode,
      defaultStartupView:
        parsed.defaultStartupView === "notes" ||
        parsed.defaultStartupView === "terminal" ||
        parsed.defaultStartupView === "split"
          ? parsed.defaultStartupView
          : DEFAULT_TERMINAL_SETTINGS.defaultStartupView,
      customShell:
        typeof parsed.customShell === "string" ? parsed.customShell : "",
    };
  } catch {
    return DEFAULT_TERMINAL_SETTINGS;
  }
}

export function saveTerminalSettings(settings: TerminalSettings): void {
  try {
    localStorage.setItem(STORAGE_TERMINAL_SETTINGS, JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
}

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "").trim();
  const clamped = Math.min(1, Math.max(0, alpha));
  if (clean.length !== 6) {
    return `rgba(20, 20, 23, ${clamped})`;
  }
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${clamped})`;
}

export function buildTerminalFontStack(primaryFont: string): string {
  const cleaned = primaryFont.trim().replace(/^["']|["']$/g, "");
  const fallback = "ui-monospace, Menlo, Consolas, monospace";
  if (!cleaned) return fallback;

  const lower = cleaned.toLowerCase();
  // On macOS WKWebView/Safari, Apple's SF Mono is only exposed via `ui-monospace`
  if (lower === "sf mono" || lower === "sfmono" || lower === "system monospace") {
    return `ui-monospace, "SFMono-Regular", "SF Mono", Menlo, monospace`;
  }
  if (lower === "monospace" || lower === "ui-monospace") {
    return cleaned;
  }
  return `"${cleaned}", ${fallback}`;
}

export function resolveAvailableTerminalFonts(
  systemFonts: string[],
  currentFont: string,
): string[] {
  const source =
    systemFonts.length > 0 ? systemFonts : FALLBACK_TERMINAL_FONTS;
  const set = new Set<string>(source);
  const trimmed = currentFont.trim();
  if (trimmed) set.add(trimmed);
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

export function buildXtermTheme(
  themeId: TerminalThemeId,
  transparent: boolean,
): ITheme {
  const preset = TERMINAL_THEMES[themeId] ?? TERMINAL_THEMES.markvault;
  return {
    ...preset.theme,
    background: transparent ? "rgba(0, 0, 0, 0)" : preset.baseHex,
  };
}
