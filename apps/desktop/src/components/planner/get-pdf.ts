/**
 * Getting a paper on a reading list: its free copy found online (OpenAlex
 * knows the open-access ones: repositories, preprints, open journals),
 * downloaded and attached to it in Zotero. With no free copy, the paper's
 * page opens in the browser, through the library's proxy if one is set,
 * where your university's access (and Zotero's browser connector) take over.
 */
import { invoke } from "@tauri-apps/api/core";
import { documentDir, join } from "@tauri-apps/api/path";
import { mkdir, writeFile } from "@tauri-apps/plugin-fs";
import { open as shellOpen } from "@tauri-apps/plugin-shell";
import { toast } from "sonner";
import { type FoundPaper, identify, openCopies } from "@/lib/plan/paper-lookup";
import type { PlanList } from "@/lib/plan/plan-store";
import {
  linkReading,
  type ReadingItem,
  setReadingLink,
} from "@/lib/plan/reading";
import { createZoteroItems } from "@/lib/zotero-api";
import { attachPdf } from "@/lib/zotero-file-upload";
import {
  type LibraryMirror,
  pdfOf,
  useZoteroLibrary,
} from "@/lib/zotero-library";
import { useSettingsStore } from "@/stores/settings-store";
import { useZoteroStore } from "@/stores/zotero-store";
import { openToRead } from "./open-paper";
import { editPlan } from "./plan-actions";

/**
 * Whether a paper still has to be got: no PDF to read it from. A web page
 * (a talk, a post) is read where it is; a DOI's page isn't the paper.
 */
export function needsPdf(item: ReadingItem, mirror: LibraryMirror | null) {
  if (item.itemKey) return !!mirror && !pdfOf(mirror, item.itemKey);
  if (!item.url) return true;
  return !item.url.startsWith("file://") && !!item.doi;
}

const same = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** The paper in your Zotero library with this title, if there's one. */
export function inLibrary(title: string): string | undefined {
  const mirror = useZoteroLibrary.getState().mirror;
  if (!mirror) return undefined;
  const want = same(title);
  return Object.values(mirror.items).find((i) => same(i.title) === want)?.key;
}

/** A paper's Zotero fields, only those its item type has. */
export function zoteroFields(
  paper: FoundPaper | null,
  entry: { title: string; doi?: string; url?: string },
): Record<string, unknown> {
  const doi = paper?.doi ?? entry.doi;
  const kind = paper?.kind ?? (doi ? "journalArticle" : "document");
  const container =
    kind === "journalArticle"
      ? "publicationTitle"
      : kind === "bookSection"
        ? "bookTitle"
        : kind === "conferencePaper"
          ? "proceedingsTitle"
          : null;
  const hasDoi = kind === "journalArticle" || kind === "conferencePaper";
  return {
    itemType: kind,
    title: paper?.title ?? entry.title,
    creators: (paper?.authors ?? []).map((a) => ({
      creatorType: "author",
      ...a,
    })),
    date: paper?.year ?? "",
    url: entry.url ?? (doi ? `https://doi.org/${doi}` : ""),
    ...(container && paper?.journal ? { [container]: paper.journal } : {}),
    ...(doi ? (hasDoi ? { DOI: doi } : { extra: `DOI: ${doi}` }) : {}),
  };
}

/**
 * The paper's key in Zotero: the one already there by its title, else a
 * new item made from what's known of it.
 */
export async function putInZotero(
  paper: FoundPaper | null,
  entry: { title: string; doi?: string; url?: string },
): Promise<string> {
  const { apiKey, userID } = useZoteroStore.getState();
  if (!apiKey || !userID) throw new Error("connect Zotero in Settings first");
  const there = inLibrary(paper?.title ?? entry.title);
  if (there) return there;
  const [result] = await createZoteroItems(apiKey, userID, [
    zoteroFields(paper, entry),
  ]);
  if (!result || "error" in result) {
    throw new Error(
      result && "error" in result ? result.error : "Zotero didn't save it.",
    );
  }
  return result.key;
}

/** The first free copy that's really a PDF, and where it came from. */
async function download(
  urls: string[],
): Promise<{ bytes: Uint8Array; url: string } | null> {
  for (const url of urls.slice(0, 6)) {
    try {
      const buffer = await invoke<ArrayBuffer>("fetch_pdf", { url });
      return { bytes: new Uint8Array(buffer), url };
    } catch {
      // A landing page, a login, gone: the next one.
    }
  }
  return null;
}

/** A free copy of the paper, downloaded, if there's one. */
export async function freeCopy(paper: {
  doi?: string;
  title: string;
  year?: string;
}): Promise<{ bytes: Uint8Array; url: string } | null> {
  return download(await openCopies(paper));
}

/**
 * A paper just put in Zotero, given its free PDF if there's one: says how
 * it went, with a way to look further when there's none.
 */
export async function attachFreeCopy(
  itemKey: string,
  paper: { doi?: string; title: string; year?: string; by?: string },
): Promise<void> {
  const { apiKey, userID } = useZoteroStore.getState();
  if (!apiKey || !userID) return;
  const id = toast.loading("Looking for a free PDF…");
  try {
    const copy = await freeCopy(paper);
    if (!copy) {
      toast.info("No free PDF found.", {
        id,
        action: { label: "Look for it", onClick: () => lookElsewhere(paper) },
      });
      return;
    }
    await attachPdf(apiKey, userID, itemKey, {
      bytes: copy.bytes,
      filename: pdfName(paper),
      url: copy.url,
    });
    void useZoteroLibrary.getState().sync(apiKey, userID);
    toast.success("Got the PDF, added to Zotero.", {
      id,
      action: {
        label: "Read",
        onClick: () => openToRead(itemKey, paper.title),
      },
    });
  } catch (err) {
    toast.error(
      `Couldn't add the PDF: ${err instanceof Error ? err.message : String(err)}`,
      { id },
    );
  }
}

/** "Rossman 1998 - Title.pdf": a file name people can tell apart. */
export function pdfName(paper: { title: string; by?: string }): string {
  const by = (paper.by ?? "").replace(/,| et al\.| & .*/g, "").trim();
  const name = `${by ? `${by} - ` : ""}${paper.title}`
    .replace(/[/\\:*?"<>|\n\r\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return `${name || "paper"}.pdf`;
}

/** Where the paper can be got by hand: through the library, or searched. */
export function elsewhere(paper: { doi?: string; title: string }): string {
  const proxy = useSettingsStore.getState().libraryProxy.trim();
  if (paper.doi) {
    const page = `https://doi.org/${paper.doi}`;
    return proxy ? `${proxy}${page}` : page;
  }
  return `https://scholar.google.com/scholar?q=${encodeURIComponent(paper.title)}`;
}

const lookElsewhere = (paper: { doi?: string; title: string }) =>
  void shellOpen(elsewhere(paper)).catch(() =>
    toast.error("Couldn't open the browser."),
  );

/** The PDF kept on this computer, for a paper not in Zotero. */
async function saveHere(bytes: Uint8Array, name: string): Promise<string> {
  const folder = await join(await documentDir(), "Latex4All Papers");
  await mkdir(folder, { recursive: true });
  const path = await join(folder, name);
  await writeFile(path, bytes);
  return path;
}

export type GetResult = "got" | "none" | "failed";

/**
 * Gets a paper's PDF: a free copy, attached to the paper in Zotero (put
 * there if it wasn't), or kept on this computer without Zotero. `quiet`
 * leaves the telling to the caller (getting several at once).
 */
export async function getPdf(
  list: PlanList,
  item: ReadingItem,
  quiet = false,
): Promise<GetResult> {
  const id = quiet ? undefined : toast.loading("Looking for a free copy…");
  const done = (
    kind: "success" | "info" | "error",
    text: string,
    action?: { label: string; onClick: () => void },
  ) => {
    if (quiet) return;
    toast[kind](text, { id, ...(action ? { action } : {}) });
  };
  try {
    const mirror = useZoteroLibrary.getState().mirror;
    const known = item.itemKey ? mirror?.items[item.itemKey] : undefined;
    const year = known?.year || /\b(1[89]|20)\d{2}\b/.exec(item.by ?? "")?.[0];
    // Its first author, if known: a title alone doesn't start with one.
    const author =
      known?.creators.split(/,\s*/)[0] ||
      /^[^,&]+/
        .exec(item.by ?? "")?.[0]
        .replace(/ et al\.?$/, "")
        .trim() ||
      "";
    const found = await identify({
      text: [item.by, item.title].filter(Boolean).join(" "),
      doi: item.doi,
      title: known?.title ?? item.title,
      year,
      author,
    });
    const paper = {
      doi: found?.doi ?? item.doi,
      title: found?.title ?? known?.title ?? item.title,
      year: found?.year ?? year,
    };
    const copy = await freeCopy(paper);
    if (!copy) {
      done("info", "No free copy found.", {
        label: "Look for it",
        onClick: () => lookElsewhere(paper),
      });
      return "none";
    }

    const name = pdfName({ title: paper.title, by: item.by });
    const { apiKey, userID } = useZoteroStore.getState();
    if (!apiKey || !userID) {
      const path = await saveHere(copy.bytes, name);
      if (!item.itemKey) {
        await editPlan(list, (p) =>
          setReadingLink(
            p,
            item.ref,
            { url: `file://${encodeURI(path)}` },
            paper.title,
          ),
        );
      }
      done("success", "Got the PDF, in Documents › Latex4All Papers.");
      return "got";
    }

    const key =
      item.itemKey ??
      (await putInZotero(found, { title: paper.title, doi: paper.doi }));
    try {
      await attachPdf(apiKey, userID, key, {
        bytes: copy.bytes,
        filename: name,
        url: copy.url,
      });
    } catch (err) {
      // Zotero wouldn't take it (its storage full): kept here instead.
      const path = await saveHere(copy.bytes, name);
      if (!item.itemKey) {
        await editPlan(list, (p) => linkReading(p, item.ref, key, paper.title));
      }
      done(
        "error",
        `Zotero didn't take the PDF (${err instanceof Error ? err.message : String(err)}). It's in Documents › Latex4All Papers.`,
        {
          label: "Show",
          onClick: () => void shellOpen(`file://${encodeURI(path)}`),
        },
      );
      return "got";
    }
    if (!item.itemKey) {
      await editPlan(list, (p) => linkReading(p, item.ref, key, paper.title));
    }
    void useZoteroLibrary.getState().sync(apiKey, userID);
    done("success", "Got the PDF, added to Zotero.", {
      label: "Read",
      onClick: () => openToRead(key, paper.title),
    });
    return "got";
  } catch (err) {
    done(
      "error",
      `Couldn't get it: ${err instanceof Error ? err.message : String(err)}`,
    );
    return "failed";
  }
}

/** Gets every paper's PDF there's a free copy of, one after another. */
export async function getPdfs(
  rows: { list: PlanList; item: ReadingItem }[],
): Promise<void> {
  const id = toast.loading(`Looking for ${rows.length} free copies…`);
  let got = 0;
  for (const [i, r] of rows.entries()) {
    toast.loading(`Looking for free copies… ${i + 1} of ${rows.length}`, {
      id,
    });
    if ((await getPdf(r.list, r.item, true)) === "got") got++;
  }
  const left = rows.length - got;
  toast[got ? "success" : "info"](
    got === 0
      ? "No free copies found."
      : `Got ${got} PDF${got === 1 ? "" : "s"}${left ? `; ${left} had no free copy` : ""}.`,
    { id },
  );
}
