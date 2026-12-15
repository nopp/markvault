import { describe, expect, it } from "vitest";
import { transformWikilinksToHtml } from "./markdown";

describe("markdown wikilink transform", () => {
  it("converts wikilinks to anchor tags outside code spans and fences", () => {
    const input = [
      "See [[Welcome]] and [[Projects/Roadmap|Plan]].",
      "Inline code `[[NotALink]]` stays untouched.",
      "```md",
      "[[AlsoNotALink]]",
      "```",
    ].join("\n");

    const output = transformWikilinksToHtml(input);
    expect(output).toContain('data-wikilink="Welcome">Welcome</a>');
    expect(output).toContain('data-wikilink="Projects/Roadmap">Plan</a>');
    expect(output).toContain("`[[NotALink]]`");
    expect(output).toContain("[[AlsoNotALink]]");
  });

  it("escapes HTML characters inside wikilink targets and aliases", () => {
    const output = transformWikilinksToHtml('[[Note"x|<script>alert(1)</script>]]');
    expect(output).not.toContain("<script>");
    expect(output).toContain("&lt;script&gt;");
    expect(output).toContain("&quot;");
  });
});
