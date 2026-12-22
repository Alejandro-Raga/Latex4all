import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  CheckCircle2Icon,
  Grid2x2Icon,
  Grid2x2XIcon,
  RepeatIcon,
  PinIcon,
  ChevronLeftIcon,
  CalendarIcon,
  CalendarClockIcon,
  CheckIcon,
  FlagIcon,
  ChevronRightIcon,
  PlusIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import {
  outOfMatrix,
  shownTitle,
  withHiddenFields,
  withMatrix,
} from "@/lib/plan/matrix-opt";
import { openInVault } from "@/components/workspace/highlight-quote";
import { NoteMenuAt } from "@/components/workspace/topic-menu";
import { findNote } from "@/lib/vault/vault-index";
import { useVaultStore } from "@/stores/vault-store";
import { openToRead } from "./open-paper";
import { useBack } from "@/stores/back-store";
import { goToProject, inProject } from "@/stores/nav-store";
import { backToPlanner } from "@/lib/plan/plan-store";
import {
  ConferenceDetails,
  ConferenceMark,
  ConferenceToggle,
} from "./conference-parts";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { dayFromToday, dueLabel, spanLabel } from "@/lib/plan/dates";
import {
  daysLate,
  notesLines,
  notesText,
  OUTCOMES,
  type Priority,
  type Task,
  sectionName,
  pinsOf,
  timeParts,
  timeText,
  withPins,
} from "@/lib/plan/plan-file";
import {
  dueChange,
  extendedText,
  extendTo,
  extensionChoices,
  startChange,
} from "@/lib/plan/extend";
import { parseQuickAdd, type QuickTask } from "@/lib/plan/quick-add";
import { cn } from "@/lib/utils";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { DatePicker } from "./date-picker";
import { RepeatButton } from "./repeat-button";
import { DropMarker } from "./planner-dnd";

/** A priority's color: the checkbox's ring, the flag, a card's edge. */
/**
 * Fixed, not the theme's: a theme's chart colors can come out alike, and
 * priorities must always look different (red, orange, amber, blue).
 */
export const PRIORITY_COLOR: Record<Priority, string> = {
  0: "var(--muted-foreground)",
  1: "oklch(0.64 0.14 245)",
  2: "oklch(0.78 0.15 85)",
  3: "oklch(0.7 0.18 50)",
  4: "oklch(0.62 0.22 25)",
};
export const PRIORITY_LABEL: Record<Priority, string> = {
  0: "None",
  1: "Low",
  2: "Medium",
  3: "High",
  4: "Highest",
};

const TONE_CLASS = {
  overdue: "text-destructive",
  today: "text-primary",
  soon: "text-chart-1",
  later: "text-muted-foreground",
};

/** A round checkbox ringed in the task's priority color, as TickTick has. */
export function Check({
  done,
  priority,
  onToggle,
  small,
}: {
  done: boolean;
  priority: Priority;
  onToggle: () => void;
  small?: boolean;
}) {
  const color = PRIORITY_COLOR[priority];
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={done ? "Mark as not done" : "Mark as done"}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full border-[1.5px] transition-all hover:scale-110",
        small ? "size-3.5" : "size-[18px]",
      )}
      style={{
        borderColor: color,
        backgroundColor: done
          ? color
          : `color-mix(in srgb, ${color} 12%, transparent)`,
      }}
    >
      {done && <CheckIcon className="size-2.5 text-white" strokeWidth={3.5} />}
    </button>
  );
}

/** A title with [[links]] that open the note and [text](url) as its text. */
export function TitleText({ title: raw }: { title: string }) {
  const title = shownTitle(raw);
  const parts: ReactNode[] = [];
  const re =
    /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]|\[([^\]]*)\]\([^)]*\)|(?:^|(?<=\s))#([\p{L}\p{N}_/-]+)/gu;
  let last = 0;
  for (const m of title.matchAll(re)) {
    const at = m.index ?? 0;
    if (at > last) parts.push(title.slice(last, at));
    if (m[1]) {
      const name = m[1];
      parts.push(
        <button
          key={at}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            openInVault(name);
          }}
          className="text-primary underline-offset-2 hover:underline"
        >
          {m[2] ?? name}
        </button>,
      );
    } else if (m[3] !== undefined) {
      parts.push(m[3]);
    }
    // Tags show apart, as chips (see Tags).
    last = at + m[0].length;
  }
  if (last < title.length) parts.push(title.slice(last));
  return <>{parts}</>;
}

export function Tags({ title }: { title: string }) {
  const tags = [...title.matchAll(/(?:^|\s)#([\p{L}\p{N}_/-]+)/gu)]
    .map((m) => m[1])
    .filter((t) => !t.startsWith("reading/"));
  if (tags.length === 0) return null;
  return (
    <>
      {tags.map((t) => (
        <span
          key={t}
          className="rounded-full bg-primary/10 px-1.5 py-px text-[10px] text-primary"
        >
          {t}
        </span>
      ))}
    </>
  );
}

export function DueBadge({
  due,
  start,
  icon,
  plain,
  time,
}: {
  due: string;
  /** Its first day, when it lasts several (a conference): "13–16 Dec". */
  start?: string;
  icon?: boolean;
  /** Not a deadline (a start date): no warning colors. */
  plain?: boolean;
  /** Its time on the day ("10:00" or "10:00-11:00"), shown after it. */
  time?: string;
}) {
  const { label, tone } = start ? spanLabel(start, due) : dueLabel(due);
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 text-[11px] tabular-nums",
        plain ? "text-muted-foreground" : TONE_CLASS[tone],
      )}
      title={time ? `${label}, ${time.replace("-", "–")}` : undefined}
    >
      {icon && <CalendarIcon className="size-3" />}
      {label}
      {time && <span>{timeParts(time).start}</span>}
    </span>
  );
}

/** A task's time: from, and to if it has an end; cleared with ×. */
function TimeFields({
  time,
  onChange,
}: {
  time?: string;
  onChange: (time?: string) => void;
}) {
  const { start, end } = timeParts(time);
  const field =
    "h-7 rounded-md border border-border bg-transparent px-1.5 text-xs tabular-nums outline-none focus-visible:ring-1 focus-visible:ring-ring";
  return (
    <div className="mt-2 flex items-center gap-1.5 border-border border-t pt-2 text-xs">
      <span className="text-muted-foreground">Time</span>
      <input
        type="time"
        aria-label="Starts at"
        value={start ?? ""}
        onChange={(e) =>
          onChange(e.target.value ? timeText(e.target.value, end) : undefined)
        }
        className={field}
      />
      <span className="text-muted-foreground" aria-hidden>
        –
      </span>
      <input
        type="time"
        aria-label="Ends at"
        value={end ?? ""}
        disabled={!start}
        onChange={(e) =>
          start && onChange(timeText(start, e.target.value || undefined))
        }
        className={cn(field, !start && "opacity-50")}
      />
      {time && (
        <button
          type="button"
          onClick={() => onChange(undefined)}
          aria-label="No time"
          title="No time"
          className="ml-auto flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <XIcon className="size-3.5" />
        </button>
      )}
    </div>
  );
}

/**
 * Moving a deadline later on purpose: a few steps from the current date, or
 * one picked. The task keeps count, and its first date.
 */
export function ExtendButton({
  task,
  onChange,
}: {
  task: Task;
  onChange: (change: Partial<Task>) => void;
}) {
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  if (!task.due || task.done) return null;
  const due = task.due;
  const extend = (to: string) => {
    onChange(extendTo(task, to));
    setOpen(false);
    setPicking(false);
  };
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setPicking(false);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          title={extendedText(task) ?? "Extend the deadline"}
          aria-label="Extend the deadline"
          className={cn(
            "flex size-7 items-center justify-center rounded-md hover:bg-muted",
            task.extended ? "text-foreground" : "text-muted-foreground",
          )}
        >
          <CalendarClockIcon className="size-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-2">
        {picking ? (
          <DatePicker value={due} onPick={(d) => d && extend(d)} />
        ) : (
          <div className="w-52">
            <p className="px-2 pb-1 font-medium text-xs">Extend by</p>
            {extensionChoices(due).map((c) => (
              <button
                key={c.label}
                type="button"
                onClick={() => extend(c.to)}
                className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs hover:bg-muted"
              >
                {c.label}
                <span className="text-muted-foreground">
                  {dueLabel(c.to).label}
                </span>
              </button>
            ))}
            <button
              type="button"
              onClick={() => setPicking(true)}
              className="w-full rounded-md px-2 py-1.5 text-left text-xs hover:bg-muted"
            >
              Pick a date…
            </button>
            {task.extended && (
              <p className="border-border border-t px-2 pt-1.5 text-[11px] text-muted-foreground">
                {extendedText(task)}
              </p>
            )}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** "3 days late", for a task closed after its due date. */
export const lateText = (task: Task) => {
  // Dropped or replaced: never finished, so never late.
  if (task.outcome === "dropped" || task.outcome === "superseded") return null;
  const n = daysLate(task);
  return n === 0 ? null : n === 1 ? "1 day late" : `${n} days late`;
};

/** How a closed task ended (unless simply done) and how late. */
export function ClosedBadge({ task }: { task: Task }) {
  if (!task.done) return null;
  const how = task.outcome
    ? OUTCOMES.find((o) => o.value === task.outcome)?.label
    : null;
  const late = lateText(task);
  if (!how && !late) return null;
  return (
    <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
      {how && <span className="rounded bg-muted px-1.5 py-px">{how}</span>}
      {late && (
        <span className="text-amber-600 dark:text-amber-400">{late}</span>
      )}
    </span>
  );
}

/** For a closed task: how it ended (done, delegated, superseded, dropped). */
function OutcomePicker({
  task,
  onChange,
}: {
  task: Task;
  onChange: (change: Partial<Task>) => void;
}) {
  if (!task.done) return null;
  return (
    <Select
      value={task.outcome ?? "done"}
      onValueChange={(v) =>
        onChange({
          outcome: v === "done" ? undefined : (v as Task["outcome"]),
        })
      }
    >
      <SelectTrigger
        size="sm"
        className="h-7! w-auto border-0 px-2 text-xs shadow-none hover:bg-muted"
        title="How it ended"
        aria-label="How it ended"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {OUTCOMES.map((o) => (
          <SelectItem key={o.label} value={o.value ?? "done"}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Subtasks done, as a count and a thin bar. */
export function Progress({ subtasks }: { subtasks: Task[] }) {
  if (subtasks.length === 0) return null;
  const done = subtasks.filter((s) => s.done).length;
  return (
    <span className="flex items-center gap-1 text-[11px] text-muted-foreground tabular-nums">
      <span className="h-1 w-8 overflow-hidden rounded-full bg-muted">
        <span
          className="block h-full rounded-full bg-primary"
          style={{ width: `${(done / subtasks.length) * 100}%` }}
        />
      </span>
      {done}/{subtasks.length}
    </span>
  );
}

export interface TaskActions {
  toggle: () => void;
  toggleSub: (index: number) => void;
  change: (patch: Partial<Task>) => void;
  remove: () => void;
  /** The sections it can move to, and moving it there. */
  sections?: { index: number; title: string }[];
  section?: number;
  move?: (section: number) => void;
}

/** Where a task is from, in lists that gather several plans. */
export interface TaskContext {
  name: string;
  icon: ReactNode;
}

/** What a row needs to drag and take drops (see planner-dnd). */
export interface RowDnd {
  ref: (el: HTMLElement | null) => void;
  handlers: Record<string, unknown>;
  over: "before" | "inside" | "after" | null;
  dragging: boolean;
}

/**
 * One task in a list: checkbox, title, tags, where it's from, its date, and
 * its subtasks folded under it. A click selects it (its details open
 * beside), or in a narrow panel opens them below.
 */
export function TaskRow({
  task,
  actions,
  context,
  selected,
  onSelect,
  dnd,
  inline,
  subtasks,
  menu,
}: {
  task: Task;
  actions: TaskActions;
  context?: TaskContext;
  selected?: boolean;
  onSelect?: () => void;
  dnd?: RowDnd;
  /** Details open under the row (narrow panels). */
  inline?: boolean;
  /** Its subtasks, drawn as a tree under it. */
  subtasks?: ReactNode;
  /** Wraps the row in its right-click menu. */
  menu?: (row: ReactNode) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [folded, setFolded] = useState(false);
  const click = () => (inline ? setOpen(!open) : onSelect?.());
  const hasSubs = task.subtasks.length > 0;
  const row = (
    <div
      ref={dnd?.ref}
      {...(dnd?.handlers as React.HTMLAttributes<HTMLDivElement>)}
      role="button"
      tabIndex={0}
      onClick={click}
      onKeyDown={(e) => {
        if (e.key === "Enter") click();
      }}
      className={cn(
        "group relative flex cursor-default items-center gap-2.5 rounded-lg px-2 py-[7px] outline-none transition-colors",
        selected || open ? "bg-accent" : "hover:bg-muted/70",
        dnd?.over === "inside" && "bg-primary/10 ring-1 ring-primary/50",
        dnd?.dragging && "opacity-30",
      )}
    >
      <DropMarker zone={dnd?.over ?? null} />
      <span className="flex w-3 shrink-0 justify-center">
        {hasSubs && subtasks && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setFolded(!folded);
            }}
            aria-label={folded ? "Show subtasks" : "Hide subtasks"}
            className="text-muted-foreground hover:text-foreground"
          >
            <ChevronRightIcon
              className={cn(
                "size-3.5 transition-transform",
                !folded && "rotate-90",
              )}
            />
          </button>
        )}
      </span>
      <Check
        done={task.done}
        priority={task.priority}
        onToggle={actions.toggle}
      />
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "block truncate text-sm",
            task.done && "text-muted-foreground line-through",
          )}
        >
          <TitleText title={task.title} />
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-2">
        <ConferenceMark task={task} />
        <Tags title={task.title} />
        {(!subtasks || folded) && <Progress subtasks={task.subtasks} />}
        {context ? (
          // Lists that gather several plans: where each task is from, its
          // repeat and its date in fixed columns, lined up row under row.
          <>
            <span className="flex w-28 shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
              {context.icon}
              <span className="truncate">{context.name}</span>
            </span>
            <span className="flex w-3 shrink-0 justify-center">
              {task.repeat && (
                <RepeatIcon
                  className="size-3 text-muted-foreground"
                  aria-label={`Repeats ${task.repeat}`}
                />
              )}
            </span>
            {task.done ? (
              <ClosedBadge task={task} />
            ) : (
              <span className="flex min-w-[4.75rem] shrink-0 justify-end">
                {task.due && (
                  <DueBadge
                    due={task.due}
                    start={task.start}
                    time={task.time}
                    plain={!!task.conference}
                  />
                )}
              </span>
            )}
          </>
        ) : (
          <>
            {task.repeat && (
              <RepeatIcon
                className="size-3 shrink-0 text-muted-foreground"
                aria-label={`Repeats ${task.repeat}`}
              />
            )}
            {task.due && !task.done && (
              <DueBadge
                due={task.due}
                start={task.start}
                time={task.time}
                plain={!!task.conference}
              />
            )}
            <ClosedBadge task={task} />
          </>
        )}
      </span>
    </div>
  );
  return (
    <div>
      {menu ? menu(row) : row}
      {hasSubs && subtasks && !folded && (
        <div className="ml-[22px] border-border/70 border-l pl-1.5">
          {subtasks}
        </div>
      )}
      {inline && open && (
        <div className="px-2 pb-2">
          <TaskDetails task={task} actions={actions} />
        </div>
      )}
    </div>
  );
}

/** Choosing a due date: quick picks, a calendar, or none. */
export function DueButton({
  due,
  onChange,
  label = "Date",
  ariaLabel,
  open: openAsked,
  onOpenChange,
  quiet,
  plain,
  time,
  onTimeChange,
}: {
  /** Not a deadline (a start date): no warning colors. */
  plain?: boolean;
  due?: string;
  onChange: (due?: string) => void;
  /** A time on the day, set under the calendar (a task's; not a deadline's). */
  time?: string;
  onTimeChange?: (time?: string) => void;
  /** What it says when there's none ("Date", "Deadline"). */
  label?: string;
  /** Its name for screen readers, if not its label's. */
  ariaLabel?: string;
  /** Opened from elsewhere (a menu), and told when it closes. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Smaller and muted: a section's date, below its tasks' in weight. */
  quiet?: boolean;
}) {
  const [openHere, setOpenHere] = useState(false);
  const open = openAsked ?? openHere;
  const setOpen = (o: boolean) => {
    setOpenHere(o);
    onOpenChange?.(o);
  };
  const pick = (d?: string) => {
    onChange(d);
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "flex items-center gap-1.5 rounded-md hover:bg-muted",
            quiet ? "h-6 px-1.5 text-[11px]" : "h-7 px-2 text-xs",
          )}
          aria-label={ariaLabel ?? (label === "Date" ? "Due date" : label)}
        >
          {due && quiet ? (
            <span className="flex items-center gap-1 text-muted-foreground">
              Due <DueBadge due={due} />
            </span>
          ) : due ? (
            <>
              {label !== "Date" && (
                <span className="text-muted-foreground">{label}</span>
              )}
              <DueBadge due={due} icon plain={plain} time={time} />
            </>
          ) : (
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <CalendarIcon className="size-3.5" />
              {label}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-2">
        <DatePicker value={due} onPick={pick} />
        {/* The time, then the day: a day picked closes it, as always. */}
        {onTimeChange && <TimeFields time={time} onChange={onTimeChange} />}
      </PopoverContent>
    </Popover>
  );
}

export function PriorityButtons({
  priority,
  onChange,
}: {
  priority: Priority;
  onChange: (p: Priority) => void;
}) {
  return (
    <span className="flex items-center">
      {([4, 3, 2, 1, 0] as Priority[]).map((p) => (
        <button
          key={p}
          type="button"
          onClick={() => onChange(p)}
          title={`${PRIORITY_LABEL[p]} priority`}
          aria-label={`${PRIORITY_LABEL[p]} priority`}
          aria-pressed={priority === p}
          className={cn(
            "flex size-7 items-center justify-center rounded-md",
            priority === p ? "bg-muted" : "hover:bg-muted/70",
          )}
        >
          <FlagIcon
            className="size-3.5"
            style={{ color: PRIORITY_COLOR[p] }}
            fill={p ? PRIORITY_COLOR[p] : "none"}
          />
        </button>
      ))}
    </span>
  );
}

/** A textarea that grows with what's in it. */
function Grow(
  props: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string },
) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${el.scrollHeight}px`;
  }, [props.value]);
  return <textarea ref={ref} rows={1} {...props} />;
}

/** A task's details: title, date, priority, description, subtasks. */
export function TaskDetails({
  task,
  actions,
  footer,
  onClose,
  onOpenSub,
  parent,
}: {
  task: Task;
  actions: TaskActions;
  footer?: ReactNode;
  onClose?: () => void;
  /** Opens a subtask as a task of its own, here. */
  onOpenSub?: (index: number) => void;
  /** The task this one is under, to go back up. */
  parent?: { title: string; open: () => void };
}) {
  // Shown without the matrix marker; kept on it when saved.
  const visible = shownTitle(task.title);
  const leftOut = outOfMatrix(task);
  const [title, setTitle] = useState(visible);
  const [notes, setNotes] = useState(notesText(task));
  const [newSub, setNewSub] = useState("");
  useEffect(() => setTitle(visible), [visible]);
  useEffect(() => setNotes(notesText(task)), [task.notes.join("\n")]);
  const saveTitle = () => {
    const next = title.replace(/\s+/g, " ").trim();
    if (next && next !== visible)
      actions.change({ title: withHiddenFields(next, task.title) });
    else setTitle(visible);
  };
  const saveNotes = () => {
    if (notes.trim() !== notesText(task)) {
      actions.change({ notes: notesLines(notes, pinsOf(task)) });
    }
  };
  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* A task with a date fills the row: priority and Close then go
          under, on the right, instead of past the panel's edge. */}
      <div className="flex flex-wrap items-center gap-1 border-border border-b px-3 py-2">
        <Check
          done={task.done}
          priority={task.priority}
          onToggle={actions.toggle}
        />
        <OutcomePicker task={task} onChange={actions.change} />
        {task.done && lateText(task) && (
          <span className="text-[11px] text-amber-600 dark:text-amber-400">
            {lateText(task)}
          </span>
        )}
        <span className="mx-1 h-4 w-px bg-border" />
        {/* Several days long (a conference): from this day to the date. */}
        {(task.due || task.start) && (
          <DueButton
            label="Starts"
            ariaLabel="Start date"
            plain
            due={task.start}
            onChange={(start) => actions.change(startChange(task, start))}
          />
        )}
        <DueButton
          due={task.due}
          label={task.start ? "Ends" : "Date"}
          ariaLabel={task.start ? "End date" : undefined}
          onChange={(due) => actions.change(dueChange(due, task.start))}
          // Finished, or a conference's days: its date no warning.
          plain={task.done || !!task.conference}
          time={task.time}
          // A time needs a day: today, if it has none yet.
          onTimeChange={(time) =>
            actions.change(
              time && !task.due ? { time, due: dayFromToday(0) } : { time },
            )
          }
        />
        <ExtendButton task={task} onChange={actions.change} />
        <RepeatButton
          repeat={task.repeat}
          due={task.due}
          onChange={(repeat) =>
            actions.change(
              repeat && !task.due
                ? { repeat, due: dayFromToday(0) }
                : { repeat },
            )
          }
        />
        <button
          type="button"
          onClick={() =>
            actions.change({ title: withMatrix(task.title, !leftOut) })
          }
          aria-pressed={!leftOut}
          title={leftOut ? "Show in the matrix" : "Leave out of the matrix"}
          aria-label={
            leftOut ? "Show in the matrix" : "Leave out of the matrix"
          }
          className={cn(
            "flex size-7 items-center justify-center rounded-md hover:bg-muted",
            leftOut
              ? "text-muted-foreground/60 hover:text-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {leftOut ? (
            <Grid2x2XIcon className="size-4" />
          ) : (
            <Grid2x2Icon className="size-4" />
          )}
        </button>
        {!parent && <ConferenceToggle task={task} onChange={actions.change} />}
        <div className="ml-auto flex items-center">
          <PriorityButtons
            priority={task.priority}
            onChange={(priority) => actions.change({ priority })}
          />
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              title="Close"
              aria-label="Close"
              className="ml-1 flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <XIcon className="size-4" />
            </button>
          )}
        </div>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3">
        {parent && (
          <button
            type="button"
            onClick={parent.open}
            className="flex max-w-full items-center gap-1 text-muted-foreground text-xs hover:text-foreground"
          >
            <ChevronLeftIcon className="size-3.5 shrink-0" />
            <span className="truncate">{parent.title}</span>
          </button>
        )}
        <Grow
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={saveTitle}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.currentTarget.blur();
            }
            if (e.key === "Escape") setTitle(visible);
          }}
          aria-label="Task"
          className={cn(
            "w-full resize-none bg-transparent font-medium text-base leading-snug outline-none",
            task.done && "text-muted-foreground line-through",
          )}
        />
        {task.extended && (
          <p className="-mt-2 text-[11px] text-muted-foreground">
            {extendedText(task)}
          </p>
        )}
        <Grow
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          onBlur={saveNotes}
          placeholder="Add a description"
          aria-label="Description"
          className="min-h-12 w-full resize-none bg-transparent text-muted-foreground text-sm leading-relaxed outline-none placeholder:text-muted-foreground/60"
        />
        <Pins
          pins={pinsOf(task)}
          onChange={(pins) => actions.change({ notes: withPins(task, pins) })}
        />
        {task.conference ? (
          <ConferenceDetails
            task={task}
            onChange={actions.change}
            onToggleSub={actions.toggleSub}
            onOpenSub={onOpenSub}
          />
        ) : (
          <div className="space-y-0.5">
            {task.subtasks.map((s, i) => (
              <div
                key={`${i}-${s.title}`}
                className="group flex items-center gap-2 rounded-md px-1 py-1 hover:bg-muted/60"
              >
                <Check
                  small
                  done={s.done}
                  priority={s.priority}
                  onToggle={() => actions.toggleSub(i)}
                />
                <button
                  type="button"
                  onClick={() => onOpenSub?.(i)}
                  disabled={!onOpenSub}
                  title={onOpenSub ? "Open it" : undefined}
                  className={cn(
                    "min-w-0 flex-1 text-left text-sm",
                    s.done && "text-muted-foreground line-through",
                  )}
                >
                  <TitleText title={s.title} />
                </button>
                {s.subtasks.length > 0 && <Progress subtasks={s.subtasks} />}
                {s.due && !s.done && (
                  <DueBadge due={s.due} start={s.start} time={s.time} />
                )}
                <button
                  type="button"
                  onClick={() =>
                    actions.change({
                      subtasks: task.subtasks.filter((_, j) => j !== i),
                    })
                  }
                  aria-label="Remove subtask"
                  className="text-muted-foreground/0 hover:text-foreground group-hover:text-muted-foreground"
                >
                  <XIcon className="size-3.5" />
                </button>
              </div>
            ))}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const text = newSub.trim();
                if (!text) return;
                actions.change({
                  subtasks: [
                    ...task.subtasks,
                    {
                      done: false,
                      title: text,
                      priority: 0,
                      subtasks: [],
                      notes: [],
                    },
                  ],
                });
                setNewSub("");
              }}
              className="flex items-center gap-2 px-1 py-1"
            >
              <PlusIcon className="size-3.5 text-muted-foreground" />
              <input
                value={newSub}
                onChange={(e) => setNewSub(e.target.value)}
                placeholder="Add subtask"
                aria-label="Add subtask"
                className="h-6 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              />
            </form>
          </div>
        )}
      </div>
      <div className="flex items-center gap-2 border-border border-t px-3 py-2 text-xs">
        {footer}
        {actions.sections && actions.move && actions.sections.length > 1 && (
          <select
            value={actions.section}
            onChange={(e) => actions.move?.(Number(e.target.value))}
            aria-label="Section"
            className="h-7 rounded-md border border-input bg-background px-1.5 text-xs"
          >
            {actions.sections.map((s) => (
              <option key={s.index} value={s.index}>
                {sectionName(s.title)}
              </option>
            ))}
          </select>
        )}
        <span className="flex-1" />
        <button
          type="button"
          onClick={actions.remove}
          title="Delete task"
          aria-label="Delete task"
          className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
        >
          <Trash2Icon className="size-3.5" />
        </button>
      </div>
    </div>
  );
}

/**
 * The quick-add box: a task typed as said ("Draft the intro friday !high");
 * what it understood shows underneath before adding.
 */
export function QuickAdd({
  onAdd,
  placeholder = "Add a task, like “Draft the intro friday !high”",
  defaults,
  autoFocus,
  className,
  onDone,
}: {
  onAdd: (task: QuickTask) => void | Promise<void>;
  /** Left empty (Escape, or a click away): the box can go. */
  onDone?: () => void;
  placeholder?: string;
  /** A due date for tasks that name none (Today's list: today). */
  defaults?: { due?: string };
  autoFocus?: boolean;
  className?: string;
}) {
  const [text, setText] = useState("");
  const parsed = text.trim() ? parseQuickAdd(text) : null;
  // A time needs a day: the one said, the list's, or today.
  const due =
    parsed?.due ??
    defaults?.due ??
    (parsed?.time ? dayFromToday(0) : undefined);
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!parsed?.title) return;
        await onAdd({ ...parsed, due });
        setText("");
      }}
      className={cn(
        "rounded-lg border border-transparent bg-muted/60 transition-colors focus-within:border-ring focus-within:bg-background",
        className,
      )}
    >
      <div className="flex items-center gap-2 px-2.5">
        <PlusIcon className="size-4 shrink-0 text-primary" />
        <input
          // biome-ignore lint/a11y/noAutofocus: the list opens to add.
          autoFocus={autoFocus}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && onDone) {
              e.stopPropagation();
              setText("");
              onDone();
            }
          }}
          onBlur={() => !text.trim() && onDone?.()}
          placeholder={placeholder}
          aria-label="Add a task"
          className="h-9 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        />
      </div>
      {parsed && (
        <div className="flex items-center gap-2 px-2.5 pb-1.5 text-[11px] text-muted-foreground">
          {
            <>
              {due && <DueBadge due={due} start={parsed.start} icon />}
              {parsed.priority > 0 && (
                <span className="flex items-center gap-1">
                  <FlagIcon
                    className="size-3"
                    style={{ color: PRIORITY_COLOR[parsed.priority] }}
                    fill={PRIORITY_COLOR[parsed.priority]}
                  />
                  {PRIORITY_LABEL[parsed.priority]}
                </span>
              )}
              <span className="ml-auto">Enter to add</span>
            </>
          }
        </div>
      )}
    </form>
  );
}

/** A project's priority: a flag that opens the choices. */
export function PriorityMenu({
  priority,
  onChange,
  done,
  onDone,
}: {
  priority: Priority;
  onChange: (p: Priority) => void;
  /** A project: finished, or not. */
  done?: boolean;
  onDone?: (done: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Priority"
          className="flex h-7 items-center gap-1.5 rounded-md px-2 text-xs hover:bg-muted"
        >
          {done ? (
            <CheckCircle2Icon className="size-3.5 text-emerald-600" />
          ) : (
            <FlagIcon
              className="size-3.5"
              style={{ color: PRIORITY_COLOR[priority] }}
              fill={priority ? PRIORITY_COLOR[priority] : "none"}
            />
          )}
          <span className={cn(!priority && !done && "text-muted-foreground")}>
            {done
              ? "Completed"
              : priority
                ? PRIORITY_LABEL[priority]
                : "Priority"}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-1">
        <PriorityButtons
          priority={priority}
          onChange={(p) => {
            onChange(p);
            setOpen(false);
          }}
        />
        {onDone && (
          <>
            <div className="my-1 h-px bg-border" />
            <button
              type="button"
              onClick={() => {
                onDone(!done);
                setOpen(false);
              }}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-muted"
            >
              <CheckCircle2Icon className="size-3.5 text-emerald-600" />
              {done ? "Not completed" : "Mark as completed"}
            </button>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** Papers, ideas and topics pinned to a task: open one, pin more. */
export function Pins({
  pins,
  onChange,
  pickNow,
  onPicked,
}: {
  pins: string[];
  onChange: (pins: string[]) => void;
  /** Opens the note list at once (asked for from a menu). */
  pickNow?: boolean;
  onPicked?: () => void;
}) {
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const pinButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!pickNow) return;
    const r = pinButton.current?.getBoundingClientRect();
    if (r) setAt({ left: r.left, top: r.bottom + 4 });
  }, [pickNow]);
  const index = useVaultStore((s) => s.index);
  const titleOf = (name: string) =>
    (index && findNote(index, name)?.title) || name;
  // A project's note opens the project; a paper opens to read.
  const projectOf = (name: string) => {
    const root = index && findNote(index, name)?.frontmatter.project;
    return typeof root === "string" && root ? root : null;
  };
  const paperOf = (name: string) => {
    const note = index ? findNote(index, name) : undefined;
    return note?.kind === "paper" && note.zoteroKey
      ? { key: note.zoteroKey, title: note.title }
      : null;
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {pins.map((p) => (
        <span
          key={p}
          className="group/pin flex max-w-full items-center gap-1 rounded-full border border-border bg-muted/50 py-0.5 pr-1 pl-2 text-xs"
        >
          <PinIcon className="size-3 shrink-0 text-muted-foreground" />
          <button
            type="button"
            onClick={() => openInVault(p)}
            className="min-w-0 truncate hover:underline"
          >
            {titleOf(p)}
          </button>
          {projectOf(p) && (
            <button
              type="button"
              title="Open the project"
              aria-label={`Open the project ${titleOf(p)}`}
              onClick={async () => {
                const root = projectOf(p) as string;
                const fromPlanner = !inProject();
                await goToProject(root);
                if (fromPlanner) {
                  useBack.getState().set("Back to Planner", backToPlanner);
                }
              }}
              className="rounded px-1 font-medium text-[11px] text-primary hover:bg-primary/10"
            >
              Open
            </button>
          )}
          {paperOf(p) && (
            <button
              type="button"
              title="Read it"
              aria-label={`Read ${titleOf(p)}`}
              onClick={() => {
                const paper = paperOf(p);
                if (!paper) return;
                if (!inProject()) {
                  useBack.getState().set("Back to Planner", backToPlanner);
                }
                openToRead(paper.key, paper.title);
              }}
              className="rounded px-1 font-medium text-[11px] text-primary hover:bg-primary/10"
            >
              Read
            </button>
          )}
          <button
            type="button"
            aria-label={`Unpin ${titleOf(p)}`}
            onClick={() => onChange(pins.filter((x) => x !== p))}
            className="text-muted-foreground opacity-0 hover:text-foreground group-hover/pin:opacity-100"
          >
            <XIcon className="size-3" />
          </button>
        </span>
      ))}
      <button
        ref={pinButton}
        type="button"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setAt({ left: r.left, top: r.bottom + 4 });
        }}
        className="flex items-center gap-1 rounded-full px-2 py-0.5 text-muted-foreground text-xs hover:bg-muted hover:text-foreground"
      >
        <PinIcon className="size-3" />
        Pin a note
      </button>
      {at && (
        <NoteMenuAt
          anchor={at}
          label="Pin a note"
          done={(n) => pins.includes(n.name)}
          onClose={() => {
            setAt(null);
            onPicked?.();
          }}
          onPick={(name) => onChange([...pins, name])}
        />
      )}
    </div>
  );
}
