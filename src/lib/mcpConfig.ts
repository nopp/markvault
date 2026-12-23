import type { McpStatus } from "../types";

export function parseWriteFoldersInput(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const cleaned = part.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(cleaned);
    }
  }
  return out;
}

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
  if (status.allowWrite) {
    args.push("--allow-write");
    if (status.allowedWriteFolders.length > 0) {
      args.push("--write-folders", status.allowedWriteFolders.join(","));
    }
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
