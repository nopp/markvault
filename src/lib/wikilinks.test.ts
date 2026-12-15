import { describe, expect, it } from "vitest";
import {
  flattenNotes,
  fuzzyScore,
  normalizeNewNotePath,
  parseWikilink,
  resolveWikilink,
} from "./wikilinks";
import type { FileNode } from "../types";

describe("wikilinks helpers", () => {
  it("parses simple, aliased, and heading wikilinks", () => {
    expect(parseWikilink("My Note")).toEqual({
      raw: "My Note",
      target: "My Note",
      heading: null,
      alias: null,
      displayText: "My Note",
    });

    expect(parseWikilink("Projects/Roadmap|Project Plan")).toEqual({
      raw: "Projects/Roadmap|Project Plan",
      target: "Projects/Roadmap",
      heading: null,
      alias: "Project Plan",
      displayText: "Project Plan",
    });

    expect(parseWikilink("Spec#Architecture")).toEqual({
      raw: "Spec#Architecture",
      target: "Spec",
      heading: "Architecture",
      alias: null,
      displayText: "Spec > Architecture",
    });
  });

  it("resolves notes by exact path or basename", () => {
    const tree: FileNode[] = [
      {
        name: "Projects",
        path: "Projects",
        isDir: true,
        children: [
          {
            name: "Roadmap.md",
            path: "Projects/Roadmap.md",
            isDir: false,
            children: [],
          },
        ],
      },
      {
        name: "Welcome.md",
        path: "Welcome.md",
        isDir: false,
        children: [],
      },
    ];

    const notes = flattenNotes(tree);
    expect(resolveWikilink("Welcome", notes)?.path).toBe("Welcome.md");
    expect(resolveWikilink("roadmap", notes)?.path).toBe("Projects/Roadmap.md");
    expect(resolveWikilink("Projects/Roadmap", notes)?.path).toBe("Projects/Roadmap.md");
    expect(resolveWikilink("Missing Note", notes)).toBeNull();
  });

  it("normalizes new note paths and ranks fuzzy matches", () => {
    expect(normalizeNewNotePath("Daily/2026-12-15")).toBe("Daily/2026-12-15.md");
    expect(normalizeNewNotePath("Notes.md")).toBe("Notes.md");

    expect(fuzzyScore("rdmp", "Roadmap")).toBeGreaterThan(0);
    expect(fuzzyScore("road", "Roadmap")).toBeGreaterThan(fuzzyScore("rdmp", "Roadmap"));
    expect(fuzzyScore("xyz", "Roadmap")).toBe(-1);
  });
});
