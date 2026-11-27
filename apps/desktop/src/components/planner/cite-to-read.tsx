/**
 * A reference in a paper, added to a reading list: its title told apart
 * from the citation (or found from its DOI), a line on why to read it, and
 * where it was cited.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { BookmarkPlusIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { lookupDoi } from "@/lib/plan/doi";
import {
  isProjectKey,
  READING_LIST,
  usePlanLists,
} from "@/lib/plan/plan-store";
import { citationGuess } from "@/lib/plan/reading";
import { useDocumentStore } from "@/stores/document-store";
import { addTo, MY_READING } from "./reading-menu";

export function CiteToRead({
  text,
  from,
  page,
  at,
  onClose,
}: {
  /** The citation as selected. */
  text: string;
  /** The paper it's cited in, and the page. */
  from: string;
  page?: number;
  at: { left: number; top: number };
  onClose: () => void;
}) {
  const guess = useMemo(() => citationGuess(text), [text]);
  const [title, setTitle] = useState(guess.title);
  const [why, setWhy] = useState("");
  const edited = useRef(false);
  const [looking, setLooking] = useState(!!guess.doi);
  // With a DOI, its registered title, unless one was typed meanwhile.
  useEffect(() => {
    if (!guess.doi) return;
    let gone = false;
    void lookupDoi(guess.doi).then((found) => {
      if (gone) return;
      setLooking(false);
      if (found && !edited.current) setTitle(found.title);
    });
    return () => {
      gone = true;
    };
  }, [guess.doi]);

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

  const add = () => {
    const name = title.replace(/\s+/g, " ").trim();
    if (!name) return;
    const list = choices.find((c) => c.list.key === target)?.list;
    if (!list) return;
    const where = `Cited in “${from}”${page ? `, p. ${page}` : ""}`;
    void addTo(list, {
      title: name,
      ...(guess.doi ? { url: `https://doi.org/${guess.doi}` } : {}),
      notes: [why, where],
    });
    onClose();
  };

  return (
    <>
      <button
        type="button"
        aria-label="Close"
        className="fixed inset-0 z-40 cursor-default"
        onClick={onClose}
      />
      <form
        className="fixed z-50 w-80 space-y-2 rounded-lg border border-border bg-background p-3 shadow-xl"
        style={{
          left: Math.max(8, Math.min(at.left, window.innerWidth - 336)),
          top: Math.max(8, Math.min(at.top + 8, window.innerHeight - 300)),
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
        <label className="block space-y-1 text-xs">
          <span className="text-muted-foreground">
            Title{looking ? " (looking up its DOI…)" : ""}
          </span>
          <textarea
            value={title}
            onChange={(e) => {
              edited.current = true;
              setTitle(e.target.value);
            }}
            rows={2}
            className="w-full resize-none rounded-md border border-border bg-transparent px-2 py-1.5 text-sm outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
        </label>
        <label className="block space-y-1 text-xs">
          <span className="text-muted-foreground">Why read it</span>
          <input
            // biome-ignore lint/a11y/noAutofocus: the panel opens to be filled in
            autoFocus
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
