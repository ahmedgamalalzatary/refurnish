// Local change: subagents join their parent's thread group, as launched threads and forks do.
import {
  isProviderNativeSubagentThread,
  type EnvironmentId,
  type OrchestrationV2AppThread,
  type OrchestrationV2AppThreadLineage,
  type ThreadGroup,
  type ThreadId,
} from "@t3tools/contracts";

export interface SubagentGroupThread {
  readonly environmentId: EnvironmentId;
  readonly id: ThreadId;
  readonly title: string;
  readonly archivedAt: unknown;
  readonly settledAt?: unknown;
  readonly group?: ThreadGroup | null | undefined;
  readonly lineage: OrchestrationV2AppThreadLineage;
  readonly source: { readonly creationSource: OrchestrationV2AppThread["creationSource"] };
}

export interface SubagentGroupJoin {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly group: ThreadGroup;
  /** Set on a subagent's join: the key remembered so it is tried only once. */
  readonly childKey?: string;
}

const NAME_MAX_LENGTH = 80;
const nameGraphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** A thread title as a group name, the way the server names launch groups. */
export function subagentGroupName(title: string): string {
  let name = "";
  for (const { segment } of nameGraphemes.segment(title.replace(/[\p{Cc}\s]+/gu, " ").trim())) {
    if (name.length + segment.length > NAME_MAX_LENGTH) break;
    name += segment;
  }
  // oxlint-disable-next-line t3code/no-untranslated-copy -- a stored group name, the server's own fallback for launch groups
  return name.trim() || "Thread group";
}

const keyOf = (environmentId: EnvironmentId, threadId: ThreadId) =>
  `${environmentId}\u0000${threadId}`;

/** A subagent T3 started (delegated work), not a provider's own helper, side chat or step. */
function isT3Subagent(thread: SubagentGroupThread): boolean {
  return (
    thread.lineage.relationshipToParent === "subagent" &&
    thread.lineage.parentThreadId !== null &&
    thread.lineage.sideChat !== true &&
    thread.lineage.workflowStep !== true &&
    !isProviderNativeSubagentThread({
      lineage: thread.lineage,
      creationSource: thread.source.creationSource,
    })
  );
}

function parentOf<T extends SubagentGroupThread>(
  thread: T,
  byKey: ReadonlyMap<string, T>,
): T | undefined {
  const parentId = thread.lineage.parentThreadId;
  return parentId === null ? undefined : byKey.get(keyOf(thread.environmentId, parentId));
}

/**
 * The group commands that put each new subagent in its parent's group. A parent with no group gets
 * one named after it, set before its subagents. Each subagent is tried once (`handled`), so one the
 * user takes out of the group stays out, and one already in a group keeps it.
 */
export function planSubagentGroupJoins(
  threads: readonly SubagentGroupThread[],
  options: {
    readonly handled: ReadonlySet<string>;
    readonly groupsEnabled: (environmentId: EnvironmentId) => boolean;
    readonly newGroupId: () => string;
    /** Groups made for parents whose new group has not come back from the server yet. */
    readonly madeGroups?: Map<string, ThreadGroup>;
  },
): SubagentGroupJoin[] {
  const byKey = new Map(threads.map((thread) => [keyOf(thread.environmentId, thread.id), thread]));
  const parentJoins: SubagentGroupJoin[] = [];
  const childJoins: SubagentGroupJoin[] = [];
  const madeGroups = options.madeGroups ?? new Map<string, ThreadGroup>();
  for (const thread of threads) {
    if (!isT3Subagent(thread)) continue;
    const key = keyOf(thread.environmentId, thread.id);
    if (options.handled.has(key) || thread.group || thread.archivedAt != null) continue;
    if (!options.groupsEnabled(thread.environmentId)) continue;
    const parent = parentOf(thread, byKey);
    if (parent === undefined || parent.archivedAt != null || parent.settledAt != null) continue;
    const parentKey = keyOf(parent.environmentId, parent.id);
    let group = parent.group ?? madeGroups.get(parentKey);
    if (!group) {
      group = { id: options.newGroupId(), name: subagentGroupName(parent.title) };
      madeGroups.set(parentKey, group);
      parentJoins.push({ environmentId: parent.environmentId, threadId: parent.id, group });
    }
    childJoins.push({
      environmentId: thread.environmentId,
      threadId: thread.id,
      group,
      childKey: key,
    });
  }
  return [...parentJoins, ...childJoins];
}

const listedCopies = new WeakMap<object, object>();

/**
 * Lists each subagent that shares a group with its parent as a thread of its own, so the sidebar
 * shows it in that group instead of only under the parent. Copies keep their identity.
 */
export function listGroupedSubagents<T extends SubagentGroupThread>(
  threads: readonly T[],
): readonly T[] {
  if (!threads.some((thread) => thread.group && isT3Subagent(thread))) return threads;
  const byKey = new Map(threads.map((thread) => [keyOf(thread.environmentId, thread.id), thread]));
  return threads.map((thread) => {
    if (!thread.group || !isT3Subagent(thread)) return thread;
    if (parentOf(thread, byKey)?.group?.id !== thread.group.id) return thread;
    let copy = listedCopies.get(thread) as T | undefined;
    if (!copy) {
      copy = { ...thread, lineage: { ...thread.lineage, relationshipToParent: null } };
      listedCopies.set(thread, copy);
    }
    return copy;
  });
}
