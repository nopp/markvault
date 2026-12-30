import { useRef } from "react";
import type { TerminalSettings } from "../types";
import type {
  SplitDirection,
  TerminalPaneNode,
} from "../lib/terminalLayout";
import { countPanes } from "../lib/terminalLayout";
import { TerminalPane } from "./TerminalPane";

interface TerminalSplitViewProps {
  node: TerminalPaneNode;
  activePaneId: string;
  isTabVisible: boolean;
  totalPanes?: number;
  vaultPath: string | null;
  settings: TerminalSettings;
  transparent: boolean;
  onFocusPane: (paneId: string) => void;
  onSplitPane: (paneId: string, direction: SplitDirection) => void;
  onClosePane: (paneId: string) => void;
  onResizeSplit: (splitId: string, ratio: number) => void;
  onPaneTitleChange: (paneId: string, title: string) => void;
  onPaneExit: (paneId: string, exitCode: number | null) => void;
  onPaneRestarted: (paneId: string) => void;
  onPaneContextMenu: (
    paneId: string,
    clientX: number,
    clientY: number,
    selection: string,
  ) => void;
  onAppShortcut: (e: KeyboardEvent) => boolean;
}

export function TerminalSplitView({
  node,
  activePaneId,
  isTabVisible,
  totalPanes,
  vaultPath,
  settings,
  transparent,
  onFocusPane,
  onSplitPane,
  onClosePane,
  onResizeSplit,
  onPaneTitleChange,
  onPaneExit,
  onPaneRestarted,
  onPaneContextMenu,
  onAppShortcut,
}: TerminalSplitViewProps) {
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const paneTotal = totalPanes ?? countPanes(node);

  if (node.type === "leaf") {
    return (
      <TerminalPane
        pane={node}
        isActive={node.paneId === activePaneId}
        isTabVisible={isTabVisible}
        showPaneHeader={paneTotal > 1}
        vaultPath={vaultPath}
        settings={settings}
        transparent={transparent}
        onFocus={onFocusPane}
        onSplit={onSplitPane}
        onClose={onClosePane}
        onTitleChange={onPaneTitleChange}
        onExit={onPaneExit}
        onRestarted={onPaneRestarted}
        onContextMenu={onPaneContextMenu}
        onAppShortcut={onAppShortcut}
      />
    );
  }

  const isVertical = node.direction === "vertical";

  const handleMouseDownDivider = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();

    const container = splitContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const totalSize = isVertical ? rect.width : rect.height;
    if (totalSize <= 0) return;

    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = isVertical ? "col-resize" : "row-resize";
    document.body.style.userSelect = "none";

    let rafId = 0;

    const onMove = (moveEvent: MouseEvent) => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        const offset = isVertical
          ? moveEvent.clientX - rect.left
          : moveEvent.clientY - rect.top;
        const nextRatio = offset / totalSize;
        onResizeSplit(node.id, nextRatio);
      });
    };

    const onUp = () => {
      cancelAnimationFrame(rafId);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  return (
    <div
      ref={splitContainerRef}
      className={`flex h-full w-full min-h-0 min-w-0 overflow-hidden ${
        isVertical ? "flex-row" : "flex-col"
      }`}
    >
      <div
        className="min-h-0 min-w-0 overflow-hidden"
        style={{
          flexBasis: `${node.ratio * 100}%`,
          flexGrow: 0,
          flexShrink: 0,
        }}
      >
        <TerminalSplitView
          node={node.first}
          activePaneId={activePaneId}
          isTabVisible={isTabVisible}
          totalPanes={paneTotal}
          vaultPath={vaultPath}
          settings={settings}
          transparent={transparent}
          onFocusPane={onFocusPane}
          onSplitPane={onSplitPane}
          onClosePane={onClosePane}
          onResizeSplit={onResizeSplit}
          onPaneTitleChange={onPaneTitleChange}
          onPaneExit={onPaneExit}
          onPaneRestarted={onPaneRestarted}
          onPaneContextMenu={onPaneContextMenu}
          onAppShortcut={onAppShortcut}
        />
      </div>

      {/* Draggable resize divider (double-click to reset 50/50) */}
      <div
        role="separator"
        aria-orientation={isVertical ? "vertical" : "horizontal"}
        title="Drag to resize · Double-click to reset 50/50"
        onMouseDown={handleMouseDownDivider}
        onDoubleClick={() => onResizeSplit(node.id, 0.5)}
        className={`group/div relative z-10 shrink-0 transition-colors ${
          isVertical
            ? "w-[3px] cursor-col-resize bg-white/[0.08] hover:bg-orange-500/70 active:bg-orange-500"
            : "h-[3px] cursor-row-resize bg-white/[0.08] hover:bg-orange-500/70 active:bg-orange-500"
        }`}
      >
        {/* Wider invisible hit area so grabbing the divider is effortless */}
        <div
          className={
            isVertical
              ? "absolute inset-y-0 -left-1.5 -right-1.5"
              : "absolute inset-x-0 -top-1.5 -bottom-1.5"
          }
        />
      </div>

      <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
        <TerminalSplitView
          node={node.second}
          activePaneId={activePaneId}
          isTabVisible={isTabVisible}
          totalPanes={paneTotal}
          vaultPath={vaultPath}
          settings={settings}
          transparent={transparent}
          onFocusPane={onFocusPane}
          onSplitPane={onSplitPane}
          onClosePane={onClosePane}
          onResizeSplit={onResizeSplit}
          onPaneTitleChange={onPaneTitleChange}
          onPaneExit={onPaneExit}
          onPaneRestarted={onPaneRestarted}
          onPaneContextMenu={onPaneContextMenu}
          onAppShortcut={onAppShortcut}
        />
      </div>
    </div>
  );
}
