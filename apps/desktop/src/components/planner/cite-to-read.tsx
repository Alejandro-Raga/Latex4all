/**
 * A reference in a paper, added to a reading list. Selected as cited in the
 * text ("(Rossman, 1998)", "[12]"), it's found in the paper's reference
 * list; then the paper is looked up online (its DOI, or Crossref and
 * OpenAlex) for its exact title, authors and year. Put in Zotero, it gets
 * its PDF too when there's a free copy.
 */
import { IS_IPAD } from "@/lib/platform";
import { useEffect, useMemo, useRef, useState } from "react";
import { BookmarkPlusIcon, Loader2Icon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  type FoundPaper,
  foundByline,
  identify,
} from "@/lib/plan/paper-lookup";
import {
  isProjectKey,
  READING_LIST,
  usePlanLists,
} from "@/lib/plan/plan-store";
import { citationGuess } from "@/lib/plan/reading";
import { type Cite, citeText, inTextCites } from "@/lib/plan/references";
import { cn } from "@/lib/utils";
import { useDocumentStore } from "@/stores/document-store";
import { useZoteroStore } from "@/stores/zotero-store";
import { attachFreeCopy, putInZotero } from "./get-pdf";
import { addTo, MY_READING } from "./reading-menu";

const yearOf = (text: string) => /\b(?:1[89]|20)\d{2}\b/.exec(text)?.[0];

export function CiteToRead({
  text,
  from,
  page,
  at,
  findReference,
  onClose,
}: {
  /** The citation as selected. */
  text: string;
  /** The paper it's cited in, and the page. */
  from: string;
  page?: number;
  at: { left: number; top: number };
  /** A citation's entry in the paper's reference list, if it's there. */
  findReference?: (cite: Cite) => Promise<string | null>;
  onClose: () => void;
}) {
  const cites = useMemo(() => inTextCites(text), [text]);
  const [pick, setPick] = useState(0);
  const cite = cites?.[pick];
  // The reference as printed: the selection, or the entry it cites
  // (undefined while it's looked for, null if it isn't there).
  const [entry, setEntry] = useState<string | null | undefined>(
    cites ? undefined : text,
  );
  useEffect(() => {
    if (!cite) return;
    if (!findReference) {
      setEntry(null);
      return;
    }
    let gone = false;
    setEntry(undefined);
    void findReference(cite)
      .catch(() => null)
      .then((found) => {
        if (!gone) setEntry(found);
      });
    return () => {
      gone = true;
    };
  }, [cite, findReference]);

  const guess = useMemo(() => (entry ? citationGuess(entry) : null), [entry]);
  const [title, setTitle] = useState("");
  const edited = useRef(false);
  useEffect(() => {
    if (!edited.current) setTitle(guess?.title ?? "");
  }, [guess]);

  // The paper online: its exact title, authors, year, DOI.
  const [found, setFound] = useState<FoundPaper | null>(null);
  const [looking, setLooking] = useState(false);
  useEffect(() => {
    setFound(null);
    if (!entry || !guess) return;
    let gone = false;
    setLooking(true);
    void identify({
      text: entry,
      doi: guess.doi,
      title: guess.title,
      year: cite?.year?.slice(0, 4) ?? yearOf(entry),
      author: cite?.surname,
    }).then((paper) => {
      if (gone) return;
      setLooking(false);
      setFound(paper);
      if (paper && !edited.current) setTitle(paper.title);
    });
    return () => {
      gone = true;
    };
  }, [entry, guess, cite]);

  const [why, setWhy] = useState("");
  const connected = useZoteroStore((s) => s.isAuthenticated);
  const [toZotero, setToZotero] = useState(true);

  const lists = usePlanLists();
  const openRoot = useDocumentStore((s) => s.projectRoot);
  const choices = useMemo(() => {
    const projects = lists
      .filter((l) => isProjectKey(l.key))
      .sort(
        (a, b) =>
          Number(b.root === openRoot) - Number(a.root === openRoot) ||
          (b.lastOpened ?? 0) - (a.lastOpened ?? 0),
      )
      .slice(0, 12);
    return [
      { list: READING_LIST, label: MY_READING },
      ...lists
        .filter((l) => l.personal)
        .map((l) => ({ list: l, label: l.name })),
      ...projects.map((l) => ({
        list: l,
        label: l.root === openRoot ? `${l.name} (open)` : l.name,
      })),
    ];
  }, [lists, openRoot]);
  // The open project's list first, if one is open; else your own.
  const [target, setTarget] = useState(() => {
    const open = choices.find((c) => c.list.root && c.list.root === openRoot);
    return (open ?? choices[0]).list.key;
  });

  const by = found
    ? foundByline(found)
    : cite?.surname
      ? `${cite.surname}, ${cite.year}`
      : "";

  const add = () => {
    const name = title.replace(/\s+/g, " ").trim();
    if (!name) return;
    const list = choices.find((c) => c.list.key === target)?.list;
    if (!list) return;
    const where = `Cited in “${from}”${page ? `, p. ${page}` : ""}`;
    const notes = [why, where];
    const doi = found?.doi ?? guess?.doi;
    onClose();
    if (connected && toZotero) {
      void (async () => {
        try {
          const paper = found ? { ...found, title: name } : null;
          const itemKey = await putInZotero(paper, { title: name, doi });
          await addTo(list, { title: name, itemKey, notes });
          await attachFreeCopy(itemKey, {
            doi,
            title: name,
            year: found?.year ?? cite?.year?.slice(0, 4),
            by,
          });
        } catch (err) {
          toast.error(
            `Couldn't add it to Zotero: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      })();
      return;
    }
    void addTo(list, {
      title: name,
      ...(doi ? { url: `https://doi.org/${doi}` } : {}),
      ...(by ? { by } : {}),
      notes,
    });
  };

  const status =
    entry === undefined
      ? "Finding it in the references…"
      : entry === null
        ? "Not found in this paper's references. Type its title."
        : looking
          ? "Looking it up…"
          : found
            ? [by, found.journal].filter(Boolean).join(" · ")
            : "Not found online. Check the title.";

  return (
    <>
      <button
        type="button"
        aria-label="Close"
        className="fixed inset-0 z-40 cursor-default"
        onClick={onClose}
      />
      <form
        className="fixed z-50 w-96 space-y-2 rounded-lg border border-border bg-background p-3 shadow-xl"
        style={{
          left: Math.max(8, Math.min(at.left, window.innerWidth - 400)),
          top: Math.max(8, Math.min(at.top + 8, window.innerHeight - 380)),
        }}
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
        }}
      >
        <p className="flex items-center gap-1.5 font-medium text-sm">
          <BookmarkPlusIcon className="size-4" />
          Add to read
        </p>
        {cites && cites.length > 1 && (
          <div className="flex flex-wrap gap-1">
            {cites.map((c, i) => (
              <button
                key={citeText(c)}
                type="button"
                onClick={() => {
                  edited.current = false;
                  setPick(i);
                }}
                className={cn(
                  "rounded-full border px-2 py-0.5 text-xs",
                  i === pick
                    ? "border-primary bg-primary/10"
                    : "border-border text-muted-foreground hover:text-foreground",
                )}
              >
                {citeText(c)}
              </button>
            ))}
          </div>
        )}
        <label className="block space-y-1 text-xs">
          <span className="text-muted-foreground">Title</span>
          <textarea
            value={title}
            onChange={(e) => {
              edited.current = true;
              setTitle(e.target.value);
            }}
            rows={2}
            placeholder={entry === undefined ? "" : "The paper's title"}
            className="w-full resize-none rounded-md border border-border bg-transparent px-2 py-1.5 text-sm outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
        </label>
        <p className="flex items-center gap-1.5 text-muted-foreground text-xs">
          {(entry === undefined || looking) && (
            <Loader2Icon className="size-3 shrink-0 animate-spin" />
          )}
          <span className="truncate" title={entry ?? undefined}>
            {status}
          </span>
        </p>
        <label className="block space-y-1 text-xs">
          <span className="text-muted-foreground">Why read it</span>
          <input
            // The panel opens to be filled in (not on the iPad: its keyboard
            // would cover the page for a note that's optional).
            // biome-ignore lint/a11y/noAutofocus: see above
            autoFocus={!IS_IPAD}
            value={why}
            onChange={(e) => setWhy(e.target.value)}
            placeholder="Their measure of…, for chapter 2"
            className="h-8 w-full rounded-md border border-border bg-transparent px-2 text-sm outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
        </label>
        <label className="block space-y-1 text-xs">
          <span className="text-muted-foreground">To</span>
          <select
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            className="h-8 w-full rounded-md border border-border bg-background px-1.5 text-sm outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            {choices.map((c) => (
              <option key={c.list.key} value={c.list.key}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        {connected && (
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={toZotero}
              onChange={(e) => setToZotero(e.target.checked)}
            />
            Add to Zotero, with the PDF if there's a free one
          </label>
        )}
        <div className="flex justify-end gap-1.5 pt-1">
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={!title.trim()}>
            Add
          </Button>
        </div>
      </form>
    </>
  );
}
