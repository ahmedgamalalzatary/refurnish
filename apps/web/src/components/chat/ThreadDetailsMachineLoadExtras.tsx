import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToFirstScrollableAncestor, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  arrayMove,
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useGT } from "gt-react";
import { type ReactNode, useEffect, useState } from "react";

import { MonitorIcon, SlidersHorizontalIcon } from "~/classicIcons";
import { percentOf } from "./ThreadDetailsMachineLoad.logic";
import { UsageRow } from "./ThreadDetailsUsage";

// Local additions to the Machine load card: GPU rows fed by the local GPU meter helper
// (C:\Users\Admin\.local\share\t3-gpu-meter), and rows the user can drag into any order.

const GPU_METER_URL = "http://localhost:47811/gpu";
const GPU_POLL_MS = 3_000;

export interface GpuSample {
  readonly name?: string;
  /** 0 to 1. */
  readonly utilization: number;
  readonly memoryUsedBytes?: number;
  readonly memoryTotalBytes?: number;
  readonly temperatureC?: number;
}

function parseGpuSample(value: unknown): GpuSample | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const num = (key: string) =>
    typeof record[key] === "number" ? (record[key] as number) : undefined;
  const utilization = num("utilization");
  if (utilization === undefined) return null;
  const name = typeof record.name === "string" ? record.name : undefined;
  const memoryUsedBytes = num("memoryUsedBytes");
  const memoryTotalBytes = num("memoryTotalBytes");
  const temperatureC = num("temperatureC");
  return {
    utilization,
    ...(name !== undefined ? { name } : {}),
    ...(memoryUsedBytes !== undefined ? { memoryUsedBytes } : {}),
    ...(memoryTotalBytes !== undefined ? { memoryTotalBytes } : {}),
    ...(temperatureC !== undefined ? { temperatureC } : {}),
  };
}

/** The GPU's load from the local helper, polled while the card is open; null when it isn't running. */
export function useGpuSample(active: boolean): GpuSample | null {
  const [sample, setSample] = useState<GpuSample | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the local GPU meter helper
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let timer: number | null = null;
    const poll = async () => {
      try {
        const response = await fetch(GPU_METER_URL, { cache: "no-store" });
        const next = response.ok ? parseGpuSample(await response.json()) : null;
        if (!cancelled) setSample(next);
      } catch {
        if (!cancelled) setSample(null);
      }
      if (!cancelled) timer = window.setTimeout(poll, GPU_POLL_MS);
    };
    void poll();
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [active]);
  return sample;
}

export function GpuRow({ gpu }: { readonly gpu: GpuSample }) {
  const gt = useGT();
  const percent = percentOf(gpu.utilization);
  const temperature = gpu.temperatureC === undefined ? null : `${Math.round(gpu.temperatureC)}°C`;
  return (
    <UsageRow
      icon={MonitorIcon}
      label={gt({ context: "machine load row label" })`GPU`}
      fill={percent}
      showBar={false}
      tone={percent >= 95 ? "warning" : null}
      muted
      value={temperature === null ? `${percent}%` : `${percent}% · ${temperature}`}
      tooltip={
        <span className="flex flex-col gap-0.5">
          {gpu.name ? <span className="text-foreground">{gpu.name}</span> : null}
          <span className="text-muted-foreground">
            {temperature === null
              ? gt`${{ percent }}% busy`
              : gt`${{ percent }}% busy · ${{ temperature }}`}
          </span>
        </span>
      }
    />
  );
}

// The rows' own order, kept on this device. Rows it doesn't know yet go after the known ones.
const ORDER_KEY = "classic.machineLoad.order";
function readRowOrder(): string[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(ORDER_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}
function saveRowOrder(order: ReadonlyArray<string>) {
  try {
    window.localStorage.setItem(ORDER_KEY, JSON.stringify(order));
  } catch {
    // A blocked storage only forgets the order.
  }
}

export function orderMachineRows<T extends { readonly id: string }>(
  rows: ReadonlyArray<T>,
  saved: ReadonlyArray<string>,
): T[] {
  const rank = new Map(saved.map((id, index) => [id, index] as const));
  return rows
    .map((row, index) => ({ row, index }))
    .toSorted((left, right) => {
      const a = rank.get(left.row.id);
      const b = rank.get(right.row.id);
      if (a !== undefined && b !== undefined) return a - b;
      if (a !== undefined) return -1;
      if (b !== undefined) return 1;
      return left.index - right.index;
    })
    .map(({ row }) => row);
}

function SortableMachineRow({
  id,
  children,
}: {
  readonly id: string;
  readonly children: ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
  });
  return (
    <div
      ref={setNodeRef}
      data-machine-load-row
      data-dragging={isDragging || undefined}
      style={{
        transform: CSS.Translate.toString(transform),
        transition,
        position: "relative",
        zIndex: isDragging ? 1 : undefined,
        cursor: isDragging ? "grabbing" : "grab",
      }}
      {...attributes}
      {...listeners}
      tabIndex={-1}
    >
      {children}
    </div>
  );
}

// Rows the user turned off, kept on this device.
const HIDDEN_KEY = "classic.machineLoad.hidden";
function readHiddenRows(): string[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(HIDDEN_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}
function saveHiddenRows(hidden: ReadonlyArray<string>) {
  try {
    window.localStorage.setItem(HIDDEN_KEY, JSON.stringify(hidden));
  } catch {
    // A blocked storage only forgets the choice.
  }
}

/** Ticks for every row the card can show; unticked rows stay hidden until ticked again. */
function MachineRowChooser({
  rows,
  hidden,
  onToggle,
  onDone,
}: {
  readonly rows: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  readonly hidden: ReadonlySet<string>;
  readonly onToggle: (id: string) => void;
  readonly onDone: () => void;
}) {
  const gt = useGT();
  return (
    <div data-machine-load-chooser className="flex flex-col gap-0.5 py-1">
      {rows.map((row) => (
        <label
          key={row.id}
          className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-0.5 text-xs hover:bg-foreground/5"
        >
          <input
            type="checkbox"
            className="size-3 accent-primary"
            checked={!hidden.has(row.id)}
            onChange={() => onToggle(row.id)}
          />
          <span className="truncate">{row.label}</span>
        </label>
      ))}
      <button
        type="button"
        className="mt-1 self-end rounded-md px-2 py-0.5 text-xs text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
        onClick={onDone}
      >
        {gt`Done`}
      </button>
    </div>
  );
}

/**
 * The card's rows; drag one up or down to move it, and the order is remembered. Right-click a
 * row, or use the sliders button, to choose which rows show.
 */
export function SortableMachineRows({
  rows,
}: {
  readonly rows: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly node: ReactNode;
  }>;
}) {
  const gt = useGT();
  const [saved, setSaved] = useState<string[]>(readRowOrder);
  const [hiddenIds, setHiddenIds] = useState<string[]>(readHiddenRows);
  const [choosing, setChoosing] = useState(false);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const hidden = new Set(hiddenIds);
  const allOrdered = orderMachineRows(rows, saved);
  const ordered = allOrdered.filter((row) => !hidden.has(row.id));
  const toggle = (id: string) => {
    const next = hidden.has(id) ? hiddenIds.filter((other) => other !== id) : [...hiddenIds, id];
    setHiddenIds(next);
    saveHiddenRows(next);
  };
  if (choosing) {
    return (
      <MachineRowChooser
        rows={allOrdered}
        hidden={hidden}
        onToggle={toggle}
        onDone={() => setChoosing(false)}
      />
    );
  }
  const onDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    // Hidden rows move with the order too, so they come back where they were.
    const ids = allOrdered.map((row) => row.id);
    const moved = arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id)));
    // Rows not on screen now (an unplugged drive, the GPU helper stopped) keep their saved place after these.
    const next = [...moved, ...saved.filter((id) => !moved.includes(id))];
    setSaved(next);
    saveRowOrder(next);
  };
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[restrictToVerticalAxis, restrictToFirstScrollableAncestor]}
      onDragEnd={onDragEnd}
    >
      <SortableContext items={ordered.map((row) => row.id)} strategy={verticalListSortingStrategy}>
        <div
          className="flex min-w-0 flex-col"
          onContextMenu={(event) => {
            event.preventDefault();
            setChoosing(true);
          }}
        >
          {ordered.map((row) => (
            <SortableMachineRow key={row.id} id={row.id}>
              {row.node}
            </SortableMachineRow>
          ))}
          <button
            type="button"
            data-machine-load-choose
            aria-label={gt`Choose which rows show`}
            className="mt-0.5 flex items-center gap-1.5 self-end rounded-md px-1.5 py-0.5 text-2xs text-muted-foreground/70 hover:bg-foreground/5 hover:text-foreground"
            onClick={() => setChoosing(true)}
          >
            <SlidersHorizontalIcon className="size-3" />
            {ordered.length < allOrdered.length
              ? gt`${{ count: allOrdered.length - ordered.length }} hidden`
              : null}
          </button>
        </div>
      </SortableContext>
    </DndContext>
  );
}
