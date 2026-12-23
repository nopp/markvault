import { describe, expect, it } from "vitest";
import type { McpStatus } from "../types";
import {
  buildClaudeCodeCommand,
  buildHttpClientConfig,
  buildStdioClientConfig,
} from "./mcpConfig";

const baseStatus: McpStatus = {
  enabled: true,
  running: true,
  port: 27124,
  endpoint: "http://127.0.0.1:27124/mcp",
  requireAuth: true,
  authToken: "mv_secret_token_abc123",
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

  it("builds Stdio MCP config using vault path and executable path", () => {
    const parsed = JSON.parse(buildStdioClientConfig(baseStatus, "/My/Vault"));
    expect(parsed.mcpServers.markvault).toEqual({
      command: "/Applications/MarkVault.app/Contents/MacOS/MarkVault",
      args: ["--mcp", "--vault", "/My/Vault"],
    });

    const fallback = JSON.parse(
      buildStdioClientConfig({ ...baseStatus, activeVaultPath: null }, null),
    );
    expect(fallback.mcpServers.markvault.args).toEqual(["--mcp"]);
  });
});
