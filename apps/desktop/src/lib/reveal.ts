import { IS_IPAD } from "@/lib/platform";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";

/** "Show in Finder", "Show in File Explorer": the menu item, by system. */
export function revealLabel(): string {
  if (IS_IPAD) return "Show in Files";
  const ua = navigator.userAgent;
  if (ua.includes("Mac")) return "Show in Finder";
  if (ua.includes("Windows")) return "Show in File Explorer";
  return "Show in file manager";
}

/** A file selected in its folder, or a folder opened, in the system's file manager. */
export function revealInFileManager(path: string) {
  // The iPad: the Files app, at that folder (the app's own files show
  // there, On My iPad › Latex4All).
  if (IS_IPAD) {
    void import("@tauri-apps/plugin-shell")
      .then(({ open }) => open(`shareddocuments://${path}`))
      .catch((err) => toast.error(String(err)));
    return;
  }
  invoke("reveal_in_file_manager", { path }).catch((err) =>
    toast.error(String(err)),
  );
}
