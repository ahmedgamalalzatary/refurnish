import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/shell";
import type { RunId, ScopedThreadRef } from "@t3tools/contracts";
import { useEffect, useState, type RefObject } from "react";
import { useGT } from "gt-react";
import {
  BotIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  MessageSquareTextIcon,
  PencilIcon as FilePenIcon,
  SearchIcon,
  TerminalIcon,
  WrenchIcon,
} from "~/classicIcons";
import { observeResize } from "~/lib/observeResize";
import { useAssistantMessageText } from "~/state/entities";

// Local additions to the composer activity pill: the agent's latest words, the changed files one
// by one, a count of this turn's steps, and dragging the pill sideways along its line.

/** The newest assistant message of a run, by its turn item id. */
export function latestAssistantItemId(
  items: readonly ThreadStructureVisibleTurnItem[],
  runId: RunId | null | undefined,
): string | null {
  if (!runId) return null;
  const found = items.findLast(
    ({ item }) => item.runId === runId && item.type === "assistant_message",
  );
  return found ? found.item.id : null;
}

/** The last few lines of a reply, without Markdown marks or code blocks, up to 320 characters. */
export function latestWords(text: string): string | null {
  const lines: string[] = [];
  let inFence = false;
  for (const raw of text.split("\n")) {
    if (raw.trimStart().startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const line = raw
      .replace(/^[\s#>*+|-]+/, "")
      .replaceAll("**", "")
      .replaceAll("`", "")
      .trim();
    if (line) lines.push(line);
  }
  const joined = lines.slice(-4).join(" ");
  if (!joined) return null;
  return joined.length > 320 ? "…" + joined.slice(-320) : joined;
}

/** Reads the message's live text, so it follows the agent while it writes. */
export function LatestReplyRow({
  threadRef,
  itemId,
}: {
  threadRef: ScopedThreadRef;
  itemId: string;
}) {
  const text = useAssistantMessageText(threadRef, itemId);
  const words = text ? latestWords(text) : null;
  if (!words) return null;
  return (
    <div data-activity="latest-reply">
      <MessageSquareTextIcon aria-hidden />
      <span dir="auto">{words}</span>
    </div>
  );
}

type ChangedFile = {
  readonly path: string;
  readonly additions: number;
  readonly deletions: number;
};

/** Every changed file with its own +/−, newest list from the turn's checkpoint. */
export function ChangedFilesList({
  files,
  hiddenCount,
  onOpen,
}: {
  files: ReadonlyArray<ChangedFile>;
  hiddenCount: number;
  onOpen: (() => void) | undefined;
}) {
  const gt = useGT();
  if (files.length === 0) return null;
  return (
    <div data-activity="file-list">
      {files.map((file) => {
        const slash = Math.max(file.path.lastIndexOf("/"), file.path.lastIndexOf("\\"));
        const name = slash === -1 ? file.path : file.path.slice(slash + 1);
        const folder = slash === -1 ? "" : file.path.slice(0, slash + 1);
        return (
          <button
            key={file.path}
            type="button"
            data-activity="file"
            disabled={!onOpen}
            onClick={onOpen}
            aria-label={file.path}
          >
            <span data-activity="file-path" dir="ltr">
              <span data-activity="file-folder">{folder}</span>
              <span data-activity="file-name">{name}</span>
            </span>
            <span className="flex shrink-0 gap-1 tabular-nums" dir="ltr">
              <span className="text-success">+{file.additions}</span>
              <span className="text-destructive">−{file.deletions}</span>
            </span>
          </button>
        );
      })}
      {hiddenCount > 0 && (
        <span data-activity="file-more">{gt`and ${{ count: hiddenCount }} more`}</span>
      )}
    </div>
  );
}

export interface TurnStepCounts {
  readonly commands: number;
  readonly edits: number;
  readonly searches: number;
  readonly tools: number;
  readonly agents: number;
}

/** What this run has done so far, counted from its turn items. */
export function countTurnSteps(
  items: readonly ThreadStructureVisibleTurnItem[],
  runId: RunId | null | undefined,
): TurnStepCounts | null {
  if (!runId) return null;
  let commands = 0;
  let edits = 0;
  let searches = 0;
  let tools = 0;
  let agents = 0;
  for (const { item } of items) {
    if (item.runId !== runId) continue;
    switch (item.type) {
      case "command_execution":
        commands++;
        break;
      case "file_change":
        edits++;
        break;
      case "file_search":
      case "web_search":
        searches++;
        break;
      case "dynamic_tool":
        tools++;
        break;
      case "subagent":
        agents++;
        break;
      default:
        break;
    }
  }
  return commands + edits + searches + tools + agents === 0
    ? null
    : { commands, edits, searches, tools, agents };
}

export interface RoundStep {
  readonly id: string;
  readonly kind: "command" | "edit" | "search" | "tool" | "agent";
  readonly text: string;
  readonly failed: boolean;
}

/** One line for a step: the command's first line, the file, the pattern or the tool's name. */
function roundStepOf(item: ThreadStructureVisibleTurnItem["item"]): RoundStep | null {
  switch (item.type) {
    case "command_execution": {
      const firstLine = item.input.trim().split("\n")[0] ?? "";
      const failed =
        (item.exitCode !== undefined && item.exitCode !== 0) ||
        item.outputIndicatesFailure === true;
      return { id: item.id, kind: "command", text: firstLine, failed };
    }
    case "file_change":
      return { id: item.id, kind: "edit", text: item.fileName, failed: false };
    case "file_search":
      return { id: item.id, kind: "search", text: item.pattern ?? "", failed: false };
    case "web_search":
      return { id: item.id, kind: "search", text: (item.patterns ?? []).join(", "), failed: false };
    case "dynamic_tool":
      return { id: item.id, kind: "tool", text: item.toolName ?? "", failed: false };
    case "subagent":
      return { id: item.id, kind: "agent", text: "", failed: false };
    default:
      return null;
  }
}

/**
 * This round's steps: everything the run did after its newest reply text. A new reply starts a
 * new round, so the list empties and fills again. Finished steps come first, oldest first.
 */
export function roundSteps(
  items: readonly ThreadStructureVisibleTurnItem[],
  runId: RunId | null | undefined,
): { readonly roundKey: string; readonly finished: RoundStep[]; readonly running: number } | null {
  if (!runId) return null;
  const runItems = items.filter(({ item }) => item.runId === runId);
  const lastReply = runItems.findLastIndex(({ item }) => item.type === "assistant_message");
  const finished: RoundStep[] = [];
  let running = 0;
  for (const { item } of runItems.slice(lastReply + 1)) {
    const step = roundStepOf(item);
    if (!step) continue;
    if (item.completedAt === null) running++;
    else finished.push(step);
  }
  if (finished.length + running === 0) return null;
  const roundKey = lastReply === -1 ? `${runId}:start` : runItems[lastReply]!.item.id;
  return { roundKey, finished, running };
}

function countRoundSteps(steps: readonly RoundStep[]): TurnStepCounts {
  const count = (kind: RoundStep["kind"]) => steps.filter((step) => step.kind === kind).length;
  return {
    commands: count("command"),
    edits: count("edit"),
    searches: count("search"),
    tools: count("tool"),
    agents: count("agent"),
  };
}

/** The round's finished steps behind one line that opens and closes them all. */
export function RoundStepsRow({ round }: { round: NonNullable<ReturnType<typeof roundSteps>> }) {
  const gt = useGT();
  const [open, setOpen] = useState<{ key: string; open: boolean }>({ key: "", open: false });
  const isOpen = open.key === round.roundKey && open.open;
  if (round.finished.length === 0) return null;
  const Chevron = isOpen ? ChevronDownIcon : ChevronRightIcon;
  return (
    <div data-activity="round">
      <button
        type="button"
        data-activity="round-toggle"
        aria-expanded={isOpen}
        onClick={() => setOpen({ key: round.roundKey, open: !isOpen })}
      >
        <Chevron aria-hidden />
        <span>{gt`Done:`}</span>
        <StepCountsRow counts={countRoundSteps(round.finished)} />
      </button>
      {isOpen && (
        <ol data-activity="round-list">
          {round.finished.map((step) => {
            const Icon =
              step.kind === "command"
                ? TerminalIcon
                : step.kind === "edit"
                  ? FilePenIcon
                  : step.kind === "search"
                    ? SearchIcon
                    : step.kind === "agent"
                      ? BotIcon
                      : WrenchIcon;
            return (
              <li key={step.id} data-activity="round-step" data-failed={step.failed || undefined}>
                <Icon aria-hidden />
                <code dir="ltr" className="truncate">
                  {step.text ||
                    (step.kind === "agent" ? gt`Subagent` : step.kind === "tool" ? gt`Tool` : "")}
                </code>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

export function StepCountsRow({ counts }: { counts: TurnStepCounts }) {
  const gt = useGT();
  const parts = [
    counts.commands > 0 &&
      (counts.commands === 1 ? gt`1 command` : gt`${{ count: counts.commands }} commands`),
    counts.edits > 0 && (counts.edits === 1 ? gt`1 edit` : gt`${{ count: counts.edits }} edits`),
    counts.searches > 0 &&
      (counts.searches === 1 ? gt`1 search` : gt`${{ count: counts.searches }} searches`),
    counts.tools > 0 &&
      (counts.tools === 1 ? gt`1 tool call` : gt`${{ count: counts.tools }} tool calls`),
    counts.agents > 0 &&
      (counts.agents === 1 ? gt`1 subagent` : gt`${{ count: counts.agents }} subagents`),
  ].filter((part): part is string => typeof part === "string");
  return <div data-activity="step-counts">{parts.join(" · ")}</div>;
}

const OFFSET_KEY = "classic.composerPill.offset";
const DRAG_THRESHOLD_PX = 5;
const CENTER_SNAP_PX = 10;

function readOffset(): number {
  try {
    const value = Number(window.localStorage.getItem(OFFSET_KEY));
    return Number.isFinite(value) ? Math.min(1, Math.max(-1, value)) : 0;
  } catch {
    return 0;
  }
}

function saveOffset(value: number) {
  try {
    window.localStorage.setItem(OFFSET_KEY, String(value));
  } catch {
    // A blocked storage only forgets the spot.
  }
}

/**
 * Lets the pill be dragged sideways along its line. The spot is kept as a share of the free room
 * (−1 left edge, 0 middle, 1 right edge), so it holds as the pill opens and the window resizes.
 * A press that moves less than a few pixels stays a click.
 */
export function usePillDrag(frameRef: RefObject<HTMLDivElement | null>) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- binds pointer listeners to the pill's own element
  useEffect(() => {
    const frame = frameRef.current;
    const anchor = frame?.parentElement;
    if (!frame || !anchor) return;
    let share = readOffset();
    const room = () => Math.max(0, (anchor.clientWidth - frame.offsetWidth) / 2);
    const place = (px: number) => {
      frame.style.translate = px === 0 ? "" : `${px}px 0`;
    };
    let press: { x: number; base: number; pointerId: number } | null = null;
    let dragging = false;
    place(share * room());
    const stopObserving = observeResize([frame, anchor], () => {
      if (!dragging) place(share * room());
    });

    const onDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      press = { x: event.clientX, base: share * room(), pointerId: event.pointerId };
      dragging = false;
    };
    const onMove = (event: PointerEvent) => {
      if (!press || event.pointerId !== press.pointerId) return;
      const dx = event.clientX - press.x;
      if (!dragging) {
        if (Math.abs(dx) < DRAG_THRESHOLD_PX) return;
        dragging = true;
        frame.setPointerCapture(event.pointerId);
        frame.dataset.dragging = "true";
      }
      const limit = room();
      let px = Math.min(limit, Math.max(-limit, press.base + dx));
      if (Math.abs(px) < CENTER_SNAP_PX) px = 0;
      share = limit === 0 ? 0 : px / limit;
      place(px);
    };
    const swallowClick = (event: Event) => {
      event.stopPropagation();
      event.preventDefault();
    };
    const onUp = (event: PointerEvent) => {
      if (!press || event.pointerId !== press.pointerId) return;
      press = null;
      if (!dragging) return;
      dragging = false;
      delete frame.dataset.dragging;
      saveOffset(share);
      // The release after a drag must not also open or close the pill.
      frame.addEventListener("click", swallowClick, { capture: true, once: true });
      window.setTimeout(() => frame.removeEventListener("click", swallowClick, true), 0);
    };
    frame.addEventListener("pointerdown", onDown);
    frame.addEventListener("pointermove", onMove);
    frame.addEventListener("pointerup", onUp);
    frame.addEventListener("pointercancel", onUp);
    return () => {
      stopObserving();
      frame.removeEventListener("pointerdown", onDown);
      frame.removeEventListener("pointermove", onMove);
      frame.removeEventListener("pointerup", onUp);
      frame.removeEventListener("pointercancel", onUp);
    };
  }, [frameRef]);
}
