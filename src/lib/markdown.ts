import DOMPurify from "dompurify";
import { marked } from "marked";
import { parseWikilink } from "./wikilinks";

marked.setOptions({
  gfm: true,
  breaks: true,
});

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Replaces [[wikilinks]] outside fenced code blocks and inline code spans.
 */
export function transformWikilinksToHtml(markdown: string): string {
  const codeBlockPlaceholders: string[] = [];

  // Preserve fenced code blocks
  let processed = markdown.replace(/```[\s\S]*?```/g, (match) => {
    const idx = codeBlockPlaceholders.length;
    codeBlockPlaceholders.push(match);
    return `@@CODEBLOCK_${idx}@@`;
  });

  // Preserve inline code spans
  processed = processed.replace(/`[^`\n]+`/g, (match) => {
    const idx = codeBlockPlaceholders.length;
    codeBlockPlaceholders.push(match);
    return `@@CODEBLOCK_${idx}@@`;
  });

  // Convert [[target|alias]] to clickable anchor tags
  processed = processed.replace(/\[\[([^[\]\n]+)\]\]/g, (_full, inner: string) => {
    const parsed = parseWikilink(inner);
    if (!parsed.target) return _full;
    const safeTarget = escapeHtmlAttr(parsed.target);
    const safeLabel = escapeHtmlText(parsed.displayText);
    return `<a href="#" class="mv-wikilink" data-wikilink="${safeTarget}">${safeLabel}</a>`;
  });

  // Restore code blocks and inline code
  processed = processed.replace(/@@CODEBLOCK_(\d+)@@/g, (_full, idxStr: string) => {
    return codeBlockPlaceholders[Number(idxStr)] ?? _full;
  });

  return processed;
}

export function renderMarkdownToSafeHtml(markdown: string): string {
  const withWikilinks = transformWikilinksToHtml(markdown);
  const rawHtml = marked.parse(withWikilinks, { async: false }) as string;
  return DOMPurify.sanitize(rawHtml, {
    ADD_ATTR: ["data-wikilink", "target"],
  });
}
