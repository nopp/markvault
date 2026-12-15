import type { FileNode, NoteIndexItem } from "../types";

export interface ParsedWikilink {
  raw: string;
  target: string;
  heading: string | null;
  alias: string | null;
  displayText: string;
}

export function stripMarkdownExt(name: string): string {
  return name.replace(/\.(md|markdown|txt)$/i, "");
}

export function flattenNotes(nodes: FileNode[]): NoteIndexItem[] {
  const result: NoteIndexItem[] = [];
  const walk = (list: FileNode[]) => {
    for (const node of list) {
      if (node.isDir) {
        walk(node.children);
      } else {
        const lastSlash = node.path.lastIndexOf("/");
        const folder = lastSlash === -1 ? "" : node.path.slice(0, lastSlash);
        result.push({
          name: node.name,
          basename: stripMarkdownExt(node.name),
          path: node.path,
          folder,
        });
      }
    }
  };
  walk(nodes);
  return result;
}

export function parseWikilink(innerText: string): ParsedWikilink {
  const pipeIdx = innerText.indexOf("|");
  const beforePipe = pipeIdx === -1 ? innerText : innerText.slice(0, pipeIdx);
  const alias = pipeIdx === -1 ? null : innerText.slice(pipeIdx + 1).trim() || null;

  const hashIdx = beforePipe.indexOf("#");
  const target = (hashIdx === -1 ? beforePipe : beforePipe.slice(0, hashIdx)).trim();
  const heading = hashIdx === -1 ? null : beforePipe.slice(hashIdx + 1).trim() || null;

  const fallbackDisplay = target.split("/").pop() || target;
  const displayText = alias || (heading ? `${fallbackDisplay} > ${heading}` : fallbackDisplay);

  return {
    raw: innerText,
    target,
    heading,
    alias,
    displayText,
  };
}

export function resolveWikilink(
  target: string,
  notes: NoteIndexItem[],
): NoteIndexItem | null {
  const normalized = stripMarkdownExt(target.trim().replace(/^\/+/, "")).toLowerCase();
  if (!normalized) return null;

  // 1. Exact relative path match (without extension)
  const byPath = notes.find(
    (n) => stripMarkdownExt(n.path).toLowerCase() === normalized,
  );
  if (byPath) return byPath;

  // 2. Basename match (preferring shorter/root paths)
  const byBase = notes
    .filter((n) => n.basename.toLowerCase() === normalized)
    .sort((a, b) => a.path.length - b.path.length);
  if (byBase.length > 0) return byBase[0];

  return null;
}

export function normalizeNewNotePath(target: string): string {
  const cleaned = target.trim().replace(/^\/+/, "").replace(/\\+/g, "/");
  if (!cleaned) return "Untitled.md";
  if (/\.(md|markdown|txt)$/i.test(cleaned)) return cleaned;
  return `${cleaned}.md`;
}

/**
 * Simple fuzzy match score (higher is better, -1 means no match).
 */
export function fuzzyScore(query: string, candidate: string): number {
  const q = query.trim().toLowerCase();
  const c = candidate.toLowerCase();
  if (!q) return 0;

  if (c === q) return 1000;
  if (c.startsWith(q)) return 600 - (c.length - q.length);

  const substrIdx = c.indexOf(q);
  if (substrIdx !== -1) {
    return 400 - substrIdx * 2 - (c.length - q.length) * 0.2;
  }

  let qi = 0;
  let score = 0;
  let streak = 0;
  for (let ci = 0; ci < c.length && qi < q.length; ci++) {
    if (c[ci] === q[qi]) {
      streak++;
      score += 10 + streak * 5;
      if (ci === 0 || c[ci - 1] === "/" || c[ci - 1] === " " || c[ci - 1] === "-" || c[ci - 1] === "_") {
        score += 15;
      }
      qi++;
    } else {
      streak = 0;
    }
  }

  return qi === q.length ? score : -1;
}
