import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/shell";
import { RunId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { roundSteps } from "./ComposerActivityPillExtras";

const runId = RunId.make("run-1");

function item(fields: Record<string, unknown>): ThreadStructureVisibleTurnItem {
  return {
    item: { runId, completedAt: "2026-12-25T10:00:00.000Z", ...fields },
  } as unknown as ThreadStructureVisibleTurnItem;
}

describe("roundSteps", () => {
  it("lists only the steps after the newest reply, finished apart from running", () => {
    const round = roundSteps(
      [
        item({ id: "old", type: "command_execution", input: "ls" }),
        item({ id: "reply", type: "assistant_message" }),
        item({ id: "a", type: "command_execution", input: "git status\ngit log", exitCode: 0 }),
        item({ id: "b", type: "file_change", fileName: "src/app.ts" }),
        item({ id: "c", type: "command_execution", input: "vp build", exitCode: 1 }),
        item({ id: "d", type: "command_execution", input: "vp test", completedAt: null }),
      ],
      runId,
    );
    expect(round?.roundKey).toBe("reply");
    expect(round?.running).toBe(1);
    expect(round?.finished).toEqual([
      { id: "a", kind: "command", text: "git status", failed: false },
      { id: "b", kind: "edit", text: "src/app.ts", failed: false },
      { id: "c", kind: "command", text: "vp build", failed: true },
    ]);
  });

  it("starts empty again once a new reply arrives", () => {
    const round = roundSteps(
      [
        item({ id: "a", type: "command_execution", input: "ls" }),
        item({ id: "reply", type: "assistant_message" }),
      ],
      runId,
    );
    expect(round).toBeNull();
  });

  it("ignores other runs", () => {
    const round = roundSteps(
      [item({ id: "a", type: "command_execution", input: "ls" })],
      RunId.make("other-run"),
    );
    expect(round).toBeNull();
  });
});
