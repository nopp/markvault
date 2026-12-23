import type { McpStatus } from "../types";

export function buildHttpClientConfig(status: McpStatus): string {
  const entry: Record<string, unknown> = {
    type: "http",
    url: status.endpoint,
  };
  if (status.requireAuth && status.authToken) {
    entry.headers = {
      Authorization: `Bearer ${status.authToken}`,
    };
  }
  return JSON.stringify(
    {
      mcpServers: {
        markvault: entry,
      },
    },
    null,
    2,
  );
}

export function buildClaudeCodeCommand(status: McpStatus): string {
  if (status.requireAuth && status.authToken) {
    return `claude mcp add --transport http markvault ${status.endpoint} --header "Authorization: Bearer ${status.authToken}"`;
  }
  return `claude mcp add --transport http markvault ${status.endpoint}`;
}

export function buildStdioClientConfig(
  status: McpStatus,
  vaultPath: string | null,
): string {
  const effectiveVault = vaultPath || status.activeVaultPath;
  const args = ["--mcp"];
  if (effectiveVault) {
    args.push("--vault", effectiveVault);
  }
  return JSON.stringify(
    {
      mcpServers: {
        markvault: {
          command: status.executablePath || "markvault",
          args,
        },
      },
    },
    null,
    2,
  );
}
