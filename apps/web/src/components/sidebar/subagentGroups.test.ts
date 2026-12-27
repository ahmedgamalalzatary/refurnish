import type { EnvironmentId, ThreadGroup, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  listGroupedSubagents,
  planSubagentGroupJoins,
  subagentGroupName,
  type SubagentGroupThread,
} from "./subagentGroups";

const env = "env-1" as EnvironmentId;

function thread(
  id: string,
  overrides: Partial<SubagentGroupThread> & { parent?: string; native?: boolean } = {},
): SubagentGroupThread {
  const { parent, native, ...rest } = overrides;
  return {
    environmentId: env,
    id: id as ThreadId,
    title: `Thread ${id}`,
    archivedAt: null,
    settledAt: null,
    group: null,
    lineage: {
      parentThreadId: (parent ?? null) as ThreadId | null,
      relationshipToParent: parent === undefined ? null : "subagent",
      rootThreadId: (parent ?? id) as ThreadId,
    },
    source: { creationSource: native ? "provider" : "mcp" },
    ...rest,
  } as SubagentGroupThread;
}

const plan = (threads: SubagentGroupThread[], handled = new Set<string>()) => {
  let next = 0;
  return planSubagentGroupJoins(threads, {
    handled,
    groupsEnabled: () => true,
    newGroupId: () => `group-${++next}`,
  });
};

describe("planSubagentGroupJoins", () => {
  it("makes a group named after an ungrouped parent, then adds each subagent to it", () => {
    const joins = plan([thread("p"), thread("a", { parent: "p" }), thread("b", { parent: "p" })]);
    const group = { id: "group-1", name: "Thread p" };
    expect(joins.map(({ threadId, group: joined }) => [threadId, joined])).toEqual([
      ["p", group],
      ["a", group],
      ["b", group],
    ]);
  });

  it("adds a subagent to the group its parent is already in", () => {
    const group: ThreadGroup = { id: "existing", name: "Work" };
    const joins = plan([thread("p", { group }), thread("a", { parent: "p" })]);
    expect(joins.map(({ threadId }) => threadId)).toEqual(["a"]);
    expect(joins[0]!.group).toBe(group);
  });

  it("skips handled, grouped, archived and provider-native subagents", () => {
    const joins = plan(
      [
        thread("p"),
        thread("handled", { parent: "p" }),
        thread("grouped", { parent: "p", group: { id: "other", name: "Other" } }),
        thread("archived", { parent: "p", archivedAt: "2026-12-27T00:00:00Z" }),
        thread("native", { parent: "p", native: true }),
      ],
      new Set([`${env}\u0000handled`]),
    );
    expect(joins).toEqual([]);
  });

  it("leaves subagents of a settled or missing parent alone", () => {
    expect(
      plan([thread("p", { settledAt: "2026-12-27T00:00:00Z" }), thread("a", { parent: "p" })]),
    ).toEqual([]);
    expect(plan([thread("a", { parent: "gone" })])).toEqual([]);
  });

  it("does nothing while thread groups are off", () => {
    const joins = planSubagentGroupJoins([thread("p"), thread("a", { parent: "p" })], {
      handled: new Set(),
      groupsEnabled: () => false,
      newGroupId: () => "group",
    });
    expect(joins).toEqual([]);
  });
});

describe("listGroupedSubagents", () => {
  it("lists a subagent in its parent's group as its own thread", () => {
    const group: ThreadGroup = { id: "g", name: "Work" };
    const parent = thread("p", { group });
    const child = thread("a", { parent: "p", group });
    const listed = listGroupedSubagents([parent, child]);
    expect(listed[0]).toBe(parent);
    expect(listed[1]!.lineage.relationshipToParent).toBeNull();
    expect(listGroupedSubagents([parent, child])[1]).toBe(listed[1]);
  });

  it("keeps a subagent in a different group under its parent", () => {
    const parent = thread("p", { group: { id: "g", name: "Work" } });
    const child = thread("a", { parent: "p", group: { id: "other", name: "Other" } });
    expect(listGroupedSubagents([parent, child])[1]).toBe(child);
  });
});

describe("subagentGroupName", () => {
  it("keeps one line within 80 characters", () => {
    expect(subagentGroupName("  Fix\nthe   sidebar  ")).toBe("Fix the sidebar");
    expect(subagentGroupName("x".repeat(100))).toHaveLength(80);
    expect(subagentGroupName("   ")).toBe("Thread group");
  });
});
