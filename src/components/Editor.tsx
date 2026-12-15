import { useEffect, useRef } from "react";
import {
  autocompletion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { Compartment, EditorState, RangeSetBuilder } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
  drawSelection,
  highlightActiveLine,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import type { EditorMode, NoteIndexItem } from "../types";
import { fuzzyScore, parseWikilink } from "../lib/wikilinks";

interface EditorProps {
  docKey: string;
  content: string;
  mode: Exclude<EditorMode, "reading">;
  notes: NoteIndexItem[];
  jumpToLine?: { line: number; token: number } | null;
  onChange: (nextContent: string) => void;
  onOpenWikilink: (target: string) => void;
}

const markvaultHighlight = HighlightStyle.define([
  { tag: tags.heading1, color: "#f4f4f6", fontWeight: "700" },
  { tag: tags.heading2, color: "#ececf0", fontWeight: "700" },
  { tag: tags.heading3, color: "#e4e4e9", fontWeight: "600" },
  { tag: [tags.heading4, tags.heading5, tags.heading6], color: "#d4d4dc", fontWeight: "600" },
  { tag: tags.strong, color: "#f2f2f5", fontWeight: "700" },
  { tag: tags.emphasis, color: "#e5e5ea", fontStyle: "italic" },
  { tag: tags.strikethrough, color: "#8e9299", textDecoration: "line-through" },
  { tag: tags.monospace, color: "#fdba74" },
  { tag: tags.link, color: "#7dd3fc" },
  { tag: tags.url, color: "#60a5fa" },
  { tag: tags.quote, color: "#b4b7be", fontStyle: "italic" },
  { tag: tags.meta, color: "#71717a" },
  { tag: tags.processingInstruction, color: "#71717a" },
  { tag: tags.keyword, color: "#fb923c" },
  { tag: tags.string, color: "#86efac" },
  { tag: tags.number, color: "#fca5a5" },
  { tag: tags.comment, color: "#6b7280", fontStyle: "italic" },
]);

class CheckboxWidget extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly markerPos: number,
  ) {
    super();
  }

  eq(other: CheckboxWidget): boolean {
    return other.checked === this.checked && other.markerPos === this.markerPos;
  }

  toDOM(view: EditorView): HTMLElement {
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = this.checked;
    input.className = "cm-mv-checkbox";
    input.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const nextChar = this.checked ? " " : "x";
      view.dispatch({
        changes: {
          from: this.markerPos,
          to: this.markerPos + 1,
          insert: nextChar,
        },
      });
    });
    return input;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class HrWidget extends WidgetType {
  toDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = "cm-mv-hr";
    return span;
  }
}

class WikilinkWidget extends WidgetType {
  constructor(
    readonly target: string,
    readonly label: string,
    readonly onOpen: (target: string) => void,
  ) {
    super();
  }

  eq(other: WikilinkWidget): boolean {
    return other.target === this.target && other.label === this.label;
  }

  toDOM(): HTMLElement {
    const a = document.createElement("a");
    a.className = "cm-mv-wikilink";
    a.textContent = this.label;
    a.title = `Open note: ${this.target}`;
    a.href = "#";
    a.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.onOpen(this.target);
    });
    return a;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class MarkdownLinkWidget extends WidgetType {
  constructor(
    readonly label: string,
    readonly url: string,
  ) {
    super();
  }

  eq(other: MarkdownLinkWidget): boolean {
    return other.label === this.label && other.url === this.url;
  }

  toDOM(): HTMLElement {
    const a = document.createElement("a");
    a.className = "cm-mv-link";
    a.textContent = this.label;
    a.title = this.url;
    a.href = this.url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    return a;
  }
}

interface DecoItem {
  from: number;
  to: number;
  deco: Decoration;
  isLine?: boolean;
  isReplace?: boolean;
}

function rangeTouchesSelection(
  view: EditorView,
  from: number,
  to: number,
): boolean {
  for (const sel of view.state.selection.ranges) {
    if (sel.from <= to && sel.to >= from) {
      return true;
    }
  }
  return false;
}

function buildLivePreviewDecorations(
  view: EditorView,
  onOpenWikilink: (target: string) => void,
): DecorationSet {
  const doc = view.state.doc;
  const activeLines = new Set<number>();
  for (const sel of view.state.selection.ranges) {
    const startLine = doc.lineAt(sel.from).number;
    const endLine = doc.lineAt(sel.to).number;
    for (let ln = startLine; ln <= endLine; ln++) {
      activeLines.add(ln);
    }
  }

  // Track fenced code blocks from start of doc up to visible end
  const visibleEndLine =
    view.visibleRanges.length > 0
      ? doc.lineAt(view.visibleRanges[view.visibleRanges.length - 1].to).number
      : doc.lines;
  const codeBlockLines = new Set<number>();
  let inFence = false;
  for (let ln = 1; ln <= visibleEndLine; ln++) {
    const text = doc.line(ln).text;
    if (/^\s*```/.test(text)) {
      codeBlockLines.add(ln);
      inFence = !inFence;
    } else if (inFence) {
      codeBlockLines.add(ln);
    }
  }

  const items: DecoItem[] = [];
  const replacedSpans: Array<{ from: number; to: number }> = [];

  const overlapsReplaced = (from: number, to: number) =>
    replacedSpans.some((r) => from < r.to && to > r.from);

  const addReplace = (from: number, to: number, deco: Decoration) => {
    if (from >= to || overlapsReplaced(from, to)) return;
    replacedSpans.push({ from, to });
    items.push({ from, to, deco, isReplace: true });
  };

  for (const { from, to } of view.visibleRanges) {
    const startLn = doc.lineAt(from).number;
    const endLn = doc.lineAt(to).number;

    for (let ln = startLn; ln <= endLn; ln++) {
      const line = doc.line(ln);
      const text = line.text;
      const isActiveLine = activeLines.has(ln);

      if (codeBlockLines.has(ln)) {
        items.push({
          from: line.from,
          to: line.from,
          deco: Decoration.line({ class: "cm-mv-codeblock-line" }),
          isLine: true,
        });
        continue;
      }

      // Headings
      const headingMatch = /^(#{1,6})\s+/.exec(text);
      if (headingMatch) {
        const level = headingMatch[1].length;
        items.push({
          from: line.from,
          to: line.from,
          deco: Decoration.line({ class: `cm-mv-h${level}` }),
          isLine: true,
        });
        if (!isActiveLine) {
          addReplace(line.from, line.from + headingMatch[0].length, Decoration.replace({}));
        }
      }

      // Blockquotes
      const quoteMatch = /^(\s*>\s?)/.exec(text);
      if (quoteMatch) {
        items.push({
          from: line.from,
          to: line.from,
          deco: Decoration.line({ class: "cm-mv-quote-line" }),
          isLine: true,
        });
        if (!isActiveLine) {
          addReplace(line.from, line.from + quoteMatch[1].length, Decoration.replace({}));
        }
      }

      // Horizontal rules
      if (!isActiveLine && /^\s*([-*_])\1{2,}\s*$/.test(text)) {
        addReplace(
          line.from,
          line.to,
          Decoration.replace({ widget: new HrWidget() }),
        );
        continue;
      }

      // Task list checkboxes
      const taskMatch = /^(\s*[-*+]\s)\[([ xX])\]\s/.exec(text);
      if (taskMatch && !isActiveLine) {
        const prefixLen = taskMatch[1].length;
        const checked = taskMatch[2].toLowerCase() === "x";
        const markerPos = line.from + prefixLen + 1;
        addReplace(
          line.from + prefixLen,
          line.from + prefixLen + 4,
          Decoration.replace({
            widget: new CheckboxWidget(checked, markerPos),
          }),
        );
      }

      // Inline code (`code`)
      const codeRegex = /`([^`\n]+)`/g;
      let m: RegExpExecArray | null;
      while ((m = codeRegex.exec(text)) !== null) {
        const mFrom = line.from + m.index;
        const mTo = mFrom + m[0].length;
        const touched = rangeTouchesSelection(view, mFrom, mTo);
        if (!touched) {
          addReplace(mFrom, mFrom + 1, Decoration.replace({}));
          addReplace(mTo - 1, mTo, Decoration.replace({}));
        }
        items.push({
          from: mFrom + 1,
          to: mTo - 1,
          deco: Decoration.mark({ class: "cm-mv-code" }),
        });
      }

      // Wikilinks ([[Target|Alias]])
      const wikiRegex = /\[\[([^[\]\n]+)\]\]/g;
      while ((m = wikiRegex.exec(text)) !== null) {
        const mFrom = line.from + m.index;
        const mTo = mFrom + m[0].length;
        if (overlapsReplaced(mFrom, mTo)) continue;
        const parsed = parseWikilink(m[1]);
        if (!parsed.target) continue;

        if (!rangeTouchesSelection(view, mFrom, mTo)) {
          addReplace(
            mFrom,
            mTo,
            Decoration.replace({
              widget: new WikilinkWidget(
                parsed.target,
                parsed.displayText,
                onOpenWikilink,
              ),
            }),
          );
        } else {
          items.push({
            from: mFrom,
            to: mTo,
            deco: Decoration.mark({ class: "cm-mv-wikilink" }),
          });
        }
      }

      // Markdown links ([label](url))
      const linkRegex = /(?<!!)\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g;
      while ((m = linkRegex.exec(text)) !== null) {
        const mFrom = line.from + m.index;
        const mTo = mFrom + m[0].length;
        if (overlapsReplaced(mFrom, mTo)) continue;
        if (!rangeTouchesSelection(view, mFrom, mTo)) {
          addReplace(
            mFrom,
            mTo,
            Decoration.replace({
              widget: new MarkdownLinkWidget(m[1], m[2]),
            }),
          );
        }
      }

      // Bold (**text**)
      const boldRegex = /\*\*([^*\n]+)\*\*/g;
      while ((m = boldRegex.exec(text)) !== null) {
        const mFrom = line.from + m.index;
        const mTo = mFrom + m[0].length;
        if (overlapsReplaced(mFrom, mTo)) continue;
        const touched = rangeTouchesSelection(view, mFrom, mTo);
        if (!touched) {
          addReplace(mFrom, mFrom + 2, Decoration.replace({}));
          addReplace(mTo - 2, mTo, Decoration.replace({}));
        }
        items.push({
          from: mFrom + 2,
          to: mTo - 2,
          deco: Decoration.mark({ class: "cm-mv-bold" }),
        });
      }

      // Strikethrough (~~text~~)
      const strikeRegex = /~~([^~\n]+)~~/g;
      while ((m = strikeRegex.exec(text)) !== null) {
        const mFrom = line.from + m.index;
        const mTo = mFrom + m[0].length;
        if (overlapsReplaced(mFrom, mTo)) continue;
        const touched = rangeTouchesSelection(view, mFrom, mTo);
        if (!touched) {
          addReplace(mFrom, mFrom + 2, Decoration.replace({}));
          addReplace(mTo - 2, mTo, Decoration.replace({}));
        }
        items.push({
          from: mFrom + 2,
          to: mTo - 2,
          deco: Decoration.mark({ class: "cm-mv-strike" }),
        });
      }

      // Italic (*text*) avoiding **bold**
      const italicRegex = /(?<!\*)\*(?!\*)([^*\n]+)(?<!\*)\*(?!\*)/g;
      while ((m = italicRegex.exec(text)) !== null) {
        const mFrom = line.from + m.index;
        const mTo = mFrom + m[0].length;
        if (overlapsReplaced(mFrom, mTo)) continue;
        const touched = rangeTouchesSelection(view, mFrom, mTo);
        if (!touched) {
          addReplace(mFrom, mFrom + 1, Decoration.replace({}));
          addReplace(mTo - 1, mTo, Decoration.replace({}));
        }
        items.push({
          from: mFrom + 1,
          to: mTo - 1,
          deco: Decoration.mark({ class: "cm-mv-italic" }),
        });
      }

      // Inline #tags (avoiding headings, hex colors, and URL anchors)
      if (!headingMatch) {
        const tagRegex = /(^|[\s([,;:])(#[A-Za-z\u00C0-\u024F][A-Za-z0-9\u00C0-\u024F_/-]*)/g;
        while ((m = tagRegex.exec(text)) !== null) {
          const prefixLen = m[1].length;
          const mFrom = line.from + m.index + prefixLen;
          const mTo = mFrom + m[2].length;
          const tagBody = m[2].slice(1);
          const isHexColor =
            (tagBody.length === 3 || tagBody.length === 6 || tagBody.length === 8) &&
            /^[0-9a-fA-F]+$/.test(tagBody) &&
            /\d/.test(tagBody);
          if (isHexColor || overlapsReplaced(mFrom, mTo)) continue;
          items.push({
            from: mFrom,
            to: mTo,
            deco: Decoration.mark({ class: "cm-mv-tag" }),
          });
        }
      }
    }
  }

  // Sort strictly by (from, startSide, to) for CodeMirror RangeSetBuilder
  items.sort((a, b) => {
    if (a.from !== b.from) return a.from - b.from;
    const aSide = a.isLine ? -2 : a.isReplace ? -1 : 0;
    const bSide = b.isLine ? -2 : b.isReplace ? -1 : 0;
    if (aSide !== bSide) return aSide - bSide;
    return a.to - b.to;
  });

  const builder = new RangeSetBuilder<Decoration>();
  for (const item of items) {
    builder.add(item.from, item.to, item.deco);
  }
  return builder.finish();
}

function wrapSelection(view: EditorView, wrapper: string): boolean {
  const sel = view.state.selection.main;
  const selected = view.state.doc.sliceString(sel.from, sel.to);
  if (sel.empty) {
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert: `${wrapper}${wrapper}` },
      selection: { anchor: sel.from + wrapper.length },
    });
    return true;
  }
  if (selected.startsWith(wrapper) && selected.endsWith(wrapper) && selected.length >= wrapper.length * 2) {
    const unwrapped = selected.slice(wrapper.length, selected.length - wrapper.length);
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert: unwrapped },
      selection: { anchor: sel.from, head: sel.from + unwrapped.length },
    });
    return true;
  }
  view.dispatch({
    changes: { from: sel.from, to: sel.to, insert: `${wrapper}${selected}${wrapper}` },
    selection: {
      anchor: sel.from + wrapper.length,
      head: sel.to + wrapper.length,
    },
  });
  return true;
}

export function Editor({
  docKey,
  content,
  mode,
  notes,
  jumpToLine,
  onChange,
  onOpenWikilink,
}: EditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const modeCompartmentRef = useRef(new Compartment());

  const notesRef = useRef(notes);
  notesRef.current = notes;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onOpenWikilinkRef = useRef(onOpenWikilink);
  onOpenWikilinkRef.current = onOpenWikilink;

  const buildModeExtensions = (targetMode: Exclude<EditorMode, "reading">) => {
    if (targetMode === "source") {
      return [lineNumbers()];
    }
    const livePlugin = ViewPlugin.fromClass(
      class {
        decorations: DecorationSet;
        constructor(view: EditorView) {
          this.decorations = buildLivePreviewDecorations(view, (t) =>
            onOpenWikilinkRef.current(t),
          );
        }
        update(update: ViewUpdate) {
          if (
            update.docChanged ||
            update.selectionSet ||
            update.viewportChanged
          ) {
            this.decorations = buildLivePreviewDecorations(update.view, (t) =>
              onOpenWikilinkRef.current(t),
            );
          }
        }
      },
      { decorations: (v) => v.decorations },
    );
    return [livePlugin];
  };

  // Create editor when switching active note (docKey)
  useEffect(() => {
    if (!hostRef.current) return;

    const wikilinkCompletion = (
      context: CompletionContext,
    ): CompletionResult | null => {
      const match = context.matchBefore(/\[\[[^[\]\n]*/);
      if (!match) return null;

      const typed = match.text.slice(2);
      const afterCursor = context.state.doc.sliceString(
        context.pos,
        context.pos + 2,
      );
      const closing = afterCursor === "]]" ? "" : "]]";

      const ranked = notesRef.current
        .map((n) => ({
          note: n,
          score: Math.max(
            fuzzyScore(typed, n.basename),
            fuzzyScore(typed, n.path),
          ),
        }))
        .filter((item) => item.score >= 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 15);

      const options = ranked.map(({ note }) => ({
        label: note.basename,
        detail: note.folder ? note.folder : undefined,
        apply: `${note.basename}${closing}`,
      }));

      if (
        typed.trim() &&
        !options.some(
          (o) => o.label.toLowerCase() === typed.trim().toLowerCase(),
        )
      ) {
        options.push({
          label: typed.trim(),
          detail: "Create new note",
          apply: `${typed.trim()}${closing}`,
        });
      }

      return {
        from: match.from + 2,
        options,
        filter: false,
      };
    };

    const state = EditorState.create({
      doc: content,
      extensions: [
        history(),
        drawSelection(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        EditorView.lineWrapping,
        markdown({ base: markdownLanguage, codeLanguages: languages }),
        syntaxHighlighting(markvaultHighlight),
        autocompletion({
          override: [wikilinkCompletion],
          activateOnTyping: true,
        }),
        modeCompartmentRef.current.of(buildModeExtensions(mode)),
        keymap.of([
          { key: "Mod-b", run: (v) => wrapSelection(v, "**") },
          { key: "Mod-i", run: (v) => wrapSelection(v, "*") },
          {
            key: "Mod-k",
            run: (v) => {
              const sel = v.state.selection.main;
              const selected = v.state.doc.sliceString(sel.from, sel.to);
              const insert = selected ? `[[${selected}]]` : "[[]]";
              v.dispatch({
                changes: { from: sel.from, to: sel.to, insert },
                selection: { anchor: sel.from + 2 + selected.length },
              });
              return true;
            },
          },
          indentWithTab,
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
        ]),
        EditorView.domEventHandlers({
          mousedown: (event, view) => {
            // Ctrl/Cmd+Click on [[wikilink]] in Source mode or active line
            if (!(event.metaKey || event.ctrlKey)) return false;
            const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
            if (pos === null) return false;
            const line = view.state.doc.lineAt(pos);
            const offset = pos - line.from;
            const regex = /\[\[([^[\]\n]+)\]\]/g;
            let match: RegExpExecArray | null;
            while ((match = regex.exec(line.text)) !== null) {
              if (offset >= match.index && offset <= match.index + match[0].length) {
                const parsed = parseWikilink(match[1]);
                if (parsed.target) {
                  event.preventDefault();
                  onOpenWikilinkRef.current(parsed.target);
                  return true;
                }
              }
            }
            return false;
          },
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
      ],
    });

    const view = new EditorView({
      state,
      parent: hostRef.current,
    });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Intentionally recreate editor only when active document changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docKey]);

  // Reconfigure Live Preview vs Source without losing undo history or cursor
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: modeCompartmentRef.current.reconfigure(buildModeExtensions(mode)),
    });
  }, [mode]);

  // Sync external document updates (e.g. after Git pull or Reading checkbox toggle)
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== content) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: content },
      });
    }
  }, [content]);

  // Jump to specific line from Search Panel
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !jumpToLine) return;
    const clampedLine = Math.max(
      1,
      Math.min(jumpToLine.line, view.state.doc.lines),
    );
    const lineInfo = view.state.doc.line(clampedLine);
    view.dispatch({
      selection: { anchor: lineInfo.from },
      effects: EditorView.scrollIntoView(lineInfo.from, { y: "center" }),
    });
    view.focus();
  }, [jumpToLine]);

  return (
    <div
      ref={hostRef}
      className={`mv-editor-host h-full w-full overflow-hidden ${
        mode === "source" ? "mv-source-mode" : ""
      }`}
    />
  );
}
