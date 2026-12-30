import { useEffect, useMemo, useRef, useState } from "react";
import { Code2, FilePlus, Folder, FolderPlus, X } from "lucide-react";

interface CreateNoteFromTerminalModalProps {
  open: boolean;
  selection: string;
  folders: string[];
  defaultFolder: string;
  onClose: () => void;
  onCreate: (options: {
    title: string;
    folder: string;
    content: string;
    openAfter: boolean;
  }) => Promise<void>;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function suggestNoteTitleFromSelection(selection: string): string {
  const now = new Date();
  const stamp = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())} ${pad2(now.getHours())}-${pad2(now.getMinutes())}`;

  const firstLine = selection
    .split(/\r?\n/)
    .map((line) => line.replace(/^[\s$>#*\-\d.)]+/, "").trim())
    .find((line) => line.length >= 3);

  if (!firstLine) {
    return `Terminal Note ${stamp}`;
  }

  const sanitized = firstLine
    .replace(/[\\/:*?"<>|#[\]^`]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 56)
    .trim();

  return sanitized.length >= 3 ? sanitized : `Terminal Note ${stamp}`;
}

export function formatTerminalSelectionAsNote(
  title: string,
  text: string,
  wrapCodeBlock: boolean,
  codeLang: string,
): string {
  const trimmed = text.replace(/\s+$/, "");
  if (wrapCodeBlock) {
    const lang = codeLang.trim();
    return `# ${title}\n\n\`\`\`${lang}\n${trimmed}\n\`\`\`\n`;
  }
  return `# ${title}\n\n${trimmed}\n`;
}

export function CreateNoteFromTerminalModal({
  open,
  selection,
  folders,
  defaultFolder,
  onClose,
  onCreate,
}: CreateNoteFromTerminalModalProps) {
  const [title, setTitle] = useState("");
  const [folderMode, setFolderMode] = useState<"existing" | "custom">("existing");
  const [selectedFolder, setSelectedFolder] = useState(defaultFolder);
  const [customFolder, setCustomFolder] = useState("");
  const [wrapCodeBlock, setWrapCodeBlock] = useState(false);
  const [codeLang, setCodeLang] = useState("");
  const [bodyText, setBodyText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);

  const sortedFolders = useMemo(
    () => Array.from(new Set(folders)).sort((a, b) => a.localeCompare(b)),
    [folders],
  );

  useEffect(() => {
    if (!open) return;
    setTitle(suggestNoteTitleFromSelection(selection));
    setBodyText(selection.trimEnd());
    setFolderMode("existing");
    setSelectedFolder(
      defaultFolder && sortedFolders.includes(defaultFolder)
        ? defaultFolder
        : "",
    );
    setCustomFolder("");
    setWrapCodeBlock(false);
    setCodeLang("");
    setError(null);
    setBusy(false);

    requestAnimationFrame(() => {
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
    });
  }, [open, selection, defaultFolder, sortedFolders]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const resolvedFolder =
    folderMode === "custom"
      ? customFolder.trim().replace(/^\/+|\/+$/g, "")
      : selectedFolder;

  const safeTitle = title.trim() || suggestNoteTitleFromSelection(bodyText);
  const previewPath = resolvedFolder
    ? `${resolvedFolder}/${safeTitle}.md`
    : `${safeTitle}.md`;

  const handleSubmit = async (openAfter: boolean) => {
    if (!safeTitle) {
      setError("Please enter a note title.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const content = formatTerminalSelectionAsNote(
        safeTitle,
        bodyText,
        wrapCodeBlock,
        codeLang,
      );
      await onCreate({
        title: safeTitle,
        folder: resolvedFolder,
        content,
        openAfter,
      });
      onClose();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex w-full max-w-lg flex-col overflow-hidden rounded-xl border border-[#34343f] bg-[#1a1a20] text-zinc-100 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#2a2a33] bg-[#16161b] px-4 py-3">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <FilePlus className="h-4 w-4 text-orange-400" />
            <span>Create Note from Terminal Selection</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Form Body */}
        <div className="space-y-3.5 p-4 text-xs">
          {/* Title */}
          <div>
            <label className="mb-1 block font-medium text-zinc-300">
              Note Title
            </label>
            <input
              ref={titleInputRef}
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void handleSubmit(false);
                }
              }}
              placeholder="Note title..."
              className="w-full rounded-lg border border-[#32323c] bg-[#121216] px-3 py-2 text-xs text-zinc-100 outline-none focus:border-orange-500"
            />
          </div>

          {/* Folder selection */}
          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="flex items-center gap-1.5 font-medium text-zinc-300">
                <Folder className="h-3.5 w-3.5 text-orange-400" />
                <span>Destination Folder</span>
              </label>
              <button
                type="button"
                onClick={() =>
                  setFolderMode((m) => (m === "existing" ? "custom" : "existing"))
                }
                className="flex cursor-pointer items-center gap-1 text-[11px] text-orange-300 hover:text-orange-200"
              >
                <FolderPlus className="h-3 w-3" />
                <span>
                  {folderMode === "existing" ? "New folder" : "Choose existing"}
                </span>
              </button>
            </div>

            {folderMode === "existing" ? (
              <select
                value={selectedFolder}
                onChange={(e) => setSelectedFolder(e.target.value)}
                className="w-full cursor-pointer rounded-lg border border-[#32323c] bg-[#121216] px-3 py-2 text-xs text-zinc-100 outline-none focus:border-orange-500"
              >
                <option value="">Default (Vault Root)</option>
                {sortedFolders.map((folder) => (
                  <option key={folder} value={folder}>
                    {folder}/
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={customFolder}
                onChange={(e) => setCustomFolder(e.target.value)}
                placeholder="e.g. AI-Memory or Notes/Terminal"
                className="w-full rounded-lg border border-[#32323c] bg-[#121216] px-3 py-2 font-mono text-xs text-zinc-100 outline-none focus:border-orange-500"
              />
            )}
            <div className="mt-1 truncate font-mono text-[10.5px] text-zinc-500">
              Path: <span className="text-zinc-300">{previewPath}</span>
            </div>
          </div>

          {/* Code block toggle */}
          <div className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.07] bg-[#141419] px-3 py-2">
            <label className="flex cursor-pointer items-center gap-2 text-zinc-200">
              <input
                type="checkbox"
                checked={wrapCodeBlock}
                onChange={(e) => setWrapCodeBlock(e.target.checked)}
                className="h-3.5 w-3.5 cursor-pointer accent-orange-500"
              />
              <Code2 className="h-3.5 w-3.5 text-orange-400" />
              <span>Wrap selection in code block (```)</span>
            </label>
            {wrapCodeBlock && (
              <input
                type="text"
                value={codeLang}
                onChange={(e) => setCodeLang(e.target.value)}
                placeholder="lang (e.g. sh)"
                className="w-24 rounded border border-[#32323c] bg-[#101014] px-2 py-0.5 font-mono text-[11px] text-zinc-200 outline-none focus:border-orange-500"
              />
            )}
          </div>

          {/* Content preview/edit */}
          <div>
            <label className="mb-1 block font-medium text-zinc-300">
              Selected Content
            </label>
            <textarea
              rows={7}
              value={bodyText}
              onChange={(e) => setBodyText(e.target.value)}
              className="w-full resize-y rounded-lg border border-[#32323c] bg-[#121216] p-2.5 font-mono text-[11.5px] leading-relaxed text-zinc-200 outline-none focus:border-orange-500"
            />
          </div>

          {error && (
            <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-red-200">
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-[#2a2a33] bg-[#16161b] px-4 py-3 text-xs">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="cursor-pointer rounded-lg border border-[#34343e] bg-transparent px-3 py-1.5 text-zinc-300 hover:bg-white/5"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSubmit(false)}
            className="cursor-pointer rounded-lg border border-orange-500/40 bg-orange-600/20 px-3 py-1.5 font-medium text-orange-200 hover:bg-orange-600/30 disabled:opacity-50"
          >
            {busy ? "Creating..." : "Create Note"}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSubmit(true)}
            className="cursor-pointer rounded-lg bg-orange-600 px-3.5 py-1.5 font-medium text-white hover:bg-orange-500 disabled:opacity-50"
          >
            Create &amp; Open
          </button>
        </div>
      </div>
    </div>
  );
}
