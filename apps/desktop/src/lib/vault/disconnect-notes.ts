/**
 * Unlinking two notes: undoes what connecting them wrote, on both sides.
 * The entries made to link them go (a "Related" or "Literature" line, a
 * `topics:` value); a link written in a sentence becomes its plain words,
 * so nothing written is lost; quoted passages stay, with their way back to
 * the paper, and are counted so the user knows the two are still linked.
 */
import { removeZoteroTag } from "@/lib/zotero-api";
import { useVaultStore } from "@/stores/vault-store";
import { useZoteroStore } from "@/stores/zotero-store";
import { findNote, type VaultNote } from "./vault-index";

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The note's text without its links to `name` (and `title`, its title as
 * an entry shows it), and how many quoted passages still link there.
 */
export function withoutLinksTo(
  text: string,
  name: string,
  title?: string,
): { text: string; passages: number } {
  const n = escapeRe(name);
  // [[name]], [[name|alias]], [[name#heading|alias]]; not [[name#^block…]].
  const link = new RegExp(
    `\\[\\[${n}(?:#(?!\\^)[^\\]|\\n]*)?(?:\\|([^\\]\\n]*))?\\]\\]`,
    "gi",
  );
  const passage = new RegExp(`\\[\\[${n}#\\^[^\\]\\n]*\\]\\]`, "gi");
  const passages = text.match(passage)?.length ?? 0;
  const entry = new RegExp(
    `^\\s*[-*+]\\s+["']?\\[\\[${n}(?:\\|[^\\]\\n]*)?\\]\\]["']?(.*)$`,
    "i",
  );
  const plainTitle = (title ?? "").trim().toLowerCase();
  const lines = text.split("\n");
  const kept: string[] = [];
  for (const line of lines) {
    const m = entry.exec(line);
    if (m) {
      // What follows the link on an entry the app writes: nothing, or the
      // paper's title and year. Anything else is the user's own words.
      const rest = m[1]
        .replace(/\(\d{4}[a-z]?\)\s*$/i, "")
        .trim()
        .toLowerCase();
      if (!rest || (plainTitle && rest === plainTitle)) continue;
    }
    kept.push(line);
  }
  const body = kept
    .join("\n")
    .replace(link, (_all, alias?: string) => alias?.trim() || name);
  return { text: body, passages };
}

/**
 * Unlinks two vault notes, both ways. Returns how many quoted passages
 * still link them (left in place).
 */
export async function disconnectNotes(a: string, b: string): Promise<number> {
  await useVaultStore.getState().ensureVault();
  const { source, index, noteWritten } = useVaultStore.getState();
  if (!source || !index) throw new Error("Connect your vault first.");
  const one = findNote(index, a);
  const two = findNote(index, b);
  if (!one || !two) throw new Error("One of the notes isn't in the vault.");
  let passages = 0;
  for (const [note, other] of [
    [one, two],
    [two, one],
  ] as const) {
    const { text, version } = await source.readNote(note.path);
    const next = withoutLinksTo(text, other.name, other.title);
    passages += next.passages;
    if (next.text !== text) {
      await source.writeNote(note.path, next.text, version);
      noteWritten(note.path, next.text);
    }
  }
  await untag(one, two);
  await untag(two, one);
  return passages;
}

/**
 * A paper filed in a topic or idea carries its Zotero tag ("topic: Open
 * science"); without it, the Zotero sync would put the link back.
 */
async function untag(paper: VaultNote, group: VaultNote) {
  if (!paper.zoteroKey) return;
  if (group.kind !== "topic" && group.kind !== "idea") return;
  const { apiKey, userID } = useZoteroStore.getState();
  if (!apiKey || !userID) return;
  await removeZoteroTag(
    apiKey,
    userID,
    paper.zoteroKey,
    `${group.kind}: ${group.name}`,
  ).catch(() => {});
}
