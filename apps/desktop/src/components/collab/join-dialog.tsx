import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { IS_IPAD } from "@/lib/platform";
import { create } from "zustand";
import { FolderOpenIcon, Loader2Icon } from "lucide-react";
import { homeDir } from "@tauri-apps/api/path";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  defaultProjectFolder,
  PEER_COLORS,
  useCollabStore,
} from "@/stores/collab-store";
import { useProjectStore } from "@/stores/project-store";
import { FileChoices } from "./sync-files-dialog";
import { resolveCode } from "@/lib/tauri/collab";

/** The project's files, shown before downloading, and the answer to give. */
interface Choosing {
  paths: string[];
  notSynced: string[];
  answer: (notSynced: string[] | null) => void;
}

/** A shared project link: the relay, /p/<32 hex>, and #<key>. */
const LINK =
  /^https?:\/\/[^\s/]+(?:\/[^\s#]*)?\/p\/[0-9a-f]{32}#[A-Za-z0-9_-]{20,}$/;
/** The short one: latex4all://join/<key>, maybe with @<relay>. */
const SHORT = /^latex4all:\/\/join\/[A-Za-z0-9_-]{43,64}(?:@[^\s@]+)?\/?$/i;
/** An invite code: 12 letters and digits (no 0, 1, I, L, O, U). */
const CODE = /^[2-9A-HJKMNP-TV-Z]{12}$/;
export const looksLikeCode = (text: string) =>
  CODE.test(text.replace(/[\s.-]/g, "").toUpperCase());
const looksLikeLink = (text: string) =>
  LINK.test(text.trim()) || SHORT.test(text.trim()) || looksLikeCode(text);

/** A link to join, clicked outside the app (latex4all://join/…). */
export const useJoinRequest = create<{
  link: string | null;
  ask: (link: string) => void;
  clear: () => void;
}>((set) => ({
  link: null,
  ask: (link) => set({ link }),
  clear: () => set({ link: null }),
}));

export function JoinDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const displayName = useCollabStore((s) => s.displayName);
  const setDisplayName = useCollabStore((s) => s.setDisplayName);
  const color = useCollabStore((s) => s.color);
  const join = useCollabStore((s) => s.join);
  const progress = useCollabStore((s) => s.progress);
  const lastProjectFolder = useProjectStore((s) => s.lastProjectFolder);
  const setLastProjectFolder = useProjectStore((s) => s.setLastProjectFolder);
  const [link, setLink] = useState("");
  const [folder, setFolder] = useState<string | null>(lastProjectFolder);
  const [home, setHome] = useState<string | null>(null);
  const [pickFiles, setPickFiles] = useState(false);
  // Into a folder you already have (the project's copy in Dropbox), rather
  // than a new one made in `folder`.
  const [into, setInto] = useState<string | null>(null);
  const [choosing, setChoosing] = useState<Choosing | null>(null);
  const joining = progress !== null;
  const asked = useJoinRequest((s) => s.link);
  useEffect(() => {
    if (!asked) return;
    setLink(asked);
    useJoinRequest.getState().clear();
  }, [asked]);
  const invalid = link.trim() !== "" && !looksLikeLink(link);

  // Where projects are usually kept, unless somewhere else was picked before.
  useEffect(() => {
    if (folder) return;
    defaultProjectFolder()
      .then(setFolder)
      .catch(() => {});
  }, [folder]);
  useEffect(() => {
    homeDir()
      .then((h) => setHome(h.replace(/[\\/]+$/, "")))
      .catch(() => {});
  }, []);

  const chooseFolder = async () => {
    const selected = await openDialog({
      directory: true,
      multiple: false,
      title: "Choose where to save the shared project",
    });
    if (typeof selected === "string" && selected) {
      setFolder(selected);
      setLastProjectFolder(selected);
    }
  };

  const handleJoin = async () => {
    try {
      const chooseFiles = pickFiles
        ? (paths: string[]) =>
            new Promise<string[] | null>((resolve) =>
              setChoosing({
                paths,
                notSynced: [],
                answer: (notSynced) => {
                  setChoosing(null);
                  resolve(notSynced);
                },
              }),
            )
        : undefined;
      const text = link.trim();
      const target = looksLikeCode(text) ? await resolveCode(text) : text;
      await join(target, {
        destParent: folder ?? undefined,
        into: into ?? undefined,
        chooseFiles,
      });
      setLink("");
      onOpenChange(false);
    } catch (err) {
      toast.error("Couldn't join", {
        description: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const chooseInto = async () => {
    const selected = await openDialog({
      directory: true,
      multiple: false,
      title: "Choose the project's folder",
    });
    if (typeof selected === "string" && selected) setInto(selected);
  };

  const shown = (path: string | null) =>
    path && home && path.startsWith(home)
      ? `~${path.slice(home.length)}`
      : path;
  const shownFolder = shown(into ?? folder);

  return (
    <Dialog open={open} onOpenChange={(next) => !joining && onOpenChange(next)}>
      <DialogContent className="gap-5 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Join a shared project</DialogTitle>
          <DialogDescription>
            Paste the invite link you were sent, or type its code.
          </DialogDescription>
        </DialogHeader>
        {choosing ? (
          <div className="space-y-4">
            <p className="text-muted-foreground text-sm">
              Uncheck files you get another way, such as Dropbox.
            </p>
            <FileChoices
              paths={choosing.paths}
              notSynced={choosing.notSynced}
              onChange={(notSynced) => setChoosing({ ...choosing, notSynced })}
            />
            <div className="flex gap-2">
              <Button
                variant="outline"
                className="flex-1"
                onClick={() => choosing.answer(null)}
              >
                Cancel
              </Button>
              <Button
                className="flex-1"
                onClick={() => choosing.answer(choosing.notSynced)}
              >
                Download
              </Button>
            </div>
          </div>
        ) : (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (looksLikeLink(link) && !joining) handleJoin();
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="join-link">Invite link or code</Label>
              {/* Pasted with ⌘V into the box, which has focus: reading the
                clipboard from the page would make macOS ask first. */}
              <Input
                id="join-link"
                autoFocus
                value={link}
                onChange={(e) => setLink(e.target.value)}
                placeholder={IS_IPAD ? "Paste it here" : "Paste it here (⌘V)"}
                aria-invalid={invalid}
                className="font-mono text-xs"
                disabled={joining}
              />
              {invalid && (
                <p className="text-destructive text-xs">
                  That isn't a shared project link or code.
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="join-name">Your name</Label>
              <div className="relative">
                <span
                  className="absolute top-1/2 left-3 size-2.5 -translate-y-1/2 rounded-full"
                  style={{ backgroundColor: color || PEER_COLORS[0] }}
                  aria-hidden="true"
                />
                <Input
                  id="join-name"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="How others see you"
                  className="pl-7"
                  disabled={joining}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>{into ? "Join into" : "Save in"}</Label>
              <div className="flex items-center gap-2 rounded-md border border-input px-3 py-1.5">
                <FolderOpenIcon className="size-4 shrink-0 text-muted-foreground" />
                <span
                  className="min-w-0 flex-1 truncate text-sm"
                  title={into ?? folder ?? undefined}
                  dir="rtl"
                >
                  {/* rtl keeps the end of a long path in view */}
                  <bdi>{shownFolder ?? "…"}</bdi>
                </span>
                {/* Where it goes: chosen on a computer; the iPad keeps it
                    in the app's own folder. */}
                {!IS_IPAD && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 shrink-0 px-2 text-xs"
                    onClick={into ? chooseInto : chooseFolder}
                    disabled={joining}
                  >
                    Change
                  </Button>
                )}
              </div>
              <label
                className={cn(
                  "flex cursor-pointer items-center gap-2 text-muted-foreground text-xs",
                  IS_IPAD && "hidden",
                )}
              >
                <input
                  type="checkbox"
                  className="size-3.5 accent-primary"
                  checked={into !== null}
                  onChange={(e) => {
                    if (e.currentTarget.checked) void chooseInto();
                    else setInto(null);
                  }}
                  disabled={joining}
                />
                I already have its folder (Dropbox or similar)
              </label>
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-3.5 accent-primary"
                checked={pickFiles}
                onChange={(e) => setPickFiles(e.currentTarget.checked)}
                disabled={joining}
              />
              Choose which files to download
            </label>

            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                disabled={joining}
                onClick={() => onOpenChange(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={!looksLikeLink(link) || joining}>
                {joining && <Loader2Icon className="size-4 animate-spin" />}
                {progress ?? "Join"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
