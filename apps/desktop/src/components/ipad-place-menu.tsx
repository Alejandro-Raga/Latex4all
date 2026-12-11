/**
 * Where the pane beside a paper goes (iPad): right or left of it, below or
 * above it, or as the Library is arranged.
 */
import {
  PanelBottomIcon,
  PanelLeftIcon,
  PanelRightIcon,
  PanelTopIcon,
} from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import {
  type Edge,
  setSidePlace,
  useIPadPanels,
} from "@/stores/reader-full-store";

const PLACES: { edge: Edge; label: string; icon: typeof PanelRightIcon }[] = [
  { edge: "right", label: "Right", icon: PanelRightIcon },
  { edge: "left", label: "Left", icon: PanelLeftIcon },
  { edge: "bottom", label: "Below", icon: PanelBottomIcon },
  { edge: "top", label: "Above", icon: PanelTopIcon },
];

export function PlaceMenu() {
  const place = useIPadPanels((s) => s.place);
  const side = useIPadPanels((s) => s.edges.side);
  const Icon = PLACES.find((p) => p.edge === side)?.icon ?? PanelRightIcon;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          title="Where this pane goes"
          aria-label="Where this pane goes"
          className="flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground"
        >
          <Icon className="size-5" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-56 p-2">
        <div className="grid grid-cols-4 gap-1">
          {PLACES.map(({ edge, label, icon: I }) => (
            <button
              key={edge}
              type="button"
              aria-pressed={place === edge}
              onClick={() => setSidePlace(edge)}
              className={cn(
                "flex flex-col items-center gap-1 rounded-md py-2 text-xs",
                place === edge
                  ? "bg-muted font-medium text-foreground"
                  : "text-muted-foreground",
              )}
            >
              <I className="size-5" />
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-pressed={place === null}
          onClick={() => setSidePlace(null)}
          className={cn(
            "mt-1 h-9 w-full rounded-md text-sm",
            place === null
              ? "bg-muted font-medium text-foreground"
              : "text-muted-foreground",
          )}
        >
          As the Library is arranged
        </button>
      </PopoverContent>
    </Popover>
  );
}
