// Local change: subagents join their parent's thread group, as launched threads and forks do.
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ThreadGroup,
  type ThreadId,
} from "@t3tools/contracts";
import { useEffect, useRef } from "react";

import { useStableCallback } from "../../hooks/useStableCallback";
import { randomUUID } from "../../lib/utils";
import { readEnvironmentThreadGroupsEnabled } from "../../state/entities";
import { readEnvironmentScope } from "../../state/session";
import { planSubagentGroupJoins, type SubagentGroupThread } from "./subagentGroups";

const HANDLED_STORAGE_KEY = "classic:sidebar:subagent-group-joins-v2";
const HANDLED_LIMIT = 2_000;
/** Tries per subagent in one session before it is left alone, so a refusing server is not spammed. */
const MAX_ATTEMPTS = 3;

function readHandled(): Set<string> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(HANDLED_STORAGE_KEY) ?? "[]");
    return new Set(Array.isArray(stored) ? stored.filter((key) => typeof key === "string") : []);
  } catch {
    return new Set();
  }
}

function writeHandled(handled: ReadonlySet<string>) {
  try {
    localStorage.setItem(HANDLED_STORAGE_KEY, JSON.stringify([...handled].slice(-HANDLED_LIMIT)));
  } catch {
    // Storage full or blocked: the in-memory set still stops repeats this session.
  }
}

/** Groups are on there, and this client may change its threads. Both load after the threads. */
const canGroupIn = (environmentId: EnvironmentId) =>
  readEnvironmentThreadGroupsEnabled(environmentId) &&
  readEnvironmentScope(environmentId, AuthOrchestrationOperateScope);

type SetThreadGroup = (value: {
  readonly environmentId: EnvironmentId;
  readonly input: {
    readonly threadId: ThreadId;
    readonly group: ThreadGroup;
    readonly expectedGroup: null;
  };
}) => Promise<{ readonly _tag: string }>;

interface JoinState {
  /** Subagents whose group was saved, kept across sessions so each joins only once. */
  readonly joined: Set<string>;
  /** Subagents being sent now, or given up on this session. */
  readonly skipped: Set<string>;
  readonly attempts: Map<string, number>;
  /** Parent key → the group made for it, until the server echoes it on the parent. */
  readonly madeGroups: Map<string, ThreadGroup>;
}

/**
 * Puts each new subagent in its parent's thread group, making one named after the parent when it
 * has none. Needs Labs → Thread groups on. A subagent counts as done only once its group is saved.
 */
export function useSubagentGroupJoins(
  threads: readonly SubagentGroupThread[],
  setThreadGroup: SetThreadGroup,
) {
  const stateRef = useRef<JoinState | null>(null);
  const sendGroup = useStableCallback(setThreadGroup);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sends group commands to the server when new subagents appear; no React state is set
  useEffect(() => {
    stateRef.current ??= {
      joined: readHandled(),
      skipped: new Set(),
      attempts: new Map(),
      madeGroups: new Map(),
    };
    const state = stateRef.current;
    const joins = planSubagentGroupJoins(threads, {
      handled: new Set([...state.joined, ...state.skipped]),
      groupsEnabled: canGroupIn,
      newGroupId: randomUUID,
      madeGroups: state.madeGroups,
    });
    if (joins.length === 0) return;
    for (const join of joins) if (join.childKey !== undefined) state.skipped.add(join.childKey);
    const settle = (childKey: string, saved: boolean) => {
      if (saved) {
        state.joined.add(childKey);
        state.skipped.delete(childKey);
        writeHandled(state.joined);
        return;
      }
      const attempts = (state.attempts.get(childKey) ?? 0) + 1;
      state.attempts.set(childKey, attempts);
      // Under the limit it may be tried again on the next update.
      if (attempts < MAX_ATTEMPTS) state.skipped.delete(childKey);
    };
    void (async () => {
      // Parents come first, so a group exists before its subagents join it.
      const failedGroups = new Set<string>();
      for (const join of joins) {
        if (failedGroups.has(join.group.id)) {
          if (join.childKey !== undefined) settle(join.childKey, false);
          continue;
        }
        const result = await sendGroup({
          environmentId: join.environmentId,
          input: { threadId: join.threadId, group: join.group, expectedGroup: null },
        });
        const saved = result._tag === "Success";
        if (join.childKey !== undefined) {
          settle(join.childKey, saved);
        } else if (!saved) {
          failedGroups.add(join.group.id);
          for (const [parentKey, group] of state.madeGroups) {
            if (group.id === join.group.id) state.madeGroups.delete(parentKey);
          }
        }
      }
    })();
  }, [threads, sendGroup]);
}
