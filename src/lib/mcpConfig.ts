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

export function buildMemoryRulePrompt(status: McpStatus): string {
  const memoryFolder = status.allowedWriteFolders[0] || "AI-Memory";
  if (!status.allowWrite) {
    return `# Persistent Knowledge Base (MarkVault MCP)

Use the \`markvault\` MCP server as a read-only reference for my personal and project notes.

## When to consult MarkVault
- At the start of tasks involving my projects, architecture, or preferences, call \`list_notes\` or \`search_notes\` to find relevant context before making assumptions.
- Use \`read_note\` or \`read_notes\` to inspect the matching Markdown files.
- Note: Write access is currently disabled (enable "Allow write access" in MarkVault Settings -> MCP to let agents save memory notes).`;
  }

  return `# Persistent Agent Memory (MarkVault MCP)

Use the \`markvault\` MCP server as persistent Markdown memory across sessions, storing notes under \`${memoryFolder}/\`.

## Reading memory
- At the start of a project task, check \`list_notes(folder: "${memoryFolder}")\` or call \`search_notes\` with the project name/topic to recover prior decisions, conventions, and resolved issues.

## Writing memory
- When a key architectural decision is made, a non-obvious bug is solved, a repo convention is discovered, or the user asks you to remember something:
  - Append concise dated entries with \`append_to_note(path: "${memoryFolder}/<project>.md", content: "...", createIfMissing: true)\`.
  - Use \`update_note\` (\`find\`/\`replace\`) to update outdated facts instead of duplicating them.
  - Never store passwords, API keys, or secrets in memory notes.`;
}
