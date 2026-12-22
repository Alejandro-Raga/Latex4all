/**
 * A conference task's own parts in its details: the switch that makes a
 * task a conference, and what a conference has besides a task's — its
 * website and place, its deadlines (its dated subtasks) and requirements
 * (the undated ones).
 */
import { useEffect, useState } from "react";
import {
  ExternalLinkIcon,
  GlobeIcon,
  MapPinIcon,
  PlusIcon,
  PresentationIcon,
  XIcon,
} from "lucide-react";
import { open as shellOpen } from "@tauri-apps/plugin-shell";
import type { Conference, Task } from "@/lib/plan/plan-file";
import { cn } from "@/lib/utils";
import { Check, DueBadge, DueButton, TitleText } from "./task-parts";

const blank = (title: string, due?: string): Task => ({
  done: false,
  title,
  priority: 0,
  ...(due ? { due } : {}),
  subtasks: [],
  notes: [],
});

/** "icis2027.org/cfp" → "https://icis2027.org/cfp": a link that opens. */
export function webLink(text: string): string | undefined {
  const t = text.trim();
  if (!t) return undefined;
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`;
}

export function openWebsite(url: string) {
  void shellOpen(url).catch(() => window.open(url, "_blank"));
}

/** The header's switch: a plain task, or a conference. */
export function ConferenceToggle({
  task,
  onChange,
}: {
  task: Task;
  onChange: (patch: Partial<Task>) => void;
}) {
  const on = !!task.conference;
  return (
    <button
      type="button"
      onClick={() => onChange({ conference: on ? undefined : {} })}
      aria-pressed={on}
      title={on ? "Make it a plain task" : "Make it a conference"}
      aria-label={on ? "Make it a plain task" : "Make it a conference"}
      className={cn(
        "flex size-7 items-center justify-center rounded-md hover:bg-muted",
        on
          ? "bg-muted text-[var(--pl-pink)]"
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      <PresentationIcon className="size-4" />
    </button>
  );
}

/** A one-line field saved when left. */
function Field({
  icon,
  value,
  placeholder,
  label,
  onSave,
  after,
}: {
  icon: React.ReactNode;
  value: string;
  placeholder: string;
  label: string;
  onSave: (value: string) => void;
  after?: React.ReactNode;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <div className="flex items-center gap-2 text-sm">
      <span className="text-muted-foreground">{icon}</span>
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => text.trim() !== value && onSave(text.trim())}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") setText(value);
        }}
        placeholder={placeholder}
        aria-label={label}
        className="h-7 min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground/60"
      />
      {after}
    </div>
  );
}

function Heading({ children }: { children: React.ReactNode }) {
  return (
    <p className="pt-1 font-semibold text-[11px] text-muted-foreground uppercase tracking-wide">
      {children}
    </p>
  );
}

/**
 * A conference's details. Its subtasks are shown here, in two lists:
 * deadlines, by date, and requirements, as a checklist.
 */
export function ConferenceDetails({
  task,
  onChange,
  onToggleSub,
  onOpenSub,
}: {
  task: Task;
  onChange: (patch: Partial<Task>) => void;
  onToggleSub: (index: number) => void;
  onOpenSub?: (index: number) => void;
}) {
  const conf: Conference = task.conference ?? {};
  const setConf = (patch: Partial<Conference>) => {
    const next = { ...conf, ...patch };
    if (!next.url) delete next.url;
    if (!next.place) delete next.place;
    onChange({ conference: next });
  };
  const subs = task.subtasks.map((s, i) => ({ s, i }));
  const deadlines = subs
    .filter(({ s }) => s.due)
    .sort((a, b) => (a.s.due as string).localeCompare(b.s.due as string));
  const requirements = subs.filter(({ s }) => !s.due);
  const remove = (i: number) =>
    onChange({ subtasks: task.subtasks.filter((_, j) => j !== i) });
  const setSub = (i: number, patch: Partial<Task>) =>
    onChange({
      subtasks: task.subtasks.map((s, j) => (j === i ? { ...s, ...patch } : s)),
    });
  const add = (sub: Task) => onChange({ subtasks: [...task.subtasks, sub] });

  const [deadline, setDeadline] = useState("");
  const [deadlineDue, setDeadlineDue] = useState<string | undefined>();
  // Enter with no date yet: the calendar opens to pick it.
  const [picking, setPicking] = useState(false);
  const [requirement, setRequirement] = useState("");

  const row = ({ s, i }: { s: Task; i: number }, dated: boolean) => (
    <div
      key={`${i}-${s.title}`}
      className="group flex items-center gap-2 rounded-md px-1 py-1 hover:bg-muted/60"
    >
      <Check
        small
        done={s.done}
        priority={s.priority}
        onToggle={() => onToggleSub(i)}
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
      {dated &&
        (s.done ? (
          <DueBadge due={s.due as string} />
        ) : (
          <DueButton
            due={s.due}
            label="Date"
            onChange={(due) => setSub(i, { due })}
          />
        ))}
      <button
        type="button"
        onClick={() => remove(i)}
        aria-label={dated ? "Remove deadline" : "Remove requirement"}
        className="text-muted-foreground/0 hover:text-foreground group-hover:text-muted-foreground"
      >
        <XIcon className="size-3.5" />
      </button>
    </div>
  );

  return (
    <div className="space-y-1">
      <Field
        icon={<GlobeIcon className="size-3.5" />}
        value={conf.url ?? ""}
        placeholder="Website"
        label="Website"
        onSave={(v) => setConf({ url: webLink(v) })}
        after={
          conf.url && (
            <button
              type="button"
              onClick={() => openWebsite(conf.url as string)}
              title="Open the website"
              aria-label="Open the website"
              className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <ExternalLinkIcon className="size-3.5" />
            </button>
          )
        }
      />
      <Field
        icon={<MapPinIcon className="size-3.5" />}
        value={conf.place ?? ""}
        placeholder="Place"
        label="Place"
        onSave={(v) => setConf({ place: v || undefined })}
      />

      <Heading>Deadlines</Heading>
      <div className="space-y-0.5">
        {deadlines.map((d) => row(d, true))}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const title = deadline.trim();
            if (!title) return;
            if (!deadlineDue) {
              setPicking(true);
              return;
            }
            add(blank(title, deadlineDue));
            setDeadline("");
            setDeadlineDue(undefined);
          }}
          className="flex items-center gap-2 px-1 py-1"
        >
          <PlusIcon className="size-3.5 text-muted-foreground" />
          <input
            value={deadline}
            onChange={(e) => setDeadline(e.target.value)}
            placeholder="Add a deadline, like “Full paper”"
            aria-label="Add a deadline"
            className="h-6 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          <DueButton
            due={deadlineDue}
            label="Date"
            ariaLabel="Deadline date"
            open={picking}
            onOpenChange={setPicking}
            onChange={(due) => {
              setDeadlineDue(due);
              const title = deadline.trim();
              if (title && due) {
                add(blank(title, due));
                setDeadline("");
                setDeadlineDue(undefined);
              }
            }}
          />
        </form>
      </div>

      <Heading>Requirements</Heading>
      <div className="space-y-0.5">
        {requirements.map((r) => row(r, false))}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const title = requirement.trim();
            if (!title) return;
            add(blank(title));
            setRequirement("");
          }}
          className="flex items-center gap-2 px-1 py-1"
        >
          <PlusIcon className="size-3.5 text-muted-foreground" />
          <input
            value={requirement}
            onChange={(e) => setRequirement(e.target.value)}
            placeholder="Add a requirement, like “8 pages, ACM template”"
            aria-label="Add a requirement"
            className="h-6 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </form>
      </div>
    </div>
  );
}

/** On a task's row or card: that it's a conference, and where. */
export function ConferenceMark({ task }: { task: Task }) {
  if (!task.conference) return null;
  return (
    <span
      className="flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground"
      title={
        task.conference.place
          ? `Conference in ${task.conference.place}`
          : "Conference"
      }
    >
      <PresentationIcon
        className="size-3 shrink-0 text-[var(--pl-pink)]"
        aria-hidden
      />
      <span className="sr-only">Conference</span>
      {task.conference.place && (
        <span className="max-w-28 truncate">{task.conference.place}</span>
      )}
    </span>
  );
}
