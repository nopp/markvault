import { describe, expect, it } from "vitest";
import type { McpStatus } from "../types";
import {
  buildClaudeCodeCommand,
  buildHttpClientConfig,
  buildMemoryRulePrompt,
  buildStdioClientConfig,
  parseWriteFoldersInput,
} from "./mcpConfig";

const baseStatus: McpStatus = {
  enabled: true,
  running: true,
  port: 27124,
  endpoint: "http://127.0.0.1:27124/mcp",
  requireAuth: true,
  authToken: "mv_secret_token_abc123",
  allowWrite: false,
  allowedWriteFolders: [],
  activeVaultPath: "/Users/test/Notes",
  locked: false,
  executablePath: "/Applications/MarkVault.app/Contents/MacOS/MarkVault",
  requestCount: 0,
  lastRequestAt: null,
  lastMethod: null,
  lastError: null,
};

describe("mcpConfig snippet builders", () => {
  it("builds HTTP MCP config with Authorization header when auth is required", () => {
    const parsed = JSON.parse(buildHttpClientConfig(baseStatus));
    expect(parsed.mcpServers.markvault).toEqual({
      type: "http",
      url: "http://127.0.0.1:27124/mcp",
      headers: {
        Authorization: "Bearer mv_secret_token_abc123",
      },
    });
  });

  it("omits Authorization header when auth is disabled", () => {
    const parsed = JSON.parse(
      buildHttpClientConfig({ ...baseStatus, requireAuth: false }),
    );
    expect(parsed.mcpServers.markvault).toEqual({
      type: "http",
      url: "http://127.0.0.1:27124/mcp",
    });
  });

  it("builds Claude Code CLI command with and without auth", () => {
    expect(buildClaudeCodeCommand(baseStatus)).toBe(
      'claude mcp add --transport http markvault http://127.0.0.1:27124/mcp --header "Authorization: Bearer mv_secret_token_abc123"',
    );
    expect(
      buildClaudeCodeCommand({ ...baseStatus, requireAuth: false }),
    ).toBe("claude mcp add --transport http markvault http://127.0.0.1:27124/mcp");
  });

  it("builds Stdio MCP config in read-only and opt-in write modes", () => {
    const parsed = JSON.parse(buildStdioClientConfig(baseStatus, "/My/Vault"));
    expect(parsed.mcpServers.markvault).toEqual({
      command: "/Applications/MarkVault.app/Contents/MacOS/MarkVault",
      args: ["--mcp", "--vault", "/My/Vault"],
    });

    const rwParsed = JSON.parse(
      buildStdioClientConfig(
        {
          ...baseStatus,
          allowWrite: true,
          allowedWriteFolders: ["AI-Memory", "Projects"],
        },
        "/My/Vault",
      ),
    );
    expect(rwParsed.mcpServers.markvault.args).toEqual([
      "--mcp",
      "--vault",
      "/My/Vault",
      "--allow-write",
      "--write-folders",
      "AI-Memory,Projects",
    ]);

    const fallback = JSON.parse(
      buildStdioClientConfig({ ...baseStatus, activeVaultPath: null }, null),
    );
    expect(fallback.mcpServers.markvault.args).toEqual(["--mcp"]);
  });

  it("parses and deduplicates comma-separated write folders", () => {
    expect(
      parseWriteFoldersInput(" AI-Memory/, /Projects/Notes\\, ai-memory,  "),
    ).toEqual(["AI-Memory", "Projects/Notes"]);
  });

  it("builds memory rule prompts tailored for read-only and write modes", () => {
    const ro = buildMemoryRulePrompt(baseStatus);
    expect(ro).toContain("read-only");
    expect(ro).toContain("search_notes");

    const rw = buildMemoryRulePrompt({
      ...baseStatus,
      allowWrite: true,
      allowedWriteFolders: ["ProjectMemory", "Projects"],
    });
    expect(rw).toContain("ProjectMemory/");
    expect(rw).toContain("append_to_note");
    expect(rw).toContain("update_note");
  });
});
