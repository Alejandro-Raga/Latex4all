/**
 * One project, one window. Two windows with the same project open would
 * both save its files (each over the other's edits) and both sync it.
 * Windows tell each other which project each has open; opening one that's
 * already open elsewhere brings that window to the front instead.
 */

type Message =
  | { type: "hello" | "here-too" | "bye"; from: string }
  | { type: "who"; from: string; id: string; root: string }
  | { type: "mine"; from: string; id: string };

const ME = Math.random().toString(36).slice(2);
const channel =
  typeof BroadcastChannel === "undefined"
    ? null
    : new BroadcastChannel("latex4all-open-projects");
/** Other windows of the app open now. */
const others = new Set<string>();
let here: string | null = null;
const waiting = new Map<string, () => void>();

/** Paths compared as the same folder whatever their form. */
const same = (a: string, b: string) => {
  const norm = (p: string) =>
    p.normalize("NFC").replace(/\\/g, "/").replace(/\/+$/, "");
  const x = norm(a);
  const y = norm(b);
  // Windows and macOS folders don't tell capitals apart.
  return x === y || x.toLowerCase() === y.toLowerCase();
};

const post = (m: Message) => channel?.postMessage(m);

async function toFront() {
  try {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    const w = getCurrentWindow();
    await w.unminimize().catch(() => {});
    await w.show().catch(() => {});
    await w.setFocus();
  } catch {
    // Not in the app (tests): nothing to bring forward.
  }
}

if (channel) {
  channel.onmessage = (e: MessageEvent<Message>) => {
    const m = e.data;
    if (!m || m.from === ME) return;
    if (m.type === "hello") {
      others.add(m.from);
      post({ type: "here-too", from: ME });
    } else if (m.type === "here-too") others.add(m.from);
    else if (m.type === "bye") others.delete(m.from);
    else if (m.type === "who") {
      others.add(m.from);
      if (here && same(here, m.root)) {
        post({ type: "mine", from: ME, id: m.id });
        void toFront();
      }
    } else if (m.type === "mine") waiting.get(m.id)?.();
  };
  post({ type: "hello", from: ME });
  window.addEventListener("pagehide", () => post({ type: "bye", from: ME }));
}

/** Whether other windows of the app are open (only then is there anyone
 *  to ask). */
export function hasOtherWindows(): boolean {
  return others.size > 0;
}

/** The project open in this window (null: none). */
export function setProjectHere(root: string | null) {
  here = root;
}

/**
 * Whether `root` is open in another window (which comes to the front).
 * Answers at once when this is the only window.
 */
export function openElsewhere(root: string, wait = 250): Promise<boolean> {
  if (!channel || others.size === 0 || (here && same(here, root)))
    return Promise.resolve(false);
  const id = Math.random().toString(36).slice(2);
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      waiting.delete(id);
      resolve(false);
    }, wait);
    waiting.set(id, () => {
      window.clearTimeout(timer);
      waiting.delete(id);
      resolve(true);
    });
    post({ type: "who", from: ME, id, root });
  });
}
