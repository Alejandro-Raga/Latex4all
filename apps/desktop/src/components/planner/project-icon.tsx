import {
  AwardIcon,
  BookOpenIcon,
  BrainIcon,
  BriefcaseIcon,
  CalendarDaysIcon,
  CameraIcon,
  ChartLineIcon,
  ClipboardCheckIcon,
  ClipboardListIcon,
  CodeIcon,
  DatabaseIcon,
  DumbbellIcon,
  FileTextIcon,
  FlagIcon,
  FlaskConicalIcon,
  FolderIcon,
  GlobeIcon,
  GraduationCapIcon,
  HandCoinsIcon,
  HeartIcon,
  HouseIcon,
  IdCardIcon,
  InboxIcon,
  LeafIcon,
  LibraryIcon,
  LightbulbIcon,
  ListTodoIcon,
  type LucideIcon,
  MailIcon,
  MapPinIcon,
  MicIcon,
  MicroscopeIcon,
  NewspaperIcon,
  PenLineIcon,
  PlaneIcon,
  PresentationIcon,
  ScrollTextIcon,
  ShoppingCartIcon,
  StarIcon,
  TargetIcon,
  TicketIcon,
  UsersIcon,
  WrenchIcon,
} from "lucide-react";
import { INBOX, type PlanList } from "@/lib/plan/plan-store";
import { cn } from "@/lib/utils";

/**
 * Icons a list of one's own can have, all of one family (the app's line
 * icons): work, research, events and life outside it. Stored by name.
 */
export const LIST_ICONS: { id: string; label: string; icon: LucideIcon }[] = [
  { id: "list", label: "List", icon: ListTodoIcon },
  { id: "presentation", label: "Conferences", icon: PresentationIcon },
  { id: "mic", label: "Talks", icon: MicIcon },
  { id: "ticket", label: "Events", icon: TicketIcon },
  { id: "plane", label: "Travel", icon: PlaneIcon },
  { id: "map-pin", label: "Places", icon: MapPinIcon },
  { id: "globe", label: "International", icon: GlobeIcon },
  { id: "calendar", label: "Deadlines", icon: CalendarDaysIcon },
  { id: "users", label: "Meetings", icon: UsersIcon },
  { id: "briefcase", label: "Admin", icon: BriefcaseIcon },
  { id: "cap", label: "Teaching", icon: GraduationCapIcon },
  { id: "clipboard", label: "Reviews", icon: ClipboardCheckIcon },
  { id: "pen", label: "Writing", icon: PenLineIcon },
  { id: "file", label: "Papers", icon: FileTextIcon },
  { id: "book", label: "Reading", icon: BookOpenIcon },
  { id: "library", label: "Library", icon: LibraryIcon },
  { id: "newspaper", label: "Journals", icon: NewspaperIcon },
  { id: "flask", label: "Experiments", icon: FlaskConicalIcon },
  { id: "microscope", label: "Lab", icon: MicroscopeIcon },
  { id: "chart", label: "Analysis", icon: ChartLineIcon },
  { id: "database", label: "Data", icon: DatabaseIcon },
  { id: "code", label: "Code", icon: CodeIcon },
  { id: "coins", label: "Funding", icon: HandCoinsIcon },
  { id: "award", label: "Awards", icon: AwardIcon },
  { id: "mail", label: "Email", icon: MailIcon },
  { id: "lightbulb", label: "Ideas", icon: LightbulbIcon },
  { id: "brain", label: "Learning", icon: BrainIcon },
  { id: "target", label: "Goals", icon: TargetIcon },
  { id: "flag", label: "Milestones", icon: FlagIcon },
  { id: "star", label: "Favorites", icon: StarIcon },
  { id: "wrench", label: "Tools", icon: WrenchIcon },
  { id: "camera", label: "Media", icon: CameraIcon },
  { id: "house", label: "Home", icon: HouseIcon },
  { id: "heart", label: "Personal", icon: HeartIcon },
  { id: "dumbbell", label: "Health", icon: DumbbellIcon },
  { id: "leaf", label: "Outdoors", icon: LeafIcon },
  { id: "cart", label: "Shopping", icon: ShoppingCartIcon },
];

/** A list of one's own: its icon, or the checklist. */
export const listIcon = (id?: string): LucideIcon =>
  LIST_ICONS.find((i) => i.id === id)?.icon ?? ListTodoIcon;

/** A project type's icon: an article a page, a thesis a cap… */
export function typeIcon(type?: string): LucideIcon {
  const t = (type ?? "").toLowerCase();
  if (t.includes("thesis") || t.includes("tesis")) return GraduationCapIcon;
  if (
    t.includes("presentation") ||
    t.includes("talk") ||
    t.includes("slides")
  ) {
    return PresentationIcon;
  }
  if (t.includes("poster")) return ScrollTextIcon;
  if (t.includes("book")) return BookOpenIcon;
  if (t.includes("report") || t.includes("grant") || t.includes("proposal")) {
    return ClipboardListIcon;
  }
  if (t.includes("cv")) return IdCardIcon;
  if (t.includes("letter")) return MailIcon;
  if (t) return FileTextIcon;
  return FolderIcon;
}

/** Two theme colors blended: more distinct colors, still the theme's. */
const blend = (a: number, b: number) =>
  `color-mix(in oklab, var(--chart-${a}) 55%, var(--chart-${b}))`;

/**
 * Each kind of project has its color, from the theme: every article looks
 * like every other article, in any theme, and differs from a thesis.
 */
const TYPE_COLORS: [RegExp, string][] = [
  [/article|paper|artículo/, "var(--chart-1)"],
  [/thesis|tesis|dissertation/, "var(--chart-2)"],
  [/presentation|talk|slides|presentación/, "var(--chart-3)"],
  [/poster|póster/, "var(--chart-4)"],
  [/chapter|capítulo/, "var(--chart-5)"],
  [/book|libro/, blend(5, 2)],
  [/report|grant|proposal|informe/, blend(1, 3)],
  [/cv|résumé|resume/, blend(4, 2)],
  [/letter|carta/, blend(3, 4)],
];

/** Your own types: a color of the theme's picked by the name, always the same. */
const OWN_COLORS = [
  blend(1, 4),
  blend(2, 3),
  blend(3, 5),
  blend(4, 1),
  blend(5, 3),
];

export function typeColor(type?: string): string {
  const t = (type ?? "").trim().toLowerCase();
  if (!t) return "var(--muted-foreground)";
  for (const [re, color] of TYPE_COLORS) if (re.test(t)) return color;
  let hash = 0;
  for (const ch of t) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return OWN_COLORS[hash % OWN_COLORS.length];
}

/** A list of one's own: its color, or a default. */
export const listColor = (list: Pick<PlanList, "color">) =>
  list.color ?? "var(--pl-indigo)";

export function ProjectIcon({
  list,
  className,
}: {
  list: Pick<PlanList, "name" | "type"> &
    Partial<Pick<PlanList, "key" | "personal" | "color" | "icon">>;
  className?: string;
}) {
  if (list.key === INBOX) {
    return (
      <InboxIcon
        className={cn("shrink-0", className)}
        style={{ color: "var(--muted-foreground)" }}
      />
    );
  }
  if (list.personal) {
    const Icon = listIcon(list.icon);
    return (
      <Icon
        className={cn("shrink-0", className)}
        style={{ color: listColor(list) }}
      />
    );
  }
  const Icon = typeIcon(list.type);
  return (
    <Icon
      className={cn("shrink-0", className)}
      style={{ color: typeColor(list.type) }}
    />
  );
}
