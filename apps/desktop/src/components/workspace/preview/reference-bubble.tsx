/**
 * A citation tapped in a paper: what it cites, from the paper's own
 * reference list, one entry for each work in it ("(Cohen & Levinthal,
 * 1990; Zahra & George, 2002)" is two), each with Add to read.
 */
import { BookmarkPlusIcon, Loader2Icon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { type Cite, citeText, inTextCites } from "@/lib/plan/references";
import { IS_IPAD } from "@/lib/platform";
import { cn } from "@/lib/utils";

export function ReferenceBubble({
  text,
  at,
  findReference,
  onAdd,
  onClose,
}: {
  /** The citation as printed. */
  text: string;
  at: { left: number; top: number };
  findReference: (cite: Cite) => Promise<string | null>;
  /** Add to read, for one work of it. */
  onAdd: (cite: Cite) => void;
  onClose: () => void;
}) {
  const cites = useMemo(() => inTextCites(text) ?? [], [text]);
  // Each one's entry: undefined while looked for, null if it isn't there.
  const [entries, setEntries] = useState<(string | null | undefined)[]>([]);
  useEffect(() => {
    let gone = false;
    setEntries(cites.map(() => undefined));
    cites.forEach((cite, i) => {
      void findReference(cite)
        .catch(() => null)
        .then((found) => {
          if (gone) return;
          setEntries((prev) => {
            const next = [...prev];
            next[i] = found;
            return next;
          });
        });
    });
    return () => {
      gone = true;
    };
  }, [cites, findReference]);

  const width = IS_IPAD ? 400 : 360;
  return (
    <>
      <button
        type="button"
        aria-label="Close"
        className="fixed inset-0 z-40 cursor-default"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-label="Reference"
        className="glass fixed z-50 max-h-[60vh] overflow-y-auto rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-xl"
        style={{
          width,
          left: Math.max(
            8,
            Math.min(at.left - 24, window.innerWidth - width - 8),
          ),
          top: Math.min(at.top, window.innerHeight - 220),
        }}
      >
        {cites.map((cite, i) => {
          const entry = entries[i];
          return (
            <div
              key={`${citeText(cite)}-${i}`}
              className={cn(
                "rounded-lg px-2.5 py-2",
                i > 0 && "border-border border-t",
              )}
            >
              <p className="mb-0.5 font-medium text-muted-foreground text-xs">
                {citeText(cite)}
              </p>
              {entry === undefined ? (
                <Loader2Icon className="size-4 animate-spin text-muted-foreground" />
              ) : (
                <p
                  className={cn(
                    "leading-snug",
                    IS_IPAD ? "text-[15px]" : "text-sm",
                    !entry && "text-muted-foreground",
                  )}
                >
                  {entry ?? "Not found in this paper's references."}
                </p>
              )}
              <Button
                variant="ghost"
                size="sm"
                className={cn(
                  "mt-1 -ml-2 gap-1.5 text-xs",
                  IS_IPAD && "h-9 text-sm",
                )}
                onClick={() => onAdd(cite)}
              >
                <BookmarkPlusIcon className="size-3.5" />
                Add to read
              </Button>
            </div>
          );
        })}
      </div>
    </>
  );
}
