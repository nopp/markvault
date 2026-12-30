export type SplitDirection = "vertical" | "horizontal";

export interface TerminalLeafPane {
  type: "leaf";
  paneId: string;
  title: string;
  cwd: string;
  initialCommand?: string;
  shell?: string;
  exited?: boolean;
  exitCode?: number | null;
}

export interface TerminalSplitNode {
  type: "split";
  id: string;
  direction: SplitDirection;
  /** Fraction [0.12 .. 0.88] allocated to `first` */
  ratio: number;
  first: TerminalPaneNode;
  second: TerminalPaneNode;
}

export type TerminalPaneNode = TerminalLeafPane | TerminalSplitNode;

export interface TerminalTab {
  id: string;
  title: string;
  customTitle?: boolean;
  root: TerminalPaneNode;
  activePaneId: string;
}

export const MIN_SPLIT_RATIO = 0.12;
export const MAX_SPLIT_RATIO = 0.88;

let idCounter = 0;

export function nextTerminalId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter}`;
}

export function clampSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0.5;
  return Math.min(MAX_SPLIT_RATIO, Math.max(MIN_SPLIT_RATIO, ratio));
}

export function createLeafPane(options: {
  paneId?: string;
  title?: string;
  cwd?: string;
  initialCommand?: string;
  shell?: string;
}): TerminalLeafPane {
  return {
    type: "leaf",
    paneId: options.paneId ?? nextTerminalId("pane"),
    title: options.title ?? "Shell",
    cwd: options.cwd ?? "",
    initialCommand: options.initialCommand,
    shell: options.shell,
  };
}

export function createTerminalTab(options: {
  id?: string;
  title?: string;
  cwd?: string;
  initialCommand?: string;
  shell?: string;
}): TerminalTab {
  const leaf = createLeafPane({
    title: options.title ?? "Shell",
    cwd: options.cwd ?? "",
    initialCommand: options.initialCommand,
    shell: options.shell,
  });
  return {
    id: options.id ?? nextTerminalId("ttab"),
    title: options.title ?? "Shell",
    root: leaf,
    activePaneId: leaf.paneId,
  };
}

export function splitPane(
  node: TerminalPaneNode,
  targetPaneId: string,
  direction: SplitDirection,
  newLeaf: TerminalLeafPane,
  splitId?: string,
): TerminalPaneNode {
  if (node.type === "leaf") {
    if (node.paneId !== targetPaneId) return node;
    return {
      type: "split",
      id: splitId ?? nextTerminalId("split"),
      direction,
      ratio: 0.5,
      first: node,
      second: newLeaf,
    };
  }

  const nextFirst = splitPane(node.first, targetPaneId, direction, newLeaf, splitId);
  if (nextFirst !== node.first) {
    return { ...node, first: nextFirst };
  }
  const nextSecond = splitPane(node.second, targetPaneId, direction, newLeaf, splitId);
  if (nextSecond !== node.second) {
    return { ...node, second: nextSecond };
  }
  return node;
}

export function closePane(
  node: TerminalPaneNode,
  targetPaneId: string,
): TerminalPaneNode | null {
  if (node.type === "leaf") {
    return node.paneId === targetPaneId ? null : node;
  }

  if (node.first.type === "leaf" && node.first.paneId === targetPaneId) {
    return node.second;
  }
  if (node.second.type === "leaf" && node.second.paneId === targetPaneId) {
    return node.first;
  }

  const nextFirst = closePane(node.first, targetPaneId);
  if (nextFirst === null) return node.second;
  if (nextFirst !== node.first) {
    return { ...node, first: nextFirst };
  }

  const nextSecond = closePane(node.second, targetPaneId);
  if (nextSecond === null) return node.first;
  if (nextSecond !== node.second) {
    return { ...node, second: nextSecond };
  }

  return node;
}

export function updateSplitRatio(
  node: TerminalPaneNode,
  splitId: string,
  ratio: number,
): TerminalPaneNode {
  if (node.type === "leaf") return node;
  if (node.id === splitId) {
    return { ...node, ratio: clampSplitRatio(ratio) };
  }
  const nextFirst = updateSplitRatio(node.first, splitId, ratio);
  if (nextFirst !== node.first) {
    return { ...node, first: nextFirst };
  }
  const nextSecond = updateSplitRatio(node.second, splitId, ratio);
  if (nextSecond !== node.second) {
    return { ...node, second: nextSecond };
  }
  return node;
}

export function updatePaneMetadata(
  node: TerminalPaneNode,
  paneId: string,
  patch: Partial<Pick<TerminalLeafPane, "title" | "cwd" | "exited" | "exitCode">>,
): TerminalPaneNode {
  if (node.type === "leaf") {
    if (node.paneId !== paneId) return node;
    return { ...node, ...patch };
  }
  const nextFirst = updatePaneMetadata(node.first, paneId, patch);
  if (nextFirst !== node.first) {
    return { ...node, first: nextFirst };
  }
  const nextSecond = updatePaneMetadata(node.second, paneId, patch);
  if (nextSecond !== node.second) {
    return { ...node, second: nextSecond };
  }
  return node;
}

export function getAllLeaves(node: TerminalPaneNode): TerminalLeafPane[] {
  if (node.type === "leaf") return [node];
  return [...getAllLeaves(node.first), ...getAllLeaves(node.second)];
}

export function findPaneById(
  node: TerminalPaneNode,
  paneId: string,
): TerminalLeafPane | null {
  if (node.type === "leaf") {
    return node.paneId === paneId ? node : null;
  }
  return findPaneById(node.first, paneId) ?? findPaneById(node.second, paneId);
}

export function findNextPaneId(
  node: TerminalPaneNode,
  currentPaneId: string,
  delta: 1 | -1,
): string {
  const leaves = getAllLeaves(node);
  if (leaves.length === 0) return currentPaneId;
  const idx = leaves.findIndex((l) => l.paneId === currentPaneId);
  if (idx < 0) return leaves[0].paneId;
  const nextIdx = (idx + delta + leaves.length) % leaves.length;
  return leaves[nextIdx].paneId;
}

export function countPanes(node: TerminalPaneNode): number {
  return getAllLeaves(node).length;
}
