/**
 * Conferences: every task marked as one, from every list. Their days and
 * deadlines on one line, month by month, so clashes show; a card for each
 * (next deadline, requirements, website); or the calendar with only them.
 */
import { useMemo, useState } from "react";
import {
  AlertTriangleIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  ListChecksIcon,
  MapPinIcon,
  PresentationIcon,
} from "lucide-react";
import {
  type ConferenceItem,
  clashes,
  conferencesIn,
  isPast,
  nextDeadline,
  untilText,
} from "@/lib/plan/conferences";
import { dueLabel, spanLabel } from "@/lib/plan/dates";
import { addTask, parsePlan, today, updateTask } from "@/lib/plan/plan-file";
import { parseQuickAdd } from "@/lib/plan/quick-add";
import { workTasks } from "@/lib/plan/reading";
import { INBOX, type PlanList, usePlanTexts } from "@/lib/plan/plan-store";
import { cn } from "@/lib/utils";
import { CalendarView } from "./calendar-view";
import { openWebsite } from "./conference-parts";
import { editPlan } from "./plan-actions";
import type { Selected } from "./plan-views";

/** Conferences' own hue: apart from the Timeline's violet beside it. */
const CONF = "var(--pl-pink)";
const AMBER = "var(--pl-amber)";
/** Warnings in words: dark enough to read on a card in every theme. */
const WARN_TEXT = "text-amber-700 dark:text-amber-400";

const dayNumber = (iso: string) =>
  Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) /
  86_400_000;
const monthStart = (iso: string) => `${iso.slice(0, 7)}-01`;
const addMonths = (iso: string, n: number) => {
  const y = +iso.slice(0, 4);
  const m = +iso.slice(5, 7) - 1 + n;
  const d = new Date(Date.UTC(y, m, 1));
  return d.toISOString().slice(0, 10);
};

const datesText = (c: ConferenceItem) =>
  c.from && c.to ? spanLabel(c.from, c.to).label : "No dates yet";

export function ConferencesView({
  lists,
  selected,
  onSelect,
}: {
  lists: PlanList[];
  selected?: Selected | null;
  onSelect?: (s: Selected) => void;
}) {
  const [tab, setTab] = useState<"overview" | "calendar">("overview");
  const texts = usePlanTexts(lists.map((l) => l.key));
  const items = useMemo(
    () =>
      conferencesIn(
        lists.flatMap((l) => {
          const text = texts[l.key];
          return text
            ? [
                {
                  key: l.key,
                  name: l.key === INBOX ? "Inbox" : l.name,
                  plan: parsePlan(text),
                },
              ]
            : [];
        }),
      ),
    [lists, texts],
  );
  const now = today();
  const order = (c: ConferenceItem) =>
    nextDeadline(c, now)?.due ?? c.from ?? "9999";
  const upcoming = items
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => !isPast(c, now))
    .sort((a, b) => order(a.c).localeCompare(order(b.c)));
  const past = items
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => isPast(c, now))
    .sort((a, b) => (b.c.to ?? "").localeCompare(a.c.to ?? ""));
  const found = useMemo(() => clashes(items, now), [items, now]);
  const open = (c: ConferenceItem) => {
    const list = lists.find((l) => l.key === c.listKey);
    if (list) onSelect?.({ list, ref: c.ref });
  };
  const isSelected = (c: ConferenceItem) =>
    !!selected &&
    selected.list.key === c.listKey &&
    selected.ref.section === c.ref.section &&
    selected.ref.item === c.ref.item &&
    !selected.ref.path?.length;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-1 border-border border-b px-4 py-2">
        {(["overview", "calendar"] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            aria-pressed={tab === t}
            className={cn(
              "h-7 rounded-md px-2.5 text-xs",
              tab === t
                ? "bg-muted font-medium text-foreground"
                : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
            )}
          >
            {t === "overview" ? "Overview" : "Calendar"}
          </button>
        ))}
        <span className="flex-1" />
        <AddConference lists={lists} items={items} />
      </div>
      {tab === "calendar" ? (
        <div className="min-h-0 flex-1">
          <CalendarView lists={lists} only={onlyConferences} />
        </div>
      ) : (
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
          {items.length === 0 ? (
            <Empty
              lists={lists}
              onMark={(l) =>
                void editPlan(l, (p) => {
                  let next = p;
                  for (const t of workTasks(p))
                    if (!t.task.done && !t.task.conference)
                      next = updateTask(next, t.ref, {
                        conference: {},
                      });
                  return next;
                })
              }
            />
          ) : (
            <>
              {upcoming.length > 0 && (
                <Line
                  items={upcoming.map(({ c, i }) => ({
                    c,
                    clash: (found.get(i) ?? []).some((x) => x.kind === "dates"),
                  }))}
                  now={now}
                  onOpen={open}
                />
              )}
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 2xl:grid-cols-3">
                {upcoming.map(({ c, i }) => (
                  <ConferenceCard
                    key={`${c.listKey}:${c.ref.section}:${c.ref.item}`}
                    c={c}
                    clashes={found.get(i) ?? []}
                    selected={isSelected(c)}
                    onOpen={() => open(c)}
                    now={now}
                  />
                ))}
              </div>
              {past.length > 0 && (
                <Past items={past.map(({ c }) => c)} onOpen={open} />
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

const onlyConferences = (e: { conference?: string }) => !!e.conference;

/** A list of one's own that, by its name, holds conferences. */
const CONFERENCE_NAME =
  /conferen|congres|congreso|symposi|simposio|jornadas|workshop/i;

function Empty({
  lists,
  onMark,
}: {
  lists: PlanList[];
  onMark: (list: PlanList) => void;
}) {
  const named = lists.filter((l) => l.personal && CONFERENCE_NAME.test(l.name));
  return (
    <div className="mx-auto max-w-md py-16 text-center text-muted-foreground text-sm">
      <PresentationIcon
        className="mx-auto mb-3 size-8 opacity-50"
        aria-hidden
      />
      <p className="font-medium text-foreground">No conferences yet</p>
      <p className="mt-1">
        Add one above, like “ICIS 2027 12-15 dec”, or open any task and click
        the conference button beside its flags. Then add its website, deadlines
        and requirements.
      </p>
      {named.map((l) => (
        <button
          key={l.key}
          type="button"
          onClick={() => onMark(l)}
          className="mt-4 rounded-md border border-border px-3 py-1.5 text-foreground text-xs hover:bg-muted"
        >
          Make the tasks in {l.name} conferences
        </button>
      ))}
    </div>
  );
}

/**
 * Adds a conference, its dates read as quick add reads them ("ICIS 12-15
 * dec"), to the list most conferences are in, else one named for them,
 * else the Inbox.
 */
function AddConference({
  lists,
  items,
}: {
  lists: PlanList[];
  items: ConferenceItem[];
}) {
  const [title, setTitle] = useState("");
  const choices = lists.filter((l) => l.key === INBOX || l.personal);
  const usual = (() => {
    const count = new Map<string, number>();
    for (const c of items)
      count.set(c.listKey, (count.get(c.listKey) ?? 0) + 1);
    return (
      [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ??
      choices.find((l) => CONFERENCE_NAME.test(l.name))?.key
    );
  })();
  const [key, setKey] = useState<string | undefined>();
  const target = key ?? usual ?? INBOX;
  const parsed = title.trim() ? parseQuickAdd(title) : null;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const list = lists.find((l) => l.key === target);
        if (!parsed?.title || !list) return;
        void editPlan(list, (p) =>
          addTask(p, {
            title: parsed.title,
            ...(parsed.due ? { due: parsed.due } : {}),
            ...(parsed.start ? { start: parsed.start } : {}),
            conference: {},
          }),
        );
        setTitle("");
      }}
      className="flex items-center gap-1.5"
    >
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Add a conference, like “ICIS 12-15 dec”"
        aria-label="Add a conference"
        title={
          parsed?.due
            ? `${parsed.title}: ${parsed.start ? spanLabel(parsed.start, parsed.due).label : dueLabel(parsed.due).label}`
            : undefined
        }
        className="h-7 w-64 rounded-md border border-input bg-background px-2 text-xs outline-none focus:border-ring"
      />
      <select
        value={target}
        onChange={(e) => setKey(e.target.value)}
        aria-label="Add to list"
        className="h-7 max-w-36 rounded-md border border-input bg-background px-1.5 text-xs"
      >
        {choices.map((l) => (
          <option key={l.key} value={l.key}>
            {l.key === INBOX ? "Inbox" : l.name}
          </option>
        ))}
      </select>
    </form>
  );
}

/** The months ahead, each conference a row: its days a bar, its deadlines marks. */
function Line({
  items,
  now,
  onOpen,
}: {
  items: { c: ConferenceItem; clash: boolean }[];
  now: string;
  onOpen: (c: ConferenceItem) => void;
}) {
  const first = monthStart(now);
  const lastDate = items
    .flatMap(({ c }) => [c.to, ...c.deadlines.map((d) => d.due)])
    .filter((d): d is string => !!d)
    .sort()
    .pop();
  const wanted = lastDate
    ? Math.ceil((dayNumber(lastDate) - dayNumber(first)) / 30.4) + 1
    : 6;
  const months = Math.min(24, Math.max(6, wanted));
  const end = addMonths(first, months);
  const span = dayNumber(end) - dayNumber(first);
  const at = (iso: string) =>
    Math.min(
      100,
      Math.max(0, ((dayNumber(iso) - dayNumber(first)) / span) * 100),
    );
  const ticks = Array.from({ length: months }, (_, i) => addMonths(first, i));
  const monthName = (iso: string) =>
    new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, {
      month: "short",
      ...(iso.slice(5, 7) === "01" ? { year: "2-digit" } : {}),
    });
  return (
    <section className="rounded-lg border border-border bg-card p-3">
      <div className="flex">
        <div className="w-40 shrink-0" />
        <div className="relative h-5 flex-1 text-[10px] text-muted-foreground">
          {ticks.map((t, i) =>
            months > 12 && i % 2 ? null : (
              <span
                key={t}
                className="absolute top-0"
                style={{ left: `${at(t)}%` }}
              >
                {monthName(t)}
              </span>
            ),
          )}
        </div>
      </div>
      <div className="relative">
        {items.map(({ c, clash }) => (
          <button
            type="button"
            key={`${c.listKey}:${c.ref.section}:${c.ref.item}`}
            onClick={() => onOpen(c)}
            aria-label={[
              c.task.title,
              datesText(c),
              c.deadlines.length
                ? `${c.deadlines.length} ${c.deadlines.length === 1 ? "deadline" : "deadlines"}`
                : "",
              clash ? "overlaps another conference" : "",
            ]
              .filter(Boolean)
              .join(", ")}
            className="group flex w-full items-center rounded-sm text-left hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span className="flex w-40 shrink-0 items-center gap-1 pr-2 text-xs">
              <span className="truncate group-hover:underline">
                {c.task.title}
              </span>
              {clash && (
                <AlertTriangleIcon
                  className={cn("size-3 shrink-0", WARN_TEXT)}
                  aria-hidden
                />
              )}
            </span>
            <span className="relative h-7 flex-1" aria-hidden>
              {ticks.map((t) => (
                <span
                  key={t}
                  className="absolute inset-y-0 w-px bg-border/60"
                  style={{ left: `${at(t)}%` }}
                />
              ))}
              {c.from && c.to && c.to >= first && (
                <span
                  className="absolute top-1.5 h-4 rounded-sm"
                  title={`${c.task.title}: ${datesText(c)}${clash ? " (overlaps another)" : ""}`}
                  style={{
                    left: `${at(c.from)}%`,
                    width: `max(6px, ${at(c.to) - at(c.from)}%)`,
                    background: clash ? AMBER : CONF,
                  }}
                />
              )}
              {c.deadlines
                .filter((d) => d.due >= first && d.due <= end)
                .map((d) => (
                  <span
                    key={`${d.index}`}
                    className={cn(
                      "absolute top-2 size-3 -translate-x-1/2 rotate-45 rounded-[2px] border-2",
                      d.done && "opacity-40",
                    )}
                    title={`${d.title}: ${dueLabel(d.due).label}${d.done ? " (done)" : ""}`}
                    style={{
                      left: `${at(d.due)}%`,
                      borderColor: CONF,
                      background: d.done ? CONF : "var(--card)",
                    }}
                  />
                ))}
            </span>
          </button>
        ))}
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 w-0.5 bg-primary/70"
          style={{ left: `calc(10rem + (100% - 10rem) * ${at(now) / 100})` }}
          title="Today"
        />
      </div>
      <p className="mt-2 flex flex-wrap items-center gap-3 pl-40 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-1">
          <span className="h-2.5 w-4 rounded-sm" style={{ background: CONF }} />
          Conference
        </span>
        <span className="flex items-center gap-1">
          <span
            className="h-2.5 w-4 rounded-sm"
            style={{ background: AMBER }}
          />
          Overlaps another
        </span>
        <span className="flex items-center gap-1">
          <span
            className="size-2.5 rotate-45 rounded-[2px] border-2"
            style={{ borderColor: CONF }}
          />
          Deadline
        </span>
      </p>
    </section>
  );
}

function ConferenceCard({
  c,
  clashes: list,
  selected,
  onOpen,
  now,
}: {
  c: ConferenceItem;
  clashes: { kind: "dates" | "deadlines"; with: string; detail?: string }[];
  selected: boolean;
  onOpen: () => void;
  now: string;
}) {
  const next = nextDeadline(c, now);
  const later = c.deadlines.filter(
    (d) => !d.done && d.due >= now && d !== next,
  );
  return (
    <div
      className={cn(
        "relative flex flex-col gap-2 rounded-lg border bg-card p-3 text-left transition-colors focus-within:border-ring hover:border-ring/60",
        selected ? "border-ring" : "border-border",
      )}
      style={{ borderLeft: `3px solid ${CONF}` }}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={onOpen}
            aria-pressed={selected}
            className="text-left font-medium text-sm leading-snug outline-none after:absolute after:inset-0 after:rounded-lg"
          >
            {c.task.title}
          </button>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
            <span>{datesText(c)}</span>
            {c.task.conference?.place && (
              <span className="flex items-center gap-0.5">
                <MapPinIcon className="size-3" />
                {c.task.conference.place}
              </span>
            )}
            <span>· {c.listName}</span>
          </p>
        </div>
        {c.task.conference?.url && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              openWebsite(c.task.conference?.url as string);
            }}
            title={c.task.conference.url}
            aria-label="Open the website"
            className="relative z-10 flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-muted-foreground text-xs hover:bg-muted hover:text-foreground"
          >
            Website
            <ExternalLinkIcon className="size-3" />
          </button>
        )}
      </div>

      {next ? (
        <div className="rounded-md bg-muted/60 px-2.5 py-1.5">
          <p className="text-[11px] text-muted-foreground">Next deadline</p>
          <p className="text-sm">
            <span className="font-medium">{next.title}</span>{" "}
            <span className="text-muted-foreground">
              · {dueLabel(next.due).label} · {untilText(next.due, now)}
            </span>
          </p>
          {later.length > 0 && (
            <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
              Then{" "}
              {later
                .map((d) => `${d.title} (${dueLabel(d.due).label})`)
                .join(", ")}
            </p>
          )}
        </div>
      ) : (
        <p className="text-[11px] text-muted-foreground">
          {c.deadlines.length
            ? "Every deadline met"
            : "No deadlines yet: open it to add them"}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
        {c.required > 0 && (
          <span className="flex items-center gap-1">
            <ListChecksIcon className="size-3.5" />
            {c.met} of {c.required} requirements
            <span className="h-1 w-12 overflow-hidden rounded-full bg-muted">
              <span
                className="block h-full"
                style={{
                  width: `${(c.met / c.required) * 100}%`,
                  background: CONF,
                }}
              />
            </span>
          </span>
        )}
        {c.from && c.from > now && <span>Starts {untilText(c.from, now)}</span>}
      </div>

      {list.length > 0 && (
        <ul className={cn("space-y-0.5 text-[11px]", WARN_TEXT)}>
          {list.map((x) => (
            <li key={`${x.kind}:${x.with}`} className="flex items-start gap-1">
              <AlertTriangleIcon className="mt-px size-3 shrink-0" />
              <span>
                {x.kind === "dates"
                  ? `Same days as ${x.with}`
                  : `Close to ${x.with}: ${x.detail}`}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Past({
  items,
  onOpen,
}: {
  items: ConferenceItem[];
  onOpen: (c: ConferenceItem) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <section>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1 font-semibold text-[11px] text-muted-foreground uppercase tracking-wide hover:text-foreground"
      >
        <ChevronRightIcon
          className={cn("size-3.5 transition-transform", open && "rotate-90")}
        />
        Past ({items.length})
      </button>
      {open && (
        <div className="mt-1 space-y-0.5">
          {items.map((c) => (
            <button
              key={`${c.listKey}:${c.ref.section}:${c.ref.item}`}
              type="button"
              onClick={() => onOpen(c)}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-sm hover:bg-muted/60"
            >
              <span className="min-w-0 flex-1 truncate">{c.task.title}</span>
              <span className="text-[11px] text-muted-foreground">
                {datesText(c)}
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
