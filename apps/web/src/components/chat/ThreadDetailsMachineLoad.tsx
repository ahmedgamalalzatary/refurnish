import { useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentId,
  type HostPressureLevel,
  type HostResourcesSnapshot,
  worstHostPressureLevel,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT, plural, part } from "gt-react";
import { type ReactNode, use, useEffect, useState, useSyncExternalStore } from "react";

import { CpuIcon, GaugeIcon, HardDriveIcon, MemoryStickIcon } from "~/classicIcons";
import { formatBytes } from "../../lib/formatBytes";
import { environmentHostPressureAtom, environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { HiddenThreadContext } from "./backgroundThread";
import {
  type HostStorageSummary,
  percentOf,
  summarizeHostStorage,
} from "./ThreadDetailsMachineLoad.logic";
import { GpuRow, SortableMachineRows, useGpuSample } from "./ThreadDetailsMachineLoadExtras";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import { UsageRow, type UsageTone } from "./ThreadDetailsUsage";

const IDLE_HOST_RESOURCES_ATOM = Atom.make(
  AsyncResult.initial<HostResourcesSnapshot, never>(),
).pipe(Atom.withLabel("thread-details:machine-load:idle"));

function subscribeDocumentVisibility(onStoreChange: () => void): () => void {
  if (typeof document === "undefined") return () => {};
  document.addEventListener("visibilitychange", onStoreChange);
  return () => document.removeEventListener("visibilitychange", onStoreChange);
}

function readDocumentVisible(): boolean {
  return typeof document === "undefined" || document.visibilityState !== "hidden";
}

const readServerDocumentVisible = () => true;

const toneOf = (level: HostPressureLevel | undefined): UsageTone =>
  level === "severe" ? "error" : level === "elevated" ? "warning" : null;

/** Frames this window painted in the last second; runs only while the row is on screen. */
function useFramesPerSecond(): number | null {
  const [fps, setFps] = useState<number | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- counts animation frames from the browser's frame loop
  useEffect(() => {
    if (typeof requestAnimationFrame === "undefined") return;
    let frames = 0;
    let windowStart = performance.now();
    let handle = requestAnimationFrame(function tick(now) {
      frames += 1;
      const elapsed = now - windowStart;
      if (elapsed >= 1000) {
        setFps(Math.round((frames * 1000) / elapsed));
        frames = 0;
        windowStart = now;
      }
      handle = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(handle);
  }, []);
  return fps;
}

function FpsRow() {
  const gt = useGT();
  const fps = useFramesPerSecond();
  return (
    <UsageRow
      icon={GaugeIcon}
      label={gt({ context: "machine load row label" })`FPS`}
      fill={null}
      showBar={false}
      tone={fps !== null && fps < 30 ? "warning" : null}
      muted
      value={fps === null ? "…" : String(fps)}
      tooltip={
        <span className="text-muted-foreground">
          {gt`How smoothly this window is drawing. It tops out at your screen's refresh rate and drops when the app is busy.`}
        </span>
      }
    />
  );
}

/** Drives the server doesn't rate get a color from how full they are. */
const diskFillTone = (usedPercent: number): UsageTone =>
  usedPercent >= 95 ? "error" : usedPercent >= 90 ? "warning" : null;

function DiskTooltip({
  storage,
  diskPressure,
  pressureFreeBytes,
}: {
  readonly storage: HostStorageSummary;
  readonly diskPressure: HostPressureLevel | undefined;
  readonly pressureFreeBytes: number | null | undefined;
}) {
  const gt = useGT();
  const primaryFree = formatBytes(storage.primary.freeBytes);
  const primaryTotal = formatBytes(storage.primary.totalBytes);
  const totalUsed = formatBytes(storage.usedAllBytes);
  const totalCapacity = formatBytes(storage.totalAllBytes);
  const totalFree = formatBytes(storage.freeAllBytes);
  const diskCount = storage.disks.length;
  const hasWarning = diskPressure === "severe" || diskPressure === "elevated";
  const warningFreeBytes =
    storage.primarySource === "t3"
      ? pressureFreeBytes != null
        ? Math.min(storage.primary.freeBytes, pressureFreeBytes)
        : storage.primary.freeBytes
      : (pressureFreeBytes ?? null);
  const warningFree = warningFreeBytes === null ? null : formatBytes(warningFreeBytes);
  const singleDiskMatchesGauge =
    diskCount === 1 &&
    (storage.primarySource === "disks" ||
      (storage.disks[0]!.totalBytes === storage.primary.totalBytes &&
        storage.disks[0]!.freeBytes === storage.primary.freeBytes));
  const showDiskBreakdown = diskCount > 1 || (diskCount === 1 && !singleDiskMatchesGauge);

  let summaryHeadline: string;
  let summaryDetail: string;
  if (diskCount > 1) {
    summaryHeadline = gt`${{ free: totalFree }} free across ${plural(
      { count: diskCount },
      {
        one: part`${{ count: diskCount }} disk`,
        other: part`${{ count: diskCount }} disks`,
      },
    )}`;
    summaryDetail = gt`${{ used: totalUsed }} / ${{ total: totalCapacity }} used (${{ percent: storage.allUsedPercent }}%)`;
  } else if (singleDiskMatchesGauge) {
    summaryHeadline = gt`${{ free: totalFree }} free of ${{ total: totalCapacity }}`;
    summaryDetail = gt`${{ percent: storage.allUsedPercent }}% used · 1 disk · ${{ name: storage.disks[0]!.displayName }}`;
  } else {
    summaryHeadline = gt`${{ free: primaryFree }} free of ${{ total: primaryTotal }}`;
    summaryDetail = gt`${{ percent: storage.primary.usedPercent }}% used`;
  }

  return (
    <>
      {diskPressure === "severe" ? (
        <>
          <span className="text-error-foreground">
            {warningFree !== null
              ? gt`Almost out of disk space · ${{ free: warningFree }} free`
              : gt`Almost out of disk space`}
          </span>
          <span className="text-muted-foreground">
            {gt`Agents fail once the disk is full. Free space or remove unused worktrees.`}
          </span>
        </>
      ) : diskPressure === "elevated" ? (
        <span className="text-warning-foreground">
          {warningFree !== null
            ? gt`Running low on disk space · ${{ free: warningFree }} free`
            : gt`Running low on disk space`}
        </span>
      ) : null}
      <div
        className={
          hasWarning
            ? "mt-1.5 flex flex-col gap-0.5 border-t border-border/60 pt-1.5"
            : "flex flex-col gap-0.5"
        }
      >
        <span className="text-foreground">{summaryHeadline}</span>
        <span className="text-muted-foreground">{summaryDetail}</span>
      </div>
      {showDiskBreakdown ? (
        <div className="mt-1.5 grid grid-cols-[minmax(0,1fr)_auto_auto] items-baseline gap-x-3 gap-y-0.5 border-t border-border/60 pt-1.5 tabular-nums">
          {storage.disks.map((disk) => (
            <div key={disk.mount} className="col-span-3 grid grid-cols-subgrid items-baseline">
              <span className="flex min-w-0 items-baseline gap-1.5">
                <span className="truncate text-foreground">{disk.displayName}</span>
                {disk.isT3Storage ? (
                  <span className="shrink-0 text-3xs text-muted-foreground">T3</span>
                ) : null}
              </span>
              <span className="whitespace-nowrap text-end text-foreground/80">
                {`${formatBytes(disk.usedBytes)} / ${formatBytes(disk.totalBytes)}`}
              </span>
              <span className="whitespace-nowrap text-end text-muted-foreground">
                {`${disk.usedPercent}%`}
              </span>
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}

/** CPU, memory and disk on the machine the thread runs on, colored by whether work there stalls. */
export function ThreadDetailsMachineLoad({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const hiddenThread = use(HiddenThreadContext);
  const documentVisible = useSyncExternalStore(
    subscribeDocumentVisibility,
    readDocumentVisible,
    readServerDocumentVisible,
  );
  const pollingActive = !hiddenThread && documentVisible;
  const result = useAtomValue(
    pollingActive
      ? serverEnvironment.liveHostResources({ environmentId, input: {} })
      : IDLE_HOST_RESOURCES_ATOM,
  );
  const pressure = useAtomValue(environmentHostPressureAtom, (pressures) =>
    pressures.get(environmentId),
  );
  const connected = useAtomValue(
    environmentPresentations.presentationsAtom,
    (presentations) => presentations.get(environmentId)?.connection.phase === "connected",
  );
  // A reconnecting query keeps its last sample, also briefly after it reconnects. Live gauges
  // stay hidden until a sample newer than the one held when the connection dropped arrives.
  const gpu = useGpuSample(pollingActive);
  const sample = result._tag === "Success" ? result.value : null;
  const [staleSample, setStaleSample] = useState<typeof sample>(null);
  if (!connected && sample !== null && sample !== staleSample) setStaleSample(sample);
  if (!connected || sample === null || sample === staleSample) return null;
  const snapshot = sample;
  const usedMemory = snapshot.totalMemoryBytes - snapshot.availableMemoryBytes;
  const storage = summarizeHostStorage(snapshot);
  // CPU and storage stalls both slow work down, so the CPU row carries the worse of the two.
  const cpuTone =
    pressure === undefined
      ? null
      : toneOf(worstHostPressureLevel({ ...pressure, memory: "none", disk: "none" }));
  const rows: Array<{ readonly id: string; readonly label: string; readonly node: ReactNode }> = [];
  rows.push({
    id: "cpu",
    label: gt({ context: "machine load row label" })`CPU`,
    node: (
      <UsageRow
        icon={CpuIcon}
        label={gt({ context: "machine load row label" })`CPU`}
        fill={snapshot.cpuUtilization === null ? null : percentOf(snapshot.cpuUtilization)}
        showBar={false}
        tone={cpuTone}
        muted
        value={
          snapshot.cpuUtilization === null
            ? gt`Unavailable`
            : `${percentOf(snapshot.cpuUtilization)}%`
        }
        tooltip={
          <span className="text-foreground">
            {cpuTone === null
              ? gt`${plural(
                  { count: snapshot.cpuCount },
                  {
                    one: part`${{ count: snapshot.cpuCount }} CPU`,
                    other: part`${{ count: snapshot.cpuCount }} CPUs`,
                  },
                )}`
              : gt`Work waits for a free CPU or for the disk, so agents run slowly.`}
          </span>
        }
      />
    ),
  });
  rows.push({
    id: "memory",
    label: gt({ context: "machine load row label" })`Memory`,
    node: (
      <UsageRow
        icon={MemoryStickIcon}
        label={gt({ context: "machine load row label" })`Memory`}
        fill={
          snapshot.totalMemoryBytes > 0 ? percentOf(usedMemory / snapshot.totalMemoryBytes) : null
        }
        showBar={false}
        tone={toneOf(pressure?.memory)}
        muted
        value={`${formatBytes(usedMemory)} / ${formatBytes(snapshot.totalMemoryBytes)}`}
        tooltip={
          <span className="text-foreground">
            {pressure?.memory === undefined || pressure.memory === "none"
              ? gt`${{ available: formatBytes(snapshot.availableMemoryBytes) }} available`
              : gt`Agents keep waiting while the system frees up memory.`}
          </span>
        }
      />
    ),
  });
  if (storage !== null && storage.disks.length > 1) {
    // Several drives: one row each, so every partition's space shows at a glance.
    for (const disk of storage.disks) {
      const tone: UsageTone = disk.isT3Storage
        ? (toneOf(pressure?.disk) ?? diskFillTone(disk.usedPercent))
        : diskFillTone(disk.usedPercent);
      rows.push({
        id: `disk:${disk.mount}`,
        label: disk.displayName,
        node: (
          <UsageRow
            icon={HardDriveIcon}
            label={disk.shortName}
            fill={disk.usedPercent}
            showBar={false}
            tone={tone}
            muted
            value={`${formatBytes(disk.usedBytes)} / ${formatBytes(disk.totalBytes)}`}
            ariaValue={gt`${{ used: formatBytes(disk.usedBytes) }} of ${{ total: formatBytes(disk.totalBytes) }} used, ${{ free: formatBytes(disk.freeBytes) }} free`}
            tooltip={
              <span className="flex flex-col gap-0.5">
                <span className="text-foreground">
                  {disk.isT3Storage
                    ? gt`${{ name: disk.displayName }} · T3 storage`
                    : disk.displayName}
                </span>
                <span className="text-muted-foreground">
                  {gt`${{ free: formatBytes(disk.freeBytes) }} free · ${{ percent: disk.usedPercent }}% used`}
                </span>
              </span>
            }
          />
        ),
      });
    }
  } else if (storage !== null) {
    rows.push({
      id: "disk",
      label: gt({ context: "machine load row label" })`Disk`,
      node: (
        <UsageRow
          icon={HardDriveIcon}
          label={gt({ context: "machine load row label" })`Disk`}
          fill={storage.primary.usedPercent}
          showBar={false}
          tone={toneOf(pressure?.disk)}
          muted
          value={`${formatBytes(storage.primary.usedBytes)} / ${formatBytes(storage.primary.totalBytes)}`}
          ariaValue={gt`${{ used: formatBytes(storage.primary.usedBytes) }} of ${{ total: formatBytes(storage.primary.totalBytes) }} used, ${{ free: formatBytes(storage.primary.freeBytes) }} free`}
          tooltip={
            <DiskTooltip
              storage={storage}
              diskPressure={pressure?.disk}
              pressureFreeBytes={pressure?.diskFreeBytes}
            />
          }
        />
      ),
    });
  }
  if (gpu !== null) {
    rows.push({
      id: "gpu",
      label: gt({ context: "machine load row label" })`GPU`,
      node: <GpuRow gpu={gpu} />,
    });
    if (gpu.memoryTotalBytes !== undefined && gpu.memoryUsedBytes !== undefined) {
      rows.push({
        id: "vram",
        label: gt({ context: "machine load row label" })`VRAM`,
        node: (
          <UsageRow
            icon={MemoryStickIcon}
            label={gt({ context: "machine load row label" })`VRAM`}
            fill={percentOf(gpu.memoryUsedBytes / Math.max(1, gpu.memoryTotalBytes))}
            showBar={false}
            tone={null}
            muted
            value={`${formatBytes(gpu.memoryUsedBytes)} / ${formatBytes(gpu.memoryTotalBytes)}`}
            tooltip={
              <span className="text-foreground">
                {gpu.name ? gt`Graphics memory on ${{ name: gpu.name }}` : gt`Graphics memory`}
              </span>
            }
          />
        ),
      });
    }
  }
  rows.push({ id: "fps", label: gt({ context: "machine load row label" })`FPS`, node: <FpsRow /> });
  return (
    <ThreadDetailsSection
      headingId="thread-details-machine-load-heading"
      title={gt`Machine load`}
      showHeading={false}
      data-thread-details-compact-rows
    >
      <SortableMachineRows rows={rows} />
    </ThreadDetailsSection>
  );
}
