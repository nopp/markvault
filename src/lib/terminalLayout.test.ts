import { describe, expect, it } from "vitest";
import {
  clampSplitRatio,
  closePane,
  countPanes,
  createLeafPane,
  findNextPaneId,
  findPaneById,
  getAllLeaves,
  MAX_SPLIT_RATIO,
  MIN_SPLIT_RATIO,
  splitPane,
  updatePaneMetadata,
  updateSplitRatio,
} from "./terminalLayout";

describe("terminalLayout", () => {
  it("splits a single leaf pane vertically and horizontally", () => {
    const p1 = createLeafPane({ paneId: "p1", title: "zsh", cwd: "/vault" });
    const p2 = createLeafPane({ paneId: "p2", title: "claude", cwd: "/vault" });

    const vertical = splitPane(p1, "p1", "vertical", p2, "s1");
    expect(vertical.type).toBe("split");
    if (vertical.type === "split") {
      expect(vertical.direction).toBe("vertical");
      expect(vertical.ratio).toBe(0.5);
      expect(vertical.first).toEqual(p1);
      expect(vertical.second).toEqual(p2);
    }

    const p3 = createLeafPane({ paneId: "p3", title: "codex", cwd: "/vault" });
    const nested = splitPane(vertical, "p2", "horizontal", p3, "s2");
    expect(countPanes(nested)).toBe(3);
    expect(getAllLeaves(nested).map((l) => l.paneId)).toEqual(["p1", "p2", "p3"]);
  });

  it("closes a nested pane and promotes its sibling cleanly", () => {
    const p1 = createLeafPane({ paneId: "p1" });
    const p2 = createLeafPane({ paneId: "p2" });
    const p3 = createLeafPane({ paneId: "p3" });

    const tree = splitPane(
      splitPane(p1, "p1", "vertical", p2, "s1"),
      "p2",
      "horizontal",
      p3,
      "s2",
    );

    const afterCloseP2 = closePane(tree, "p2");
    expect(afterCloseP2).not.toBeNull();
    expect(getAllLeaves(afterCloseP2!).map((l) => l.paneId)).toEqual(["p1", "p3"]);

    const afterCloseP1 = closePane(afterCloseP2!, "p1");
    expect(afterCloseP1).toEqual(p3);

    const afterCloseLast = closePane(afterCloseP1!, "p3");
    expect(afterCloseLast).toBeNull();
  });

  it("clamps split ratios within safe bounds", () => {
    const p1 = createLeafPane({ paneId: "p1" });
    const p2 = createLeafPane({ paneId: "p2" });
    const tree = splitPane(p1, "p1", "vertical", p2, "s1");

    const tooSmall = updateSplitRatio(tree, "s1", 0.01);
    expect(tooSmall.type === "split" && tooSmall.ratio).toBe(MIN_SPLIT_RATIO);

    const tooLarge = updateSplitRatio(tree, "s1", 0.99);
    expect(tooLarge.type === "split" && tooLarge.ratio).toBe(MAX_SPLIT_RATIO);

    const valid = updateSplitRatio(tree, "s1", 0.35);
    expect(valid.type === "split" && valid.ratio).toBe(0.35);
    expect(clampSplitRatio(Number.NaN)).toBe(0.5);
  });

  it("updates pane metadata and cycles pane focus", () => {
    const p1 = createLeafPane({ paneId: "p1", title: "Shell" });
    const p2 = createLeafPane({ paneId: "p2", title: "Shell" });
    const p3 = createLeafPane({ paneId: "p3", title: "Shell" });

    const tree = splitPane(
      splitPane(p1, "p1", "vertical", p2, "s1"),
      "p2",
      "horizontal",
      p3,
      "s2",
    );

    const updated = updatePaneMetadata(tree, "p2", {
      title: "claude — markvault",
      exited: true,
      exitCode: 0,
    });
    const found = findPaneById(updated, "p2");
    expect(found?.title).toBe("claude — markvault");
    expect(found?.exited).toBe(true);
    expect(found?.exitCode).toBe(0);

    expect(findNextPaneId(updated, "p1", 1)).toBe("p2");
    expect(findNextPaneId(updated, "p3", 1)).toBe("p1");
    expect(findNextPaneId(updated, "p1", -1)).toBe("p3");
  });
});
