import "./ThreadDetailsRail.css";
import { T, useGT, useMessages } from "gt-react";
import {
  type ComponentType,
  type MouseEvent,
  type ReactNode,
  type WheelEvent as ReactWheelEvent,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { observeResize } from "~/lib/observeResize";
import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToFirstScrollableAncestor, restrictToHorizontalAxis } from "@dnd-kit/modifiers";
import {
  arrayMove,
  horizontalListSortingStrategy,
  SortableContext,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  ActivityIcon,
  BrainIcon,
  ClockIcon,
  FileDiffIcon,
  FolderGit2Icon,
  FolderIcon,
  GaugeIcon,
  GitBranchIcon,
  GitCommitHorizontalIcon,
  GitForkIcon,
  ListChecksIcon,
  MessageSquareIcon,
  MonitorIcon,
  ServerIcon,
  SlidersHorizontalIcon,
  SquareArrowOutUpRightIcon,
  ZapIcon,
} from "~/classicIcons";
import { Menu, MenuPopup } from "../ui/menu";
import { ThreadDetailsItemsMenuItems } from "./ThreadDetailsItemsMenu";
import {
  THREAD_DETAILS_ITEMS,
  type ThreadDetailsItemId,
  type ThreadDetailsVisibility,
} from "./threadDetailsItems";

// Local change: thread details as a row of small icons in the sidebar, one per item ticked in
// "Show in thread details", in that menu's order. Hovering an icon opens its popup above the row;
// clicking keeps it open until a click elsewhere. Clicking the row itself, right-clicking it, or
// its sliders button opens the same "Show in thread details" menu.

const ICONS: Record<ThreadDetailsItemId, ComponentType<{ className?: string }>> = {
  environment: MonitorIcon,
  workspace: FolderIcon,
  openIn: SquareArrowOutUpRightIcon,
  scripts: ZapIcon,
  branch: GitBranchIcon,
  gitActions: GitCommitHorizontalIcon,
  repositories: FolderGit2Icon,
  changes: FileDiffIcon,
  servers: ServerIcon,
  automations: ClockIcon,
  lineage: GitForkIcon,
  sideChats: MessageSquareIcon,
  tasks: ListChecksIcon,
  usage: GaugeIcon,
  context: BrainIcon,
  machineLoad: ActivityIcon,
};

const SURFACE: Partial<Record<ThreadDetailsItemId, "rows" | "meters">> = {
  workspace: "rows",
  openIn: "rows",
  scripts: "rows",
  branch: "rows",
  gitActions: "rows",
  repositories: "rows",
  changes: "rows",
  usage: "meters",
  context: "meters",
  machineLoad: "meters",
};

const CLOSE_DELAY_MS = 220;
const DRAG_MODIFIERS = [restrictToHorizontalAxis, restrictToFirstScrollableAncestor];

// The icons' own order, kept on this device. Items missing from it keep the menu's order after it.
const ORDER_KEY = "classic.threadDetailsRail.order";
function readRailOrder(): ThreadDetailsItemId[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(ORDER_KEY) ?? "[]");
    const known = new Set<string>(THREAD_DETAILS_ITEMS.map((item) => item.id));
    return Array.isArray(parsed)
      ? parsed.filter((id): id is ThreadDetailsItemId => typeof id === "string" && known.has(id))
      : [];
  } catch {
    return [];
  }
}
function saveRailOrder(order: ReadonlyArray<ThreadDetailsItemId>) {
  try {
    window.localStorage.setItem(ORDER_KEY, JSON.stringify(order));
  } catch {
    // A blocked storage only forgets the order.
  }
}
function arrangeRail(saved: ReadonlyArray<ThreadDetailsItemId>): ThreadDetailsItemId[] {
  const rest = THREAD_DETAILS_ITEMS.map((item) => item.id).filter((id) => !saved.includes(id));
  return [...saved, ...rest];
}

function RailIcon(props: {
  readonly id: ThreadDetailsItemId;
  readonly label: string;
  readonly active: boolean;
  readonly empty: boolean;
  readonly onShow: () => void;
  readonly onPress: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: props.id,
  });
  const Icon = ICONS[props.id];
  return (
    <button
      ref={setNodeRef}
      type="button"
      data-active={props.active || undefined}
      data-empty={props.empty || undefined}
      data-dragging={isDragging || undefined}
      aria-label={props.label}
      aria-expanded={props.active}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      {...attributes}
      {...listeners}
      aria-roledescription="sortable"
      onPointerEnter={props.onShow}
      onFocus={props.onShow}
      onClick={props.onPress}
    >
      <Icon className="size-3.5" />
    </button>
  );
}

// The sidebar registers where the rail goes; the chat view, which owns the content, fills it.
let slot: HTMLElement | null = null;
const listeners = new Set<() => void>();
export function registerThreadDetailsRailSlot(element: HTMLElement | null) {
  if (slot === element) return;
  slot = element;
  for (const listener of listeners) listener();
}
function subscribeSlot(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function readSlot() {
  return slot;
}

export function ThreadDetailsRail(props: {
  readonly visible: ThreadDetailsVisibility;
  /** What each item's popup shows; null when the item has nothing for this thread. */
  readonly items: Readonly<Record<ThreadDetailsItemId, ReactNode>>;
}) {
  const target = useSyncExternalStore(subscribeSlot, readSlot, () => null);
  const m = useMessages();
  const gt = useGT();
  const [openId, setOpenId] = useState<ThreadDetailsItemId | null>(null);
  const [pinned, setPinned] = useState(false);
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const closeTimer = useRef<number | null>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<{ left: number; bottom: number; width: number } | null>(
    null,
  );

  const [railOrder, setRailOrder] = useState(() => arrangeRail(readRailOrder()));
  const [dragging, setDragging] = useState(false);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const picked = railOrder
    .filter((id) => props.visible[id])
    .map((id) => THREAD_DETAILS_ITEMS.find((item) => item.id === id)!);
  const onDragEnd = (event: DragEndEvent) => {
    setDragging(false);
    markDragged();
    if (event.over === null || event.active.id === event.over.id) return;
    const from = railOrder.indexOf(event.active.id as ThreadDetailsItemId);
    const to = railOrder.indexOf(event.over.id as ThreadDetailsItemId);
    const next = arrayMove(railOrder, from, to);
    setRailOrder(next);
    saveRailOrder(next);
  };
  const scrollerRef = useRef<HTMLDivElement>(null);
  // The release that ends a drag must not also open the icon's popup.
  const justDragged = useRef(false);
  const markDragged = () => {
    justDragged.current = true;
    window.setTimeout(() => (justDragged.current = false), 0);
  };
  // A mouse wheel scrolls the one-line row sideways.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- binds a non-passive wheel listener to the row
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const onWheel = (event: WheelEvent) => {
      if (scroller.scrollWidth <= scroller.clientWidth || Math.abs(event.deltaX) > 0) return;
      event.preventDefault();
      scroller.scrollLeft += event.deltaY;
    };
    scroller.addEventListener("wheel", onWheel, { passive: false });
    return () => scroller.removeEventListener("wheel", onWheel);
  });
  const open = openId !== null && props.visible[openId] ? openId : null;

  const cancelClose = () => {
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    closeTimer.current = null;
  };
  const scheduleClose = () => {
    if (pinned) return;
    cancelClose();
    closeTimer.current = window.setTimeout(() => setOpenId(null), CLOSE_DELAY_MS);
  };
  const closeNow = () => {
    cancelClose();
    setOpenId(null);
    setPinned(false);
  };
  const measureAnchor = () => {
    const rail = railRef.current;
    if (!rail) return;
    const rect = rail.getBoundingClientRect();
    setAnchor({ left: rect.left, bottom: window.innerHeight - rect.top + 6, width: rect.width });
  };
  const show = (id: ThreadDetailsItemId) => {
    if (menuAt !== null || dragging) return;
    cancelClose();
    measureAnchor();
    if (openId !== id) setPinned(false);
    setOpenId(id);
  };
  const openMenu = (event: MouseEvent) => {
    event.preventDefault();
    // A pinned popup only hides while the menu is open, then comes back.
    if (pinned) cancelClose();
    else closeNow();
    setMenuAt({ x: event.clientX, y: event.clientY });
  };

  // A pinned popup stays open through clicks anywhere else; only its icon (or Escape) closes it.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for Escape while a popup is open
  useEffect(() => {
    if (open === null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpenId(null);
      setPinned(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  // The popup follows the rail while open: resizing the sidebar or the window re-measures it.
  const isOpen = open !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observes the rail's size while a popup is open
  useEffect(() => {
    const rail = railRef.current;
    if (!isOpen || !rail) return;
    const measure = () => {
      const rect = rail.getBoundingClientRect();
      setAnchor({ left: rect.left, bottom: window.innerHeight - rect.top + 6, width: rect.width });
    };
    const stopObserving = observeResize(rail, measure);
    window.addEventListener("resize", measure);
    // Closing the sidebar the rail sits in closes the popup too; it lives on the page body,
    // so it would otherwise stay up on its own.
    const sidebar = rail.closest<HTMLElement>('[data-slot="sidebar"]');
    const sidebarWatch = new MutationObserver(() => {
      if (
        sidebar === null ||
        sidebar.dataset.state === "collapsed" ||
        sidebar.hasAttribute("data-closed") ||
        sidebar.hasAttribute("data-ending-style") ||
        sidebar.hidden
      ) {
        setOpenId(null);
        setPinned(false);
      }
    });
    if (sidebar) {
      sidebarWatch.observe(sidebar, {
        attributes: true,
        attributeFilter: ["data-state", "data-closed", "data-ending-style", "hidden"],
      });
    }
    return () => {
      stopObserving();
      window.removeEventListener("resize", measure);
      sidebarWatch.disconnect();
    };
  }, [isOpen]);

  // The wheel over the popup scrolls whatever sits under it (the thread list) once the
  // popup itself has nothing left to scroll that way.
  const forwardWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    const card = event.currentTarget.querySelector<HTMLElement>("[data-thread-details-card]");
    if (card) {
      const canScroll =
        event.deltaY < 0
          ? card.scrollTop > 0
          : card.scrollTop + card.clientHeight < card.scrollHeight - 1;
      if (canScroll) return;
    }
    const popup = event.currentTarget;
    const previous = popup.style.pointerEvents;
    popup.style.pointerEvents = "none";
    let below = document.elementFromPoint(event.clientX, event.clientY);
    popup.style.pointerEvents = previous;
    while (below instanceof HTMLElement) {
      const { overflowY } = getComputedStyle(below);
      if (
        (overflowY === "auto" || overflowY === "scroll") &&
        below.scrollHeight > below.clientHeight
      ) {
        below.scrollBy({ top: event.deltaY, left: event.deltaX });
        return;
      }
      below = below.parentElement;
    }
  };

  if (!target) return null;

  const popupBody = (id: ThreadDetailsItemId) => {
    const content = props.items[id];
    if (content == null) {
      return (
        <div data-thread-details-rail-empty>
          <T>Nothing to show for this thread.</T>
        </div>
      );
    }
    const block = (
      <div data-thread-details-block-id={id}>
        <div data-thread-details-block>{content}</div>
      </div>
    );
    const surface = SURFACE[id];
    return surface ? (
      <section data-workspace-tray className="flex flex-col">
        <div
          data-workspace-rows={surface === "rows" || undefined}
          data-workspace-meters={surface === "meters" || undefined}
          className={surface === "meters" ? "flex flex-col gap-0.5" : undefined}
        >
          {block}
        </div>
      </section>
    ) : (
      block
    );
  };

  return createPortal(
    <>
      <div
        ref={railRef}
        data-thread-details-rail
        role="toolbar"
        aria-label={gt`Thread details`}
        onPointerLeave={scheduleClose}
        onPointerEnter={cancelClose}
        onContextMenu={openMenu}
        onClick={(event) => {
          // The row's empty space opens the menu; the icons open their own popups.
          if (event.target === event.currentTarget || event.target === scrollerRef.current)
            openMenu(event);
        }}
      >
        <div ref={scrollerRef} data-thread-details-rail-scroller>
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            modifiers={DRAG_MODIFIERS}
            onDragStart={() => {
              setDragging(true);
              closeNow();
            }}
            onDragEnd={onDragEnd}
            onDragCancel={() => {
              setDragging(false);
              markDragged();
            }}
          >
            <SortableContext
              items={picked.map((item) => item.id)}
              strategy={horizontalListSortingStrategy}
            >
              {picked.map((item) => (
                <RailIcon
                  key={item.id}
                  id={item.id}
                  label={m(item.label)}
                  active={open === item.id}
                  empty={props.items[item.id] == null}
                  // A pinned popup stays put: hovering other icons doesn't replace it.
                  onShow={() => {
                    if (!pinned) show(item.id);
                  }}
                  onPress={() => {
                    if (justDragged.current) return;
                    if (open === item.id && pinned) {
                      closeNow();
                    } else {
                      show(item.id);
                      setPinned(true);
                    }
                  }}
                />
              ))}
            </SortableContext>
          </DndContext>
        </div>
        <button
          type="button"
          data-thread-details-rail-menu
          aria-label={gt`Choose what to show`}
          onClick={openMenu}
        >
          <SlidersHorizontalIcon className="size-3.5" />
        </button>
      </div>
      {open !== null && anchor !== null && menuAt === null
        ? createPortal(
            <div
              ref={popupRef}
              data-thread-details-rail-popup
              style={{
                left: anchor.left,
                bottom: anchor.bottom,
                width: anchor.width,
              }}
              onPointerEnter={cancelClose}
              onPointerLeave={scheduleClose}
              onWheel={forwardWheel}
              // Using a control inside keeps the popup up, so its menus and fields stay usable.
              onPointerDown={() => setPinned(true)}
            >
              <div
                data-thread-details-card
                className="dropdown-glass isolate grid max-h-[60dvh] overflow-auto rounded-2xl"
              >
                <div data-thread-details-rail-title>
                  {m(THREAD_DETAILS_ITEMS.find((item) => item.id === open)!.label)}
                </div>
                <div data-details-stack className="flex flex-col">
                  {popupBody(open)}
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
      <Menu open={menuAt !== null} onOpenChange={(next) => !next && setMenuAt(null)}>
        <MenuPopup
          anchor={
            menuAt
              ? { getBoundingClientRect: () => new DOMRect(menuAt.x, menuAt.y, 0, 0) }
              : undefined
          }
          align="start"
          side="top"
        >
          <ThreadDetailsItemsMenuItems />
        </MenuPopup>
      </Menu>
    </>,
    target,
  );
}
