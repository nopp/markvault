import { useMemo } from "react";
import { renderMarkdownToSafeHtml } from "../lib/markdown";

interface ReadingViewProps {
  content: string;
  onOpenWikilink: (target: string) => void;
  onToggleCheckbox: (checkboxIndex: number, checked: boolean) => void;
}

export function ReadingView({
  content,
  onOpenWikilink,
  onToggleCheckbox,
}: ReadingViewProps) {
  const html = useMemo(() => renderMarkdownToSafeHtml(content), [content]);

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;

    const anchor = target.closest("a[data-wikilink]") as HTMLAnchorElement | null;
    if (anchor) {
      e.preventDefault();
      const linkTarget = anchor.getAttribute("data-wikilink");
      if (linkTarget) {
        onOpenWikilink(linkTarget);
      }
      return;
    }

    if (
      target instanceof HTMLInputElement &&
      target.type === "checkbox"
    ) {
      const container = e.currentTarget;
      const allCheckboxes = Array.from(
        container.querySelectorAll('input[type="checkbox"]'),
      );
      const index = allCheckboxes.indexOf(target);
      if (index !== -1) {
        onToggleCheckbox(index, target.checked);
      }
    }
  };

  return (
    <div
      className="h-full w-full overflow-y-auto"
      onClick={handleClick}
    >
      <article
        className="mv-prose"
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  );
}
