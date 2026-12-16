/**
 * The Notebook side of the pane beside a paper (iPad): the paper's own
 * notebook, or any other picked from the bar (a seminar's, a thesis's);
 * the one last opened beside a paper comes back with it.
 */
import {
  BookOpenIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  Loader2Icon,
  NotebookPenIcon,
  PencilIcon,
  PlusIcon,
  Redo2Icon,
  Trash2Icon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { PlaceMenu } from "@/components/ipad-place-menu";
import { exportNow, startNotebookExport } from "@/lib/notebook/export";
import {
  type NotebookMeta,
  type PaperStyle,
  type PaperTone,
  paperNotebookId,
} from "@/lib/notebook/model";
import {
  PAPER_LABELS,
  paletteOf,
  paperBackground,
  TONE_LABELS,
  useThemePaper,
} from "@/lib/notebook/render";
import { useNotebooks } from "@/lib/notebook/store";
import { IS_IPAD } from "@/lib/platform";
import { cn } from "@/lib/utils";
import { useIPadPanels } from "@/stores/reader-full-store";
import { NotebookView, SCRATCH_KEY } from "./notebook-view";

const chosenKey = (itemKey: string | undefined) =>
  itemKey ? `notebook-beside-${itemKey}` : "notebook-beside";

export default function NotebookPane({ onClose }: { onClose?: () => void }) {
  const itemKey = useIPadPanels((s) => s.itemKey);
  const label = useIPadPanels((s) => s.label);
  const [id, setId] = useState<string | null>(null);
  const [again, setAgain] = useState(0);

  useEffect(() => {
    startNotebookExport();
    let live = true;
    (async () => {
      const st = useNotebooks.getState();
      await st.load();
      const chosen = localStorage.getItem(chosenKey(itemKey));
      const metas = useNotebooks.getState().metas;
      let next: string;
      if (chosen && metas[chosen]) next = chosen;
      else if (itemKey) next = await st.forPaper(itemKey, label || "Notebook");
      else {
        const latest = Object.values(metas).sort(
          (a, b) => b.updated - a.updated,
        )[0];
        next = latest?.id ?? (await st.createNotebook("Notebook"));
      }
      if (live) setId(next);
    })();
    return () => {
      live = false;
    };
  }, [itemKey, label, again]);

  // Closed, or another notebook: its pages to the vault now.
  useEffect(() => {
    if (!id) return;
    return () => void exportNow();
  }, [id]);

  // A notebook picked; none (the one open was deleted): the usual one.
  const choose = (next: string | null) => {
    if (next) {
      localStorage.setItem(chosenKey(itemKey), next);
      setId(next);
    } else {
      localStorage.removeItem(chosenKey(itemKey));
      setId(null);
      setAgain((n) => n + 1);
    }
  };

  if (!id) {
    return (
      <div className="flex h-full items-center justify-center text-muted-foreground">
        <Loader2Icon className="size-5 animate-spin" />
      </div>
    );
  }
  return (
    <NotebookView
      key={id}
      id={id}
      header={
        <NotebookBar
          id={id}
          itemKey={itemKey}
          label={label}
          onChoose={choose}
          onClose={onClose}
        />
      }
    />
  );
}

/** The notebook's bar: its name (the notebooks to pick from), undo,
 *  redo, its paper; Back or close where it's shown with them. */
export function NotebookBar({
  id,
  itemKey,
  label,
  onChoose,
  onClose,
  onBack,
  extra,
}: {
  id: string;
  itemKey?: string;
  label?: string;
  onChoose: (id: string | null) => void;
  onClose?: () => void;
  onBack?: () => void;
  /** Buttons of the page's own, before the paper's. */
  extra?: React.ReactNode;
}) {
  const canUndo = useNotebooks((s) => Boolean(s.history[id]?.undo.length));
  const canRedo = useNotebooks((s) => Boolean(s.history[id]?.redo.length));
  const metas = useNotebooks((s) => s.metas);
  const meta = metas[id];
  const [naming, setNaming] = useState<"new" | "rename" | null>(null);
  const [name, setName] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (naming) inputRef.current?.focus();
  }, [naming]);
  if (!meta) return null;

  const others = Object.values(metas)
    .filter(
      (m) => m.id !== id && m.id !== (itemKey && paperNotebookId(itemKey)),
    )
    .sort((a, b) => b.updated - a.updated);
  const paperOwn = itemKey ? paperNotebookId(itemKey) : null;

  const finish = async () => {
    const title = name.trim();
    const mode = naming;
    setNaming(null);
    if (!title) return;
    const st = useNotebooks.getState();
    if (mode === "rename") st.rename(id, title);
    else if (mode === "new") onChoose(await st.createNotebook(title));
  };

  if (naming) {
    return (
      <form
        className="flex h-12 shrink-0 items-center gap-2 border-b px-3"
        onSubmit={(e) => {
          e.preventDefault();
          void finish();
        }}
      >
        <input
          ref={inputRef}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => void finish()}
          placeholder={naming === "new" ? "New notebook's name" : "Name"}
          className="h-9 min-w-0 flex-1 rounded-md border bg-background px-2 text-[15px]"
        />
        <button
          type="submit"
          aria-label="Done"
          className="flex size-9 items-center justify-center rounded-md"
        >
          <CheckIcon className="size-5" />
        </button>
      </form>
    );
  }

  return (
    <div className="flex h-12 shrink-0 items-center gap-1 border-b px-2">
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          className="flex h-9 shrink-0 items-center gap-0.5 rounded-md pr-2 text-[15px] text-primary"
        >
          <ChevronLeftIcon className="size-5" />
          Notebooks
        </button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="flex h-9 min-w-0 items-center gap-1.5 rounded-md px-2 font-medium text-[15px]"
          >
            <NotebookPenIcon className="size-4 shrink-0 text-muted-foreground" />
            <span className="truncate">{meta.title}</span>
            <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-h-[60vh] w-72">
          {paperOwn && paperOwn !== id && (
            <DropdownMenuItem
              className="h-10"
              onSelect={async () =>
                onChoose(
                  await useNotebooks
                    .getState()
                    .forPaper(itemKey ?? "", label || "Notebook"),
                )
              }
            >
              <BookOpenIcon className="size-4" />
              This paper's notebook
            </DropdownMenuItem>
          )}
          {others.map((m) => (
            <DropdownMenuItem
              key={m.id}
              className="h-10"
              onSelect={() => onChoose(m.id)}
            >
              <NotebookPenIcon className="size-4" />
              <span className="truncate">{m.title}</span>
            </DropdownMenuItem>
          ))}
          {(others.length > 0 || (paperOwn && paperOwn !== id)) && (
            <DropdownMenuSeparator />
          )}
          <DropdownMenuItem
            className="h-10"
            onSelect={() => {
              setName("");
              setNaming("new");
            }}
          >
            <PlusIcon className="size-4" />
            New notebook
          </DropdownMenuItem>
          <DropdownMenuItem
            className="h-10"
            onSelect={() => {
              setName(meta.title);
              setNaming("rename");
            }}
          >
            <PencilIcon className="size-4" />
            Rename
          </DropdownMenuItem>
          <DeleteItem meta={meta} onDeleted={() => onChoose(null)} />
        </DropdownMenuContent>
      </DropdownMenu>
      <span className="flex-1" />
      <button
        type="button"
        title="Undo"
        aria-label="Undo"
        disabled={!canUndo}
        onClick={() => useNotebooks.getState().undo(id)}
        className="flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground disabled:opacity-35"
      >
        <Undo2Icon className="size-5" />
      </button>
      <button
        type="button"
        title="Redo"
        aria-label="Redo"
        disabled={!canRedo}
        onClick={() => useNotebooks.getState().redo(id)}
        className="flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground disabled:opacity-35"
      >
        <Redo2Icon className="size-5" />
      </button>
      {extra}
      <PaperPicker meta={meta} />
      {onClose && IS_IPAD && <PlaceMenu />}
      {onClose && (
        <button
          type="button"
          title="Close"
          aria-label="Close the notebook"
          onClick={onClose}
          className="flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground"
        >
          <XIcon className="size-5" />
        </button>
      )}
    </div>
  );
}

/** Delete, asked twice (the menu stays open for the second). */
function DeleteItem({
  meta,
  onDeleted,
}: {
  meta: NotebookMeta;
  onDeleted: () => void;
}) {
  const [sure, setSure] = useState(false);
  return (
    <DropdownMenuItem
      className={cn("h-10", sure && "text-destructive")}
      onSelect={(e) => {
        if (!sure) {
          e.preventDefault();
          setSure(true);
          return;
        }
        void useNotebooks.getState().remove(meta.id).then(onDeleted);
      }}
    >
      <Trash2Icon className="size-4" />
      {sure ? "Tap again to delete it" : "Delete notebook"}
    </DropdownMenuItem>
  );
}

function PaperPicker({ meta }: { meta: NotebookMeta }) {
  // The app theme's paper shown as it is now.
  useThemePaper((st) => st.version);
  const [scratch, setScratch] = useState(
    () => localStorage.getItem(SCRATCH_KEY) !== "off",
  );
  const set = (paper: PaperStyle, tone: PaperTone) =>
    useNotebooks.getState().setPaper(meta.id, paper, tone);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          title="The page: lines, grid, dots; its color"
          className="h-9 rounded-md px-3 text-[15px] text-muted-foreground"
        >
          Page
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-3">
        <div className="grid grid-cols-4 gap-2">
          {(Object.keys(PAPER_LABELS) as PaperStyle[]).map((style) => (
            <button
              key={style}
              type="button"
              aria-pressed={meta.paper === style}
              onClick={() => set(style, meta.tone)}
              className="flex flex-col items-center gap-1 text-xs"
            >
              <span
                className={cn(
                  "h-16 w-12 rounded-sm ring-1 ring-black/10",
                  meta.paper === style && "ring-2 ring-primary",
                )}
                style={{
                  backgroundColor: paletteOf(meta.tone).paper,
                  backgroundImage: paperBackground(style, meta.tone),
                  backgroundSize: "100% 100%",
                }}
              />
              {PAPER_LABELS[style]}
            </button>
          ))}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          {(Object.keys(TONE_LABELS) as PaperTone[]).map((tone) => (
            <button
              key={tone}
              type="button"
              aria-pressed={meta.tone === tone}
              onClick={() => set(meta.paper, tone)}
              className={cn(
                "flex h-9 items-center justify-center gap-1.5 rounded-md border text-sm",
                meta.tone === tone && "border-primary",
              )}
            >
              <span
                className="size-4 rounded-full ring-1 ring-black/15"
                style={{ background: paletteOf(tone).paper }}
              />
              {TONE_LABELS[tone]}
            </button>
          ))}
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={scratch}
            onChange={(e) => {
              setScratch(e.target.checked);
              localStorage.setItem(
                SCRATCH_KEY,
                e.target.checked ? "on" : "off",
              );
            }}
            className="size-4"
          />
          Scribble over writing to erase it
        </label>
      </PopoverContent>
    </Popover>
  );
}
