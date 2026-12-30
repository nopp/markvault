import {
  Archive,
  EyeOff,
  Files,
  Hash,
  Lock,
  PanelLeft,
  Plug,
  Search,
  Settings,
} from "lucide-react";
import type { LockStatus, McpStatus, WorkspaceView } from "../types";
import type { SettingsTab } from "./SettingsModal";

interface ActivityRailProps {
  workspaceView: WorkspaceView;
  sidebarOpen: boolean;
  sidebarTab: "files" | "search" | "tags";
  mcpStatus: McpStatus | null;
  lockStatus: LockStatus;
  translucent?: boolean;
  onToggleSidebar: () => void;
  onSelectSidebarTab: (tab: "files" | "search" | "tags") => void;
  onOpenSecretNotes: () => void;
  onOpenSettings: (tab?: SettingsTab) => void;
  onLockNow: () => void;
}

export function ActivityRail({
  workspaceView,
  sidebarOpen,
  sidebarTab,
  mcpStatus,
  lockStatus,
  translucent = false,
  onToggleSidebar,
  onSelectSidebarTab,
  onOpenSecretNotes,
  onOpenSettings,
  onLockNow,
}: ActivityRailProps) {
  const showNotesNav = workspaceView !== "terminal";

  return (
    <nav
      aria-label="Workspace navigation"
      className={`flex w-11 shrink-0 flex-col items-center justify-between border-r py-2 select-none ${
        translucent
          ? "border-white/[0.07] bg-black/25 backdrop-blur-md"
          : "border-white/[0.06] bg-[#131316]"
      }`}
    >
      {/* Top: Notes sidebar controls (hidden in pure Terminal mode for zen focus) */}
      <div className="flex flex-col items-center gap-1">
        {showNotesNav && (
          <>
            <button
              type="button"
              onClick={onToggleSidebar}
              title={
                sidebarOpen
                  ? "Collapse sidebar (Cmd/Ctrl+Shift+B)"
                  : "Expand sidebar (Cmd/Ctrl+Shift+B)"
              }
              className={`flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg transition ${
                sidebarOpen
                  ? "text-zinc-200 hover:bg-white/[0.08]"
                  : "text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-200"
              }`}
            >
              <PanelLeft className="h-4 w-4" />
            </button>

            <div className="my-1 h-px w-5 bg-white/[0.07]" />

            <button
              type="button"
              onClick={() => onSelectSidebarTab("files")}
              title="Vault Files"
              className={`relative flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg transition ${
                sidebarOpen && sidebarTab === "files"
                  ? "bg-white/[0.09] text-zinc-100"
                  : "text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-200"
              }`}
            >
              {sidebarOpen && sidebarTab === "files" && (
                <span className="absolute -left-1.5 h-4 w-[2.5px] rounded-r-full bg-orange-500" />
              )}
              <Files className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => onSelectSidebarTab("search")}
              title="Search Vault (Cmd/Ctrl+Shift+F)"
              className={`relative flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg transition ${
                sidebarOpen && sidebarTab === "search"
                  ? "bg-white/[0.09] text-zinc-100"
                  : "text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-200"
              }`}
            >
              {sidebarOpen && sidebarTab === "search" && (
                <span className="absolute -left-1.5 h-4 w-[2.5px] rounded-r-full bg-orange-500" />
              )}
              <Search className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => onSelectSidebarTab("tags")}
              title="Tags Explorer"
              className={`relative flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg transition ${
                sidebarOpen && sidebarTab === "tags"
                  ? "bg-white/[0.09] text-zinc-100"
                  : "text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-200"
              }`}
            >
              {sidebarOpen && sidebarTab === "tags" && (
                <span className="absolute -left-1.5 h-4 w-[2.5px] rounded-r-full bg-orange-500" />
              )}
              <Hash className="h-4 w-4" />
            </button>
          </>
        )}
      </div>

      {/* Bottom: Global utilities (always one click away, zero duplication) */}
      <div className="flex flex-col items-center gap-1">
        <button
          type="button"
          onClick={onOpenSecretNotes}
          title="Hidden Encrypted Notes (Cmd/Ctrl+Shift+H)"
          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-zinc-500 transition hover:bg-white/[0.07] hover:text-orange-300"
        >
          <EyeOff className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={() => onOpenSettings("mcp")}
          title={
            mcpStatus?.running
              ? `MCP Server active (${mcpStatus.allowWrite ? "Read & Write, no delete" : "Read-Only"}) · ${mcpStatus.endpoint}`
              : "MCP Server (AI Memory)"
          }
          className={`relative flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg transition ${
            mcpStatus?.running
              ? "text-emerald-400 hover:bg-white/[0.07]"
              : "text-zinc-500 hover:bg-white/[0.07] hover:text-zinc-200"
          }`}
        >
          <Plug className="h-4 w-4" />
          {mcpStatus?.running && (
            <span className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-emerald-400 ring-2 ring-[#131316]" />
          )}
        </button>

        <button
          type="button"
          onClick={() => onOpenSettings("backup")}
          title="Backup & Restore"
          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-zinc-500 transition hover:bg-white/[0.07] hover:text-zinc-200"
        >
          <Archive className="h-4 w-4" />
        </button>

        {lockStatus.enabled && (
          <button
            type="button"
            onClick={onLockNow}
            title="Lock MarkVault (Cmd/Ctrl+L)"
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-zinc-500 transition hover:bg-white/[0.07] hover:text-orange-300"
          >
            <Lock className="h-4 w-4" />
          </button>
        )}

        <button
          type="button"
          onClick={() => onOpenSettings()}
          title="Settings (Cmd/Ctrl+,)"
          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-zinc-500 transition hover:bg-white/[0.07] hover:text-zinc-100"
        >
          <Settings className="h-4 w-4" />
        </button>
      </div>
    </nav>
  );
}
