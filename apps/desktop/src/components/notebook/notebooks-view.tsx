/**
 * Notebooks (in the menu on the left): every notebook on a shelf, and
 * one open across the page, without a paper beside it. A paper's own
 * notebook opens its paper too, the notebook beside it.
 */
import {
  BookOpenIcon,
  Loader2Icon,
  NotebookPenIcon,
  PlusIcon,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { openToRead } from "@/components/planner/open-paper";
import { exportNow, startNotebookExport } from "@/lib/notebook/export";
import type { NotebookMeta } from "@/lib/notebook/model";
import {
  hasInk,
  pageSvg,
  paletteOf,
  useThemePaper,
} from "@/lib/notebook/render";
import { pageKey, useNotebooks } from "@/lib/notebook/store";
import { IS_IPAD } from "@/lib/platform";
import { cn } from "@/lib/utils";
import { useIPadPanels } from "@/stores/reader-full-store";
import { NotebookBar } from "./notebook-pane";
import { NotebookView } from "./notebook-view";

const OPEN_KEY = "notebooks-open";

export default function NotebooksView() {
  const ready = useNotebooks((s) => s.ready);
  const metas = useNotebooks((s) => s.metas);
  const [open, setOpen] = useState<string | null>(() =>
    localStorage.getItem(OPEN_KEY),
  );
  useEffect(() => {
    startNotebookExport();
    void useNotebooks.getState().load();
  }, []);
  const choose = (id: string | null) => {
    if (id) localStorage.setItem(OPEN_KEY, id);
    else localStorage.removeItem(OPEN_KEY);
    setOpen(id);
  };
  // Leaving one: its pages to the vault now.
  useEffect(() => {
    if (!open) return;
    return () => void exportNow();
  }, [open]);

  if (!ready) {
    return (
      <div className="flex h-full items-center justify-center text-muted-foreground">
        <Loader2Icon className="size-5 animate-spin" />
      </div>
    );
  }
  const meta = open ? metas[open] : undefined;
  if (open && meta) {
    return (
      <div className="h-full min-h-0">
        <NotebookView
          key={open}
          id={open}
          standalone
          header={
            <NotebookBar
              id={open}
              onChoose={choose}
              onBack={() => choose(null)}
              extra={
                meta.itemKey ? (
                  <button
                    type="button"
                    title="Open its paper, this notebook beside it"
                    onClick={() => {
                      useIPadPanels.setState({ side: "notebook" });
                      localStorage.setItem(
                        `notebook-beside-${meta.itemKey}`,
                        meta.id,
                      );
                      openToRead(meta.itemKey, meta.title);
                    }}
                    className="flex h-9 shrink-0 items-center gap-1.5 rounded-md px-2 text-[15px] text-muted-foreground"
                  >
                    <BookOpenIcon className="size-4" />
                    Open paper
                  </button>
                ) : null
              }
            />
          }
        />
      </div>
    );
  }
  return <Shelf onOpen={choose} />;
}

function Shelf({ onOpen }: { onOpen: (id: string) => void }) {
  const metas = useNotebooks((s) => s.metas);
  const list = useMemo(
    () => Object.values(metas).sort((a, b) => b.updated - a.updated),
    [metas],
  );
  const own = list.filter((m) => !m.itemKey);
  const papers = list.filter((m) => m.itemKey);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const make = async () => {
    const title = name.trim();
    setNaming(false);
    setName("");
    if (title) onOpen(await useNotebooks.getState().createNotebook(title));
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-[calc(56px+var(--titlebar-height))] shrink-0 items-center gap-3 border-border/70 border-b px-5 pt-[var(--titlebar-height)]">
        <h1 className="mr-auto font-semibold text-xl">Notebooks</h1>
        {naming ? (
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void make();
            }}
          >
            <input
              // biome-ignore lint/a11y/noAutofocus: the name is typed at once
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => void make()}
              placeholder="Its name"
              className="h-10 w-56 rounded-lg border bg-background px-3 text-[15px]"
            />
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setNaming(true)}
            className="flex h-10 items-center gap-1.5 rounded-lg bg-primary px-3 font-medium text-[15px] text-primary-foreground"
          >
            <PlusIcon className="size-4" />
            New notebook
          </button>
        )}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
        {!list.length && (
          <p className="mt-10 text-center text-muted-foreground">
            {IS_IPAD
              ? "No notebooks yet. Make one here, or open a paper and tap the notebook button to write beside it."
              : "No notebooks yet. Make one here, or open a paper in the Library and turn on Notebook in the bar above it."}
          </p>
        )}
        {own.length > 0 && (
          <Section title="Notebooks" list={own} onOpen={onOpen} />
        )}
        {papers.length > 0 && (
          <Section title="Beside papers" list={papers} onOpen={onOpen} />
        )}
      </div>
    </div>
  );
}

function Section({
  title,
  list,
  onOpen,
}: {
  title: string;
  list: NotebookMeta[];
  onOpen: (id: string) => void;
}) {
  return (
    <section className="mb-8">
      <h2 className="mb-3 font-medium text-muted-foreground text-sm">
        {title}
      </h2>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-5">
        {list.map((m) => (
          <Card key={m.id} meta={m} onOpen={() => onOpen(m.id)} />
        ))}
      </div>
    </section>
  );
}

/** A notebook on the shelf: its first page, its name, when it changed. */
function Card({ meta, onOpen }: { meta: NotebookMeta; onOpen: () => void }) {
  const first = meta.pages[0];
  const themeVersion = useThemePaper((st) =>
    meta.tone === "theme" ? st.version : 0,
  );
  const page = useNotebooks((s) =>
    first ? s.pages[pageKey(meta.id, first)] : undefined,
  );
  useEffect(() => {
    if (!page) void useNotebooks.getState().open(meta.id);
  }, [page, meta.id]);
  const picture = useMemo(
    () =>
      page && hasInk(page)
        ? `data:image/svg+xml,${encodeURIComponent(pageSvg(page, meta.paper, meta.tone, true))}`
        : null,
    [page, meta.paper, meta.tone, themeVersion],
  );
  const pages = meta.pages.length;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group flex flex-col gap-2 text-left"
    >
      <span
        className={cn(
          "relative block aspect-[595/842] w-full overflow-hidden rounded-md shadow-md ring-1 ring-black/10 transition-transform group-active:scale-[0.98]",
        )}
        style={{
          background: paletteOf(meta.tone).paper,
        }}
      >
        {picture ? (
          <img src={picture} alt="" className="h-full w-full" />
        ) : (
          <NotebookPenIcon className="absolute top-1/2 left-1/2 size-8 -translate-x-1/2 -translate-y-1/2 text-black/15" />
        )}
      </span>
      <span className="line-clamp-2 font-medium text-[15px] leading-snug">
        {meta.title}
      </span>
      <span className="-mt-1.5 text-muted-foreground text-xs">
        {new Date(meta.updated).toLocaleDateString(undefined, {
          day: "numeric",
          month: "short",
        })}
        {" · "}
        {pages === 1 ? "1 page" : `${pages} pages`}
      </span>
    </button>
  );
}
