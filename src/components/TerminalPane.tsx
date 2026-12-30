import { useEffect, useRef } from "react";
import { Columns2, RotateCw, Rows2, X } from "lucide-react";
import type { TerminalSettings } from "../types";
import type { SplitDirection, TerminalLeafPane } from "../lib/terminalLayout";
import {
  attachTerminalSession,
  fitTerminalSession,
  focusTerminalSession,
  getOrCreateTerminalSession,
  getTerminalSelection,
  restartTerminalSession,
  type TerminalSessionCallbacks,
} from "../lib/terminalSessions";

interface TerminalPaneProps {
  pane: TerminalLeafPane;
  isActive: boolean;
  isTabVisible: boolean;
  showPaneHeader: boolean;
  vaultPath: string | null;
  settings: TerminalSettings;
  transparent: boolean;
  onFocus: (paneId: string) => void;
  onSplit: (paneId: string, direction: SplitDirection) => void;
  onClose: (paneId: string) => void;
  onTitleChange: (paneId: string, title: string) => void;
  onExit: (paneId: string, exitCode: number | null) => void;
  onRestarted: (paneId: string) => void;
  onContextMenu: (
    paneId: string,
    clientX: number,
    clientY: number,
    selection: string,
  ) => void;
  onAppShortcut: (e: KeyboardEvent) => boolean;
}

export function TerminalPane({
  pane,
  isActive,
  isTabVisible,
  showPaneHeader,
  vaultPath,
  settings,
  transparent,
  onFocus,
  onSplit,
  onClose,
  onTitleChange,
  onExit,
  onRestarted,
  onContextMenu,
  onAppShortcut,
}: TerminalPaneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const callbacksRef = useRef<TerminalSessionCallbacks>({
    onTitleChange,
    onExit,
    onAppShortcut,
  });
  callbacksRef.current = { onTitleChange, onExit, onAppShortcut };

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    getOrCreateTerminalSession(pane.paneId, {
      cwd: pane.cwd,
      shell: pane.shell,
      initialCommand: pane.initialCommand,
      vaultPath,
      settings,
      transparent,
      callbacks: {
        onTitleChange: (id, t) => callbacksRef.current.onTitleChange?.(id, t),
        onExit: (id, code) => callbacksRef.current.onExit?.(id, code),
        onAppShortcut: (e) => callbacksRef.current.onAppShortcut?.(e) ?? false,
      },
    });

    void attachTerminalSession(pane.paneId, container);

    let rafId = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        fitTerminalSession(pane.paneId);
      });
    });
    observer.observe(container);

    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
    };
    // We intentionally only re-run attach when paneId changes; settings updates
    // are pushed directly via applySettingsToAllTerminalSessions without remounting PTYs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane.paneId]);

  useEffect(() => {
    if (isTabVisible) {
      const raf = requestAnimationFrame(() => {
        fitTerminalSession(pane.paneId);
        if (isActive) {
          focusTerminalSession(pane.paneId);
        }
      });
      return () => cancelAnimationFrame(raf);
    }
  }, [isTabVisible, isActive, pane.paneId]);

  const handleRestart = () => {
    restartTerminalSession(
      pane.paneId,
      {
        cwd: pane.cwd,
        shell: pane.shell,
        vaultPath,
        settings,
        transparent,
        callbacks: {
          onTitleChange: (id, t) => callbacksRef.current.onTitleChange?.(id, t),
          onExit: (id, code) => callbacksRef.current.onExit?.(id, code),
          onAppShortcut: (e) => callbacksRef.current.onAppShortcut?.(e) ?? false,
        },
      },
      containerRef.current,
    );
    onRestarted(pane.paneId);
  };

  return (
    <div
      onMouseDown={() => onFocus(pane.paneId)}
      className={`group relative flex h-full w-full min-h-0 min-w-0 flex-col overflow-hidden transition-colors ${
        showPaneHeader
          ? isActive
            ? "ring-1 ring-inset ring-orange-500/40"
            : "ring-1 ring-inset ring-white/[0.06]"
          : ""
      }`}
    >
      {showPaneHeader && (
        <div
          className={`flex h-6 shrink-0 items-center justify-between gap-2 border-b px-2 text-[11px] select-none ${
            isActive
              ? "border-orange-500/25 bg-black/30 text-zinc-200"
              : "border-white/[0.06] bg-black/20 text-zinc-400"
          }`}
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                pane.exited
                  ? "bg-zinc-500"
                  : isActive
                    ? "bg-orange-400"
                    : "bg-emerald-500/60"
              }`}
            />
            <span className="truncate font-mono text-[10.5px]">
              {pane.title}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-0.5 opacity-70 transition group-hover:opacity-100">
            {pane.exited && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleRestart();
                }}
                title="Restart shell"
                className="cursor-pointer rounded p-0.5 text-orange-300 hover:bg-white/10"
              >
                <RotateCw className="h-3 w-3" />
              </button>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSplit(pane.paneId, "vertical");
              }}
              title="Split Right (Cmd+D)"
              className="cursor-pointer rounded p-0.5 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
            >
              <Columns2 className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSplit(pane.paneId, "horizontal");
              }}
              title="Split Down (Cmd+Shift+D)"
              className="cursor-pointer rounded p-0.5 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
            >
              <Rows2 className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onClose(pane.paneId);
              }}
              title="Close pane (Cmd+W)"
              className="cursor-pointer rounded p-0.5 text-zinc-400 hover:bg-red-500/20 hover:text-red-300"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}

      <div
        className="relative min-h-0 flex-1 overflow-hidden p-2"
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onFocus(pane.paneId);
          const selection = getTerminalSelection(pane.paneId);
          onContextMenu(pane.paneId, e.clientX, e.clientY, selection);
        }}
      >
        <div
          ref={containerRef}
          className="h-full w-full overflow-hidden"
        />

        {pane.exited && !showPaneHeader && (
          <div className="absolute right-3 bottom-3 flex items-center gap-2 rounded-lg border border-white/10 bg-[#18181c]/90 px-3 py-1.5 text-xs text-zinc-300 shadow-lg backdrop-blur-md">
            <span>Session ended</span>
            <button
              type="button"
              onClick={handleRestart}
              className="flex cursor-pointer items-center gap-1 rounded bg-orange-600/30 px-2 py-0.5 text-[11px] font-medium text-orange-200 hover:bg-orange-600/45"
            >
              <RotateCw className="h-3 w-3" />
              Restart
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
