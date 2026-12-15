import { useEffect, useMemo, useState } from "react";
import { FilePlus, FolderPlus, LayoutTemplate, Sparkles, X } from "lucide-react";
import type { NoteIndexItem } from "../types";
import { createNote, readNote } from "../lib/api";

export interface NoteTemplate {
  id: string;
  name: string;
  source: "builtin" | "vault";
  defaultPath: (dateStr: string) => string;
  body: string;
}

const BUILTIN_TEMPLATES: NoteTemplate[] = [
  {
    id: "builtin-daily",
    name: "Daily Note",
    source: "builtin",
    defaultPath: (date) => `Daily/${date}.md`,
    body: `# {{date}}

#daily

## Top Priorities
- [ ] 
- [ ] 
- [ ] 

## Notes & Log
- {{time}} — 

## End of Day Review
- What went well?
- What carries over to tomorrow?
`,
  },
  {
    id: "builtin-meeting",
    name: "Meeting Notes",
    source: "builtin",
    defaultPath: (date) => `Meetings/${date} - Meeting.md`,
    body: `# {{title}}

**Date:** {{date}} {{time}}  
**Tags:** #meeting

## Attendees
- 

## Agenda
- 

## Discussion Notes
- 

## Action Items
- [ ] 
`,
  },
  {
    id: "builtin-project",
    name: "Project Spec",
    source: "builtin",
    defaultPath: () => "Projects/New Project.md",
    body: `# {{title}}

**Created:** {{date}}  
**Tags:** #project

## Goal
> Briefly describe the problem and desired outcome.

## Scope
- [ ] Milestone 1
- [ ] Milestone 2

## Links & References
- Related: [[Welcome]]
`,
  },
  {
    id: "builtin-adr",
    name: "Decision Record (ADR)",
    source: "builtin",
    defaultPath: (date) => `Decisions/${date} - ADR.md`,
    body: `# {{title}}

**Date:** {{date}}  
**Status:** Proposed  
**Tags:** #architecture #decision

## Context
What is the problem or constraint motivating this decision?

## Decision
What did we decide to do?

## Consequences
- **Pros:** 
- **Cons / Trade-offs:** 
`,
  },
];

export function expandTemplateVariables(raw: string, title: string): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  const hh = String(now.getHours()).padStart(2, "0");
  const min = String(now.getMinutes()).padStart(2, "0");

  const date = `${yyyy}-${mm}-${dd}`;
  const time = `${hh}:${min}`;
  const datetime = `${date} ${time}`;

  return raw
    .replace(/\{\{\s*title\s*\}\}/gi, title)
    .replace(/\{\{\s*date\s*\}\}/gi, date)
    .replace(/\{\{\s*time\s*\}\}/gi, time)
    .replace(/\{\{\s*datetime\s*\}\}/gi, datetime);
}

interface TemplateModalProps {
  open: boolean;
  vaultPath: string;
  notes: NoteIndexItem[];
  onClose: () => void;
  onCreateFromTemplate: (relPath: string, content: string) => Promise<void>;
  onVaultChanged: () => void;
}

export function TemplateModal({
  open,
  vaultPath,
  notes,
  onClose,
  onCreateFromTemplate,
  onVaultChanged,
}: TemplateModalProps) {
  const [vaultTemplates, setVaultTemplates] = useState<NoteTemplate[]>([]);
  const [selectedId, setSelectedId] = useState<string>(BUILTIN_TEMPLATES[0].id);
  const [targetPath, setTargetPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [savingStarter, setSavingStarter] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const todayStr = useMemo(() => {
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, "0");
    const dd = String(now.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  }, []);

  // Load any custom markdown templates inside Templates/ folder
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setError(null);

    const templateFiles = notes.filter((n) =>
      /^templates\//i.test(n.path),
    );

    Promise.all(
      templateFiles.map(async (file) => {
        try {
          const body = await readNote(vaultPath, file.path);
          return {
            id: `vault:${file.path}`,
            name: file.basename,
            source: "vault" as const,
            defaultPath: (dateStr: string) => `${file.basename} ${dateStr}.md`,
            body,
          };
        } catch {
          return null;
        }
      }),
    ).then((loaded) => {
      if (cancelled) return;
      const valid = loaded.filter((t): t is NonNullable<typeof t> => t !== null);
      setVaultTemplates(valid);
      const first = valid[0] ?? BUILTIN_TEMPLATES[0];
      setSelectedId(first.id);
      setTargetPath(first.defaultPath(todayStr));
    });

    return () => {
      cancelled = true;
    };
  }, [open, vaultPath, notes, todayStr]);

  const allTemplates = useMemo(
    () => [...vaultTemplates, ...BUILTIN_TEMPLATES],
    [vaultTemplates],
  );

  const selected =
    allTemplates.find((t) => t.id === selectedId) ?? allTemplates[0];

  const derivedTitle = useMemo(() => {
    const file = targetPath.trim().split(/[/\\]/).pop() || "Untitled";
    return file.replace(/\.(md|markdown|txt)$/i, "") || "Untitled";
  }, [targetPath]);

  const previewContent = useMemo(
    () => (selected ? expandTemplateVariables(selected.body, derivedTitle) : ""),
    [selected, derivedTitle],
  );

  if (!open) return null;

  const handleSelect = (tpl: NoteTemplate) => {
    setSelectedId(tpl.id);
    setTargetPath(tpl.defaultPath(todayStr));
    setError(null);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = targetPath.trim();
    if (!cleaned || !selected || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onCreateFromTemplate(cleaned, previewContent);
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveToVaultTemplates = async () => {
    if (!selected || savingStarter) return;
    setSavingStarter(true);
    setError(null);
    try {
      await createNote(
        vaultPath,
        `Templates/${selected.name}.md`,
        selected.body,
      );
      onVaultChanged();
    } catch (err) {
      setError(String(err));
    } finally {
      setSavingStarter(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]"
      onMouseDown={onClose}
    >
      <div
        className="flex h-[78vh] max-h-[680px] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-[#34343d] bg-[#1a1a20] shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#2b2b33] bg-[#16161b] px-5 py-3">
          <div className="flex items-center gap-2">
            <LayoutTemplate className="h-4 w-4 text-orange-400" />
            <h2 className="text-sm font-semibold text-zinc-100">
              New Note from Template
            </h2>
            <span className="text-[11px] text-zinc-500">
              Supports <code>{"{{title}}"}</code>, <code>{"{{date}}"}</code>,{" "}
              <code>{"{{time}}"}</code>
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Left list */}
          <div className="flex w-60 shrink-0 flex-col border-r border-[#2b2b33] bg-[#15151a] p-2">
            {vaultTemplates.length > 0 && (
              <div className="mb-3">
                <div className="mb-1 px-2 text-[10px] font-semibold uppercase tracking-wider text-orange-400/90">
                  Vault Templates/
                </div>
                <div className="space-y-0.5">
                  {vaultTemplates.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => handleSelect(tpl)}
                      className={`flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs font-medium transition ${
                        selectedId === tpl.id
                          ? "bg-orange-500/20 text-zinc-100"
                          : "text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-200"
                      }`}
                    >
                      <LayoutTemplate className="h-3.5 w-3.5 shrink-0 text-orange-400" />
                      <span className="truncate">{tpl.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="mb-1 px-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Built-in Templates
            </div>
            <div className="flex-1 space-y-0.5 overflow-y-auto">
              {BUILTIN_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => handleSelect(tpl)}
                  className={`flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs font-medium transition ${
                    selectedId === tpl.id
                      ? "bg-orange-500/20 text-zinc-100"
                      : "text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-200"
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                  <span className="truncate">{tpl.name}</span>
                </button>
              ))}
            </div>

            <div className="mt-2 border-t border-[#26262f] pt-2 text-[11px] leading-snug text-zinc-500">
              Tip: Any <code>.md</code> file placed in a{" "}
              <code className="text-zinc-300">Templates/</code> folder appears
              here automatically.
            </div>
          </div>

          {/* Right form + preview */}
          <form
            onSubmit={(e) => void handleCreate(e)}
            className="flex min-w-0 flex-1 flex-col bg-[#19191f]"
          >
            <div className="space-y-2.5 border-b border-[#2b2b33] p-4">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-zinc-300">
                  Note path in vault
                </label>
                {selected?.source === "builtin" && (
                  <button
                    type="button"
                    disabled={savingStarter}
                    onClick={() => void handleSaveToVaultTemplates()}
                    className="flex cursor-pointer items-center gap-1 rounded bg-white/5 px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/10"
                    title="Copy this template into your vault's Templates/ folder to customize it"
                  >
                    <FolderPlus className="h-3 w-3 text-orange-400" />
                    Save to Templates/
                  </button>
                )}
              </div>

              <div className="flex gap-2">
                <input
                  autoFocus
                  value={targetPath}
                  onChange={(e) => setTargetPath(e.target.value)}
                  placeholder="Folder/Note Name.md"
                  className="min-w-0 flex-1 rounded-lg border border-[#34343d] bg-[#121216] px-3 py-1.5 text-xs text-zinc-100 outline-none focus:border-orange-500"
                />
                <button
                  type="submit"
                  disabled={busy || !targetPath.trim()}
                  className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-orange-600 px-4 py-1.5 text-xs font-medium text-white transition hover:bg-orange-500 disabled:opacity-50"
                >
                  <FilePlus className="h-3.5 w-3.5" />
                  {busy ? "Creating..." : "Create Note"}
                </button>
              </div>

              {error && (
                <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-1.5 text-xs text-red-200">
                  {error}
                </div>
              )}
            </div>

            <div className="flex-1 overflow-auto p-4">
              <div className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                Preview
              </div>
              <pre className="whitespace-pre-wrap break-words rounded-lg border border-[#2c2c35] bg-[#121216] p-4 font-mono text-xs leading-relaxed text-zinc-300">
                {previewContent}
              </pre>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
