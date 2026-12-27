/**
 * A paper's highlights, and the notes each is in: add one (or all) to a
 * topic, idea or any note, take it out of one, or move it. Opened from a
 * paper's right-click menu, in the vault or the Zotero library.
 */
import { useEffect, useMemo, useState } from "react";
import {
  ArrowRightIcon,
  ImageIcon,
  Loader2Icon,
  MessageSquareTextIcon,
  NotebookPenIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";
import { create } from "zustand";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  fileHighlights,
  type Highlight,
  paperPassages,
  removeHighlights,
} from "@/lib/vault/paper-highlights";
import type { VaultNote } from "@/lib/vault/vault-index";
import { useVaultStore } from "@/stores/vault-store";
import {
  HIGHLIGHT_COLORS,
  notesByHighlight,
  openInVault,
} from "./highlight-quote";
import { NoteMenuAt } from "./topic-menu";

export const useHighlightManager = create<{
  paper: { itemKey: string; title: string } | null;
  show: (itemKey: string, title: string) => void;
  close: () => void;
}>((set) => ({
  paper: null,
  show: (itemKey, title) => set({ paper: { itemKey, title } }),
  close: () => set({ paper: null }),
}));

const message = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

const KIND_ORDER: Record<string, number> = { topic: 0, idea: 1 };

/** What a picker over the list does with the note picked. */
type Pick =
  | { kind: "add"; passages: Highlight[] }
  | { kind: "move"; passage: Highlight; from: VaultNote };

export function PaperHighlightsDialog() {
  const paper = useHighlightManager((s) => s.paper);
  const close = useHighlightManager((s) => s.close);
  return (
    <Dialog open={!!paper} onOpenChange={(open) => !open && close()}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-3 sm:max-w-2xl">
        {paper && <Manager itemKey={paper.itemKey} title={paper.title} />}
      </DialogContent>
    </Dialog>
  );
}

function Manager({ itemKey, title }: { itemKey: string; title: string }) {
  const close = useHighlightManager((s) => s.close);
  const index = useVaultStore((s) => s.index);
  const [highlights, setHighlights] = useState<Highlight[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [picker, setPicker] = useState<{
    anchor: { left: number; top: number };
    pick: Pick;
  } | null>(null);

  useEffect(() => {
    let live = true;
    paperPassages(itemKey).then(
      (h) => live && setHighlights(h),
      (err) => live && setFailed(message(err)),
    );
    return () => {
      live = false;
    };
  }, [itemKey]);

  const paperNote = index?.list.find((n) => n.zoteroKey === itemKey);
  const quotedIn = useMemo(() => notesByHighlight(index), [index]);
  const inNotes = (h: Highlight) =>
    (quotedIn.get(h.annotationKey) ?? []).filter(
      (n) => n.path !== paperNote?.path,
    );

  // The notes it's connected with, and any quoting its highlights.
  const notes = useMemo(() => {
    const out = new Map<string, VaultNote>();
    if (paperNote && index) {
      for (const n of index.list) {
        if (n.path === paperNote.path) continue;
        if (
          paperNote.outgoing.includes(n.name) ||
          n.outgoing.includes(paperNote.name)
        )
          out.set(n.path, n);
      }
    }
    for (const h of highlights ?? []) {
      for (const n of quotedIn.get(h.annotationKey) ?? []) {
        if (n.path !== paperNote?.path) out.set(n.path, n);
      }
    }
    return [...out.values()]
      .filter((n) => n.kind !== "paper" && n.kind !== "project")
      .sort(
        (a, b) =>
          (KIND_ORDER[a.kind] ?? 2) - (KIND_ORDER[b.kind] ?? 2) ||
          a.title.localeCompare(b.title),
      );
  }, [paperNote, index, highlights, quotedIn]);

  const run = async (label: string, job: () => Promise<string>) => {
    setBusy(label);
    try {
      toast.success(await job());
    } catch (err) {
      toast.error(message(err));
    } finally {
      setBusy(null);
    }
  };
  const count = (n: number) => `${n} ${n === 1 ? "highlight" : "highlights"}`;
  const add = (name: string, passages: Highlight[]) =>
    run(`add:${name}`, async () => {
      const added = await fileHighlights(name, itemKey, passages);
      return added.length
        ? `${count(added.length)} added to ${name}`
        : `Already in ${name}`;
    });
  const take = (note: VaultNote, passages: Highlight[]) =>
    run(`take:${note.path}`, async () => {
      const gone = await removeHighlights(note.name, passages);
      return `${count(gone)} taken out of ${note.title}`;
    });
  const move = (passage: Highlight, from: VaultNote, to: string) =>
    run(`move:${passage.annotationKey}`, async () => {
      await fileHighlights(to, itemKey, [passage]);
      await removeHighlights(from.name, [passage]);
      return `Moved to ${to}`;
    });
  const openPicker = (e: React.MouseEvent, pick: Pick) => {
    const r = e.currentTarget.getBoundingClientRect();
    setPicker({ anchor: { left: r.left, top: r.bottom + 4 }, pick });
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle className="pr-6 leading-snug">Highlights</DialogTitle>
        <DialogDescription className="line-clamp-2">{title}</DialogDescription>
      </DialogHeader>

      {failed ? (
        <p role="alert" className="text-destructive text-sm">
          Couldn't read its highlights: {failed}
        </p>
      ) : !highlights ? (
        <p className="flex items-center gap-2 text-muted-foreground text-sm">
          <Loader2Icon className="size-4 animate-spin" aria-hidden />
          Reading its highlights…
        </p>
      ) : highlights.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          This paper has no highlights in Zotero yet.
        </p>
      ) : (
        <>
          <section aria-label="Notes" className="space-y-1.5">
            {notes.map((n) => {
              const there = highlights.filter((h) =>
                (quotedIn.get(h.annotationKey) ?? []).some(
                  (q) => q.path === n.path,
                ),
              );
              const missing = highlights.filter((h) => !there.includes(h));
              return (
                <div
                  key={n.path}
                  className="flex items-center gap-2 rounded-md border border-border px-2.5 py-1.5 text-sm"
                >
                  <button
                    type="button"
                    onClick={() => {
                      close();
                      openInVault(n.name);
                    }}
                    className="min-w-0 flex-1 truncate text-left hover:underline"
                    title={`Open ${n.title}`}
                  >
                    {n.kind === "idea" ? "💡 " : ""}
                    {n.title}
                  </button>
                  <span className="shrink-0 text-muted-foreground text-xs">
                    {there.length} of {highlights.length}
                  </span>
                  {missing.length > 0 && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      disabled={!!busy}
                      onClick={() => void add(n.name, missing)}
                    >
                      {busy === `add:${n.name}` ? "Adding…" : "Add the rest"}
                    </Button>
                  )}
                  {there.length > 0 && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 text-xs"
                      disabled={!!busy}
                      onClick={() => void take(n, there)}
                    >
                      {busy === `take:${n.path}`
                        ? "Taking out…"
                        : "Take all out"}
                    </Button>
                  )}
                </div>
              );
            })}
            <Button
              size="sm"
              variant="ghost"
              className="h-7 gap-1.5 text-xs"
              disabled={!!busy}
              onClick={(e) =>
                openPicker(e, { kind: "add", passages: highlights })
              }
            >
              <NotebookPenIcon className="size-3.5" />
              Add all to a note…
            </Button>
          </section>

          <ul
            aria-label="Highlights"
            className="-mx-1 min-h-0 flex-1 space-y-2 overflow-y-auto px-1"
          >
            {highlights.map((h) => {
              const filed = inNotes(h);
              return (
                <li
                  key={h.annotationKey}
                  className="rounded-md border border-border/70 bg-background"
                >
                  <div
                    className="border-l-[3px] px-3 py-2 text-[13px] leading-relaxed"
                    style={{
                      borderLeftColor: h.color ?? HIGHLIGHT_COLORS.yellow,
                    }}
                  >
                    {h.image ? (
                      <span className="flex items-center gap-1.5 text-muted-foreground">
                        <ImageIcon className="size-3.5" aria-hidden />
                        An area of the page
                      </span>
                    ) : (
                      <p className="line-clamp-4 whitespace-pre-wrap">
                        {h.text}
                      </p>
                    )}
                    {h.comment?.trim() && (
                      <p className="mt-1 flex gap-1.5 text-muted-foreground text-xs">
                        <MessageSquareTextIcon
                          className="mt-0.5 size-3 shrink-0"
                          aria-label="Comment"
                        />
                        <span className="line-clamp-3">{h.comment}</span>
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1 border-border/60 border-t px-2 py-1.5 text-xs">
                    <span className="mr-1 text-muted-foreground">
                      p. {h.pageLabel || (h.pageIndex ?? 0) + 1}
                    </span>
                    {filed.map((n) => (
                      <span
                        key={n.path}
                        className="flex max-w-full items-center rounded-full bg-muted text-muted-foreground"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            close();
                            openInVault(n.name);
                          }}
                          className="truncate py-0.5 pr-1 pl-2 hover:text-foreground"
                          title={`Open ${n.title}`}
                        >
                          {n.kind === "idea" ? "💡 " : ""}
                          {n.title}
                        </button>
                        <button
                          type="button"
                          disabled={!!busy}
                          onClick={(e) =>
                            openPicker(e, { kind: "move", passage: h, from: n })
                          }
                          className="rounded-full p-0.5 hover:bg-background hover:text-foreground"
                          title={`Move from ${n.title} to another note`}
                          aria-label={`Move from ${n.title}`}
                        >
                          <ArrowRightIcon className="size-3" />
                        </button>
                        <button
                          type="button"
                          disabled={!!busy}
                          onClick={() => void take(n, [h])}
                          className="mr-0.5 rounded-full p-0.5 hover:bg-background hover:text-foreground"
                          title={`Take out of ${n.title}`}
                          aria-label={`Take out of ${n.title}`}
                        >
                          <XIcon className="size-3" />
                        </button>
                      </span>
                    ))}
                    <button
                      type="button"
                      disabled={!!busy}
                      onClick={(e) =>
                        openPicker(e, { kind: "add", passages: [h] })
                      }
                      className="rounded-full px-2 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      + Add to note
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {picker && (
        <NoteMenuAt
          anchor={picker.anchor}
          label={picker.pick.kind === "move" ? "Move to" : "Add to"}
          done={(n) =>
            n.path === paperNote?.path ||
            (picker.pick.kind === "add"
              ? picker.pick.passages.every((h) =>
                  n.body.includes(`annotation=${h.annotationKey}`),
                )
              : n.path === picker.pick.from.path)
          }
          onPick={(name) => {
            const { pick } = picker;
            if (pick.kind === "add") void add(name, pick.passages);
            else void move(pick.passage, pick.from, name);
          }}
          onClose={() => setPicker(null)}
        />
      )}
    </>
  );
}
