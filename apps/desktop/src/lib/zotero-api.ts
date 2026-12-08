import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-shell";
import { useSettingsStore } from "@/stores/settings-store";
import { databaseResponse } from "./zotero-db";
import {
  forgetZoteroApp,
  localZoteroRequest,
  noteFailed,
  noteServed,
  noteWebDown,
  ZoteroAppDeniedError,
  type ZoteroServedBy,
  type ZoteroSource,
  useZoteroConnection,
  withZoteroSource,
  zoteroAppStatus,
  zoteroSource,
} from "./zotero-source";

const ZOTERO_BASE = "https://api.zotero.org";

export interface ZoteroCredentials {
  apiKey: string;
  userID: string;
  username: string;
}

export interface ZoteroCollection {
  key: string;
  name: string;
  parentKey: string | false;
  itemCount: number;
}

/** Result of importing a collection */
export interface CollectionImportResult {
  bibtex: string;
  libraryVersion: number;
  keyMap: Record<string, string>;
  totalItems: number;
}

/** Result of an incremental sync */
export interface CollectionSyncResult {
  updatedEntries: { key: string; citekey: string; bibtex: string }[];
  deletedKeys: string[];
  libraryVersion: number;
}

// ─── OAuth Flow (via Tauri Rust backend) ───

export async function startOAuth(): Promise<void> {
  const result = await invoke<{ authorize_url: string }>("zotero_start_oauth");
  await open(result.authorize_url);
}

export async function completeOAuth(): Promise<ZoteroCredentials> {
  const result = await invoke<{
    api_key: string;
    user_id: string;
    username: string;
  }>("zotero_complete_oauth");
  return {
    apiKey: result.api_key,
    userID: result.user_id,
    username: result.username,
  };
}

export async function cancelOAuth(): Promise<void> {
  await invoke("zotero_cancel_oauth");
}

// ─── Zotero Web API v3 ───

/** Statuses Zotero sends when it's busy or briefly down; worth asking again. */
const RETRY_STATUSES = new Set([429, 500, 502, 503, 504]);
const RETRY_DELAYS_MS = [1000, 3000, 8000];

/**
 * How long Zotero asked us to wait (Retry-After or Backoff), or null when
 * that's over 15 s: it's down for now, and waiting would only stall.
 */
export function retryDelayMs(
  response: Response,
  fallback: number,
): number | null {
  const asked = Number(
    response.headers.get("Retry-After") ?? response.headers.get("Backoff"),
  );
  if (!(asked > 0)) return fallback;
  return asked <= 15 ? asked * 1000 : null;
}

/** The message for a failed request, in words for the busy cases. */
export function zoteroErrorMessage(status: number): string {
  if (status === 429)
    return "Zotero is limiting requests. Try again in a minute.";
  if (status === 503 || status === 502 || status === 504)
    return `Zotero is temporarily unavailable (${status}). Try again in a minute.`;
  return `Zotero API error: ${status}`;
}

export interface ZoteroRequest {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  headers?: Record<string, string>;
  body?: string;
  /** Where to send it, and only there; by default as the settings say. */
  source?: ZoteroSource;
}

/**
 * One request to Zotero's API (see zotero-source.ts for where it goes):
 * zotero.org — asked again when briefly busy — or the Zotero app; when
 * zotero.org fails, the app as a fallback and, for reads, Zotero's
 * database, as the settings allow. A request given a `source` goes there
 * only. Returns the response as it came; the caller decides what a status
 * means.
 */
export async function zoteroRequest(
  apiKey: string,
  path: string,
  { method = "GET", headers = {}, body, source }: ZoteroRequest = {},
): Promise<Response> {
  const settings = useSettingsStore.getState();
  const via = source ?? (await zoteroSource());
  const fromApp = async () => {
    const response = await localZoteroRequest(method, path, headers, body);
    noteServed("local");
    return response;
  };
  if (via === "local") {
    try {
      return await fromApp();
    } catch (err) {
      // The app closed: zotero.org instead, unless the caller needs the app.
      forgetZoteroApp();
      if (source || err instanceof ZoteroAppDeniedError) throw err;
    }
  }

  let response: Response | null = null;
  for (let attempt = 0; ; attempt++) {
    try {
      response = await fetch(`${ZOTERO_BASE}${path}`, {
        method,
        headers: {
          "Zotero-API-Key": apiKey,
          "Zotero-API-Version": "3",
          ...headers,
        },
        body,
      });
    } catch {
      response = null;
      break;
    }
    const retry =
      method === "GET" &&
      RETRY_STATUSES.has(response.status) &&
      attempt < RETRY_DELAYS_MS.length
        ? retryDelayMs(response, RETRY_DELAYS_MS[attempt])
        : null;
    if (retry === null) break;
    await new Promise((resolve) => setTimeout(resolve, retry));
  }
  if (response && !RETRY_STATUSES.has(response.status)) {
    noteServed("web");
    return response;
  }

  // zotero.org is down or out of reach.
  noteWebDown();
  if (!source) {
    if (
      via === "web" &&
      settings.zoteroAppMode === "fallback" &&
      (await zoteroAppStatus()) === "on"
    ) {
      try {
        return await fromApp();
      } catch (err) {
        forgetZoteroApp();
        if (err instanceof ZoteroAppDeniedError) throw err;
      }
    }
    if (method === "GET" && settings.zoteroDatabaseFallback) {
      const answer = await databaseResponse(path);
      noteServed("database");
      return answer;
    }
  }
  noteFailed();
  if (response) return response;
  throw new Error("Can't reach zotero.org. Check your connection.");
}

/** A read; throws unless Zotero answered with what was asked for. */
export async function zoteroFetch(
  apiKey: string,
  path: string,
  headers?: Record<string, string>,
  source?: ZoteroSource,
): Promise<Response> {
  const response = await zoteroRequest(apiKey, path, { headers, source });
  if (response.ok || response.status === 304) return response;
  if (response.status === 403) throw new Error("Invalid or expired API key");
  throw new Error(zoteroErrorMessage(response.status));
}

/** A write; throws unless Zotero saved it. */
async function zoteroWrite(
  apiKey: string,
  path: string,
  request: ZoteroRequest,
): Promise<Response> {
  const response = await zoteroRequest(apiKey, path, {
    ...request,
    headers: { "Content-Type": "application/json", ...request.headers },
  });
  if (response.status === 403) {
    throw useZoteroConnection.getState().servedBy === "local"
      ? new ZoteroAppDeniedError()
      : new ZoteroWriteDeniedError();
  }
  if (!response.ok) throw new Error(zoteroErrorMessage(response.status));
  return response;
}

/** The citation key of a BibTeX entry — the `foo` in `@article{foo, ...}`. */
export function extractCitekey(bibtex: string): string {
  const match = bibtex.match(/@\w+\{([^,\s]+)/);
  return match ? match[1] : "";
}

export async function validateApiKey(
  apiKey: string,
): Promise<ZoteroCredentials> {
  // Only zotero.org knows its own keys.
  const response = await zoteroFetch(apiKey, "/keys/current", undefined, "web");
  const data = await response.json();
  return {
    apiKey,
    userID: String(data.userID),
    username: data.username ?? "",
  };
}

// ─── Collections ───

export async function fetchCollections(
  apiKey: string,
  userID: string,
  source?: ZoteroSource,
): Promise<ZoteroCollection[]> {
  const result: ZoteroCollection[] = [];
  let start = 0;
  const limit = 100;

  while (true) {
    const params = new URLSearchParams({
      format: "json",
      limit: String(limit),
      start: String(start),
    });
    const response = await zoteroFetch(
      apiKey,
      `/users/${userID}/collections?${params}`,
      undefined,
      source,
    );
    const data = (await response.json()) as {
      key: string;
      data: { key: string; name: string; parentCollection: string | false };
      meta: { numItems: number };
    }[];
    if (data.length === 0) break;

    for (const c of data) {
      result.push({
        key: c.key,
        name: c.data.name,
        parentKey: c.data.parentCollection,
        itemCount: c.meta.numItems,
      });
    }

    if (data.length < limit) break;
    start += limit;
  }

  return result;
}

// ─── Collection Import (full download) ───

/**
 * Fetches all items (with bibtex) across one or more "items/top" endpoints,
 * deduplicating by item key (an item can belong to more than one collection
 * in a subtree, e.g. both a parent and a child collection).
 */
async function fetchItemsFromPaths(
  apiKey: string,
  basePaths: string[],
  onProgress?: (loaded: number, total: number) => void,
  source?: ZoteroSource,
): Promise<CollectionImportResult> {
  const bibtexByKey = new Map<string, string>();
  const keyMap: Record<string, string> = {};
  let libraryVersion = 0;
  let grandTotal = 0;
  let grandLoaded = 0;

  for (const basePath of basePaths) {
    let start = 0;
    const limit = 100;
    let total = 0;

    while (true) {
      const params = new URLSearchParams({
        format: "json",
        include: "bibtex",
        limit: String(limit),
        start: String(start),
      });
      const response = await zoteroFetch(
        apiKey,
        `${basePath}?${params}`,
        undefined,
        source,
      );

      if (start === 0) {
        total = Number(response.headers.get("Total-Results") ?? 0);
        grandTotal += total;
      }
      const version = Number(
        response.headers.get("Last-Modified-Version") ?? 0,
      );
      if (version > libraryVersion) libraryVersion = version;

      const items = (await response.json()) as {
        key: string;
        bibtex?: string;
      }[];
      if (items.length === 0) break;

      for (const item of items) {
        const bibtex = item.bibtex ?? "";
        if (!bibtex.trim()) continue;
        if (!bibtexByKey.has(item.key)) {
          const citekey = extractCitekey(bibtex);
          if (citekey) keyMap[item.key] = citekey;
          bibtexByKey.set(item.key, bibtex);
        }
      }

      start += limit;
      grandLoaded += items.length;
      onProgress?.(Math.min(grandLoaded, grandTotal), grandTotal);
      if (start >= total) break;
    }
  }

  return {
    bibtex: Array.from(bibtexByKey.values()).join("\n\n"),
    libraryVersion,
    keyMap,
    totalItems: bibtexByKey.size,
  };
}

/**
 * Import all items from one or more collections (e.g. a collection plus all
 * of its nested subcollections). Pass collectionKeys = null to import the
 * entire "My Library" (all top-level items across the whole library).
 */
export async function importCollection(
  apiKey: string,
  userID: string,
  collectionKeys: string[] | null,
  onProgress?: (loaded: number, total: number) => void,
  source?: ZoteroSource,
): Promise<CollectionImportResult> {
  const basePaths = collectionKeys
    ? collectionKeys.map(
        (key) => `/users/${userID}/collections/${key}/items/top`,
      )
    : [`/users/${userID}/items/top`];

  return fetchItemsFromPaths(apiKey, basePaths, onProgress, source);
}

// ─── Incremental Sync ───

/**
 * Sync changes for one or more collections (a collection plus its
 * subcollections) since lastVersion. collectionKeys = null syncs the entire
 * library.
 *
 * Note: Zotero's `since` param works at the library level (not per-collection),
 * so for collection sync we re-fetch all collection items and diff locally.
 */
export async function syncCollection(
  apiKey: string,
  userID: string,
  collectionKeys: string[] | null,
  lastVersion: number,
  onProgress?: (loaded: number, total: number) => void,
  source?: ZoteroSource,
): Promise<CollectionSyncResult> {
  // For "My Library" (all items), we can use the `since` param
  if (!collectionKeys) {
    return syncFullLibrary(apiKey, userID, lastVersion, onProgress, source);
  }

  // For a specific collection subtree, re-fetch all items and diff against keyMap
  // (Zotero API doesn't support `since` scoped to a collection)
  const result = await importCollection(
    apiKey,
    userID,
    collectionKeys,
    onProgress,
    source,
  );

  return {
    updatedEntries: Object.entries(result.keyMap).map(([key, citekey]) => {
      // Extract the bibtex for this citekey from the full bibtex string
      const bibtexEntries = result.bibtex.split(/\n(?=@)/);
      const entry =
        bibtexEntries.find((e) => extractCitekey(e) === citekey) ?? "";
      return { key, citekey, bibtex: entry };
    }),
    deletedKeys: [],
    libraryVersion: result.libraryVersion,
  };
}

async function syncFullLibrary(
  apiKey: string,
  userID: string,
  lastVersion: number,
  onProgress?: (loaded: number, total: number) => void,
  source?: ZoteroSource,
): Promise<CollectionSyncResult> {
  const updatedEntries: CollectionSyncResult["updatedEntries"] = [];
  let start = 0;
  const limit = 100;
  let total = 0;
  let newVersion = lastVersion;

  while (true) {
    const params = new URLSearchParams({
      since: String(lastVersion),
      format: "json",
      include: "bibtex",
      limit: String(limit),
      start: String(start),
    });
    const response = await zoteroFetch(
      apiKey,
      `/users/${userID}/items/top?${params}`,
      undefined,
      source,
    );

    if (start === 0) {
      total = Number(response.headers.get("Total-Results") ?? 0);
      newVersion = Number(
        response.headers.get("Last-Modified-Version") ?? lastVersion,
      );
    }

    const items = (await response.json()) as { key: string; bibtex?: string }[];
    if (items.length === 0) break;

    for (const item of items) {
      const bibtex = item.bibtex ?? "";
      if (!bibtex.trim()) continue;
      const citekey = extractCitekey(bibtex);
      updatedEntries.push({ key: item.key, citekey, bibtex });
    }

    start += limit;
    onProgress?.(Math.min(start, total), total);
    if (start >= total) break;
  }

  // Fetch deleted items
  const deletedResponse = await zoteroFetch(
    apiKey,
    `/users/${userID}/deleted?since=${lastVersion}`,
    undefined,
    source,
  );
  const deleted = (await deletedResponse.json()) as { items?: string[] };
  const deletedKeys = deleted.items ?? [];

  if (!newVersion || newVersion === lastVersion) {
    newVersion = Number(
      deletedResponse.headers.get("Last-Modified-Version") ?? lastVersion,
    );
  }

  return { updatedEntries, deletedKeys, libraryVersion: newVersion };
}

// ─── Library Browsing (read-only, for the Quick Reference panel) ───

export interface ZoteroItemSummary {
  key: string;
  title: string;
  /** Creator surnames, comma-separated, in Zotero's own order. */
  creators: string;
  /** Publication year, or "" when the item's date has none to read. */
  year: string;
  /** Zotero's raw `date` field, kept verbatim for sorting — it is free text
   * ("2020-05-12", "May 2020", "in press"), so it is not safe to display. */
  date: string;
  /** Zotero's item type ("journalArticle", "book"…). */
  itemType?: string;
}

/**
 * The publication year in a Zotero `date`, or null.
 *
 * Zotero stores dates as whatever the user or the translator typed, so the
 * year is not reliably the first four characters: "May 2020", "12/05/2020"
 * and "2020-05-12" are all ordinary. Take the first plausible 4-digit year
 * instead, and only accept one that could actually be a publication year.
 */
export function parsePublicationYear(date: string): number | null {
  for (const match of date.matchAll(/\d{4}/g)) {
    const year = Number(match[0]);
    if (year >= 1000 && year <= 2999) return year;
  }
  return null;
}

/** Top-level items (not attachments/notes) in a collection, or the whole library when collectionKey is null. */
export async function fetchLibraryItems(
  apiKey: string,
  userID: string,
  collectionKey: string | null,
): Promise<ZoteroItemSummary[]> {
  const basePath = collectionKey
    ? `/users/${userID}/collections/${collectionKey}/items/top`
    : `/users/${userID}/items/top`;

  const result: ZoteroItemSummary[] = [];
  let start = 0;
  const limit = 100;

  while (true) {
    const params = new URLSearchParams({
      format: "json",
      limit: String(limit),
      start: String(start),
    });
    const response = await zoteroFetch(apiKey, `${basePath}?${params}`);
    const items = (await response.json()) as {
      key: string;
      data: {
        itemType: string;
        title?: string;
        creators?: { lastName?: string; name?: string }[];
        date?: string;
      };
    }[];
    if (items.length === 0) break;

    for (const item of items) {
      if (
        item.data.itemType === "attachment" ||
        item.data.itemType === "note"
      ) {
        continue;
      }
      const creators = (item.data.creators ?? [])
        .map((c) => c.lastName ?? c.name ?? "")
        .filter(Boolean)
        .join(", ");
      const date = item.data.date ?? "";
      const year = parsePublicationYear(date);
      result.push({
        key: item.key,
        title: item.data.title || "Untitled",
        creators,
        year: year === null ? "" : String(year),
        date,
        itemType: item.data.itemType,
      });
    }

    if (items.length < limit) break;
    start += limit;
  }

  return result;
}

/**
 * BibTeX for one item, rendered by Zotero's own translator — the same source
 * as a whole-collection import, so an entry added this way is byte-identical
 * to one that would arrive via sync.
 */
export async function fetchItemBibtex(
  apiKey: string,
  userID: string,
  itemKey: string,
): Promise<string> {
  const params = new URLSearchParams({ format: "json", include: "bibtex" });
  const response = await zoteroFetch(
    apiKey,
    `/users/${userID}/items/${itemKey}?${params}`,
  );
  const item = (await response.json()) as { bibtex?: string };
  return (item.bibtex ?? "").trim();
}

/** The first PDF attachment directly under an item, if any. */
export interface ZoteroAttachmentInfo {
  key: string;
  filename: string;
  /**
   * Only "imported_file"/"imported_url" attachments are stored in Zotero's
   * cloud and fetchable via the /file endpoint. "linked_file" attachments
   * just point at a path on the machine that added them, and "linked_url"
   * attachments point at an external URL — neither has bytes Zotero can serve.
   */
  downloadable: boolean;
}

/** The item an attachment belongs to (its paper), or null. */
export async function fetchAttachmentParent(
  apiKey: string,
  userID: string,
  attachmentKey: string,
): Promise<string | null> {
  const response = await zoteroFetch(
    apiKey,
    `/users/${userID}/items/${attachmentKey}`,
  );
  const item = (await response.json()) as { data?: { parentItem?: string } };
  return item.data?.parentItem ?? null;
}

export async function findPdfAttachment(
  apiKey: string,
  userID: string,
  itemKey: string,
): Promise<ZoteroAttachmentInfo | null> {
  const response = await zoteroFetch(
    apiKey,
    `/users/${userID}/items/${itemKey}/children?format=json`,
  );
  const children = (await response.json()) as {
    key: string;
    data: {
      itemType: string;
      contentType?: string;
      filename?: string;
      linkMode?: string;
    };
  }[];
  const pdf = children.find(
    (c) =>
      c.data.itemType === "attachment" &&
      c.data.contentType === "application/pdf",
  );
  if (!pdf) return null;
  return {
    key: pdf.key,
    filename: pdf.data.filename || "document.pdf",
    downloadable:
      pdf.data.linkMode === "imported_file" ||
      pdf.data.linkMode === "imported_url",
  };
}

/** Downloads an attachment's file bytes (follows Zotero's redirect to its storage backend). */
/**
 * Downloads via the Rust backend rather than the webview's fetch(): the /file
 * endpoint redirects to Zotero's storage backend, which is either not covered
 * by — or inconsistently subject to — the webview's CSP connect-src. Rust-side
 * HTTP isn't CSP-governed at all, so this sidesteps the problem entirely.
 */
export async function downloadAttachmentFile(
  apiKey: string,
  userID: string,
  attachmentKey: string,
): Promise<Uint8Array> {
  const settings = useSettingsStore.getState();
  try {
    const { bytes, source } = await invoke<{
      bytes: number[];
      source: ZoteroServedBy;
    }>("zotero_download_attachment", {
      apiKey,
      userId: userID,
      attachmentKey,
      appMode: settings.zoteroAppMode,
      useDatabase: settings.zoteroDatabaseFallback,
    });
    // Not from zotero.org when it was asked first: it failed.
    if (source !== "web" && settings.zoteroAppMode !== "always") noteWebDown();
    noteServed(source);
    return new Uint8Array(bytes);
  } catch (err) {
    noteWebDown();
    noteFailed();
    throw err;
  }
}

export interface ZoteroAnnotation {
  /** The annotation's item key, which zotero:// links name it by. */
  key?: string;
  /** What was highlighted, the note on it, and the page's own label. */
  text?: string;
  comment?: string;
  pageLabel?: string;
  pageIndex: number;
  rects: [number, number, number, number][];
  color: string;
  type: "highlight" | "underline" | "ink" | "image";
  /** Ink: its strokes (PDF points, origin bottom left) and their width. */
  paths?: number[][];
  width?: number;
  tool?: InkTool;
  pressures?: number[][];
}

/**
 * The top-level Zotero item behind a citation key: the one whose BibTeX key
 * is exactly `key`, or failing that a lone match on the key's name and year.
 */
export async function findItemForCitekey(
  apiKey: string,
  userID: string,
  key: string,
  search: { words: string; year: string | null },
): Promise<string | null> {
  const params = new URLSearchParams({
    q: search.words,
    qmode: "titleCreatorYear",
    include: "bibtex,data",
    limit: "25",
  });
  const response = await zoteroFetch(
    apiKey,
    `/users/${userID}/items/top?${params}`,
  );
  const items = (await response.json()) as {
    key: string;
    bibtex?: string;
    data?: { date?: string; itemType?: string };
  }[];
  const exact = items.find((i) => i.bibtex && extractCitekey(i.bibtex) === key);
  if (exact) return exact.key;
  const sameYear = items.filter(
    (i) =>
      i.data?.itemType !== "attachment" &&
      i.data?.itemType !== "note" &&
      (!search.year || (i.data?.date ?? "").includes(search.year)),
  );
  return sameYear.length === 1 ? sameYear[0].key : null;
}

/** Adds a tag to a Zotero item, keeping its others. */
export async function addZoteroTag(
  apiKey: string,
  userID: string,
  itemKey: string,
  tag: string,
): Promise<void> {
  // Read and write in one place: versions differ between the two.
  await withZoteroSource(async (source) => {
    const current = await zoteroFetch(
      apiKey,
      `/users/${userID}/items/${itemKey}`,
      undefined,
      source,
    );
    const item = (await current.json()) as {
      version: number;
      data: { tags?: { tag: string; type?: number }[] };
    };
    const tags = item.data.tags ?? [];
    if (tags.some((t) => t.tag.toLowerCase() === tag.toLowerCase())) return;
    await zoteroWrite(apiKey, `/users/${userID}/items/${itemKey}`, {
      method: "PATCH",
      source,
      headers: { "If-Unmodified-Since-Version": String(item.version) },
      body: JSON.stringify({ tags: [...tags, { tag }] }),
    });
  });
}

/** Takes a tag off a Zotero item, keeping its others (any case matches). */
export async function removeZoteroTag(
  apiKey: string,
  userID: string,
  itemKey: string,
  tag: string,
): Promise<void> {
  await withZoteroSource(async (source) => {
    const current = await zoteroFetch(
      apiKey,
      `/users/${userID}/items/${itemKey}`,
      undefined,
      source,
    );
    const item = (await current.json()) as {
      version: number;
      data: { tags?: { tag: string; type?: number }[] };
    };
    const tags = item.data.tags ?? [];
    const kept = tags.filter((t) => t.tag.toLowerCase() !== tag.toLowerCase());
    if (kept.length === tags.length) return;
    await zoteroWrite(apiKey, `/users/${userID}/items/${itemKey}`, {
      method: "PATCH",
      source,
      headers: { "If-Unmodified-Since-Version": String(item.version) },
      body: JSON.stringify({ tags: kept }),
    });
  });
}

/** The item's current version, for a write that mustn't undo another's. */
async function itemVersion(
  apiKey: string,
  userID: string,
  key: string,
  source: ZoteroSource,
) {
  const current = await zoteroFetch(
    apiKey,
    `/users/${userID}/items/${key}`,
    undefined,
    source,
  );
  return ((await current.json()) as { version: number }).version;
}

async function writeItem(
  apiKey: string,
  userID: string,
  key: string,
  method: "PATCH" | "DELETE",
  body?: object,
) {
  await withZoteroSource(async (source) =>
    zoteroWrite(apiKey, `/users/${userID}/items/${key}`, {
      method,
      source,
      headers: {
        "If-Unmodified-Since-Version": String(
          await itemVersion(apiKey, userID, key, source),
        ),
      },
      body: body ? JSON.stringify(body) : undefined,
    }),
  );
}

/** Changes a highlight's color or note in Zotero. */
export function updateZoteroAnnotation(
  apiKey: string,
  userID: string,
  key: string,
  change: {
    color?: string;
    comment?: string;
    position?: string;
    /** The highlighted text (a highlight extended to more lines). */
    text?: string;
  },
): Promise<void> {
  return writeItem(apiKey, userID, key, "PATCH", {
    ...(change.color !== undefined ? { annotationColor: change.color } : {}),
    ...(change.text !== undefined ? { annotationText: change.text } : {}),
    ...(change.position !== undefined
      ? { annotationPosition: change.position }
      : {}),
    ...(change.comment !== undefined
      ? { annotationComment: change.comment }
      : {}),
  });
}

/** How many items carry a tag. */
export async function countZoteroTag(
  apiKey: string,
  userID: string,
  tag: string,
): Promise<number> {
  const params = new URLSearchParams({ tag, limit: "1", format: "keys" });
  const response = await zoteroFetch(
    apiKey,
    `/users/${userID}/items?${params}`,
  );
  const total = Number(response.headers.get("Total-Results"));
  if (Number.isFinite(total) && response.headers.has("Total-Results"))
    return total;
  return (await response.text()).split("\n").filter(Boolean).length;
}

/**
 * Renames a tag on every item carrying it (Zotero has no rename of its own
 * in its API): each item's tags are rewritten, 50 items at a time. Returns
 * how many items were changed.
 */
export async function renameZoteroTag(
  apiKey: string,
  userID: string,
  from: string,
  to: string,
  onProgress?: (done: number, total: number) => void,
): Promise<number> {
  return withZoteroSource(async (source) => {
    type Tagged = {
      key: string;
      version: number;
      data: { tags?: { tag: string; type?: number }[] };
    };
    const items: Tagged[] = [];
    for (let start = 0; ; start += 100) {
      const params = new URLSearchParams({
        tag: from,
        limit: "100",
        start: String(start),
      });
      const page = (await (
        await zoteroFetch(
          apiKey,
          `/users/${userID}/items?${params}`,
          undefined,
          source,
        )
      ).json()) as Tagged[];
      items.push(...page);
      if (page.length < 100) break;
    }
    let done = 0;
    for (let i = 0; i < items.length; i += 50) {
      const batch = items.slice(i, i + 50).map((item) => {
        const tags = item.data.tags ?? [];
        const kept = tags.filter((t) => t.tag !== from);
        const has = kept.some((t) => t.tag === to);
        return {
          key: item.key,
          version: item.version,
          tags: has ? kept : [...kept, { tag: to }],
        };
      });
      const response = await zoteroWrite(apiKey, `/users/${userID}/items`, {
        method: "POST",
        source,
        body: JSON.stringify(batch),
      });
      const result = (await response.json()) as {
        failed?: Record<string, { message?: string }>;
      };
      const failed = Object.values(result.failed ?? {});
      if (failed.length) {
        throw new Error(
          failed[0]?.message ?? "Zotero didn't save some of them.",
        );
      }
      done += batch.length;
      onProgress?.(done, items.length);
    }
    return done;
  });
}

/** Changes some of an item's fields in Zotero (the rest stay). */
export function updateZoteroItem(
  apiKey: string,
  userID: string,
  key: string,
  change: Record<string, unknown>,
): Promise<void> {
  return writeItem(apiKey, userID, key, "PATCH", change);
}

/** Deletes a highlight (or any item) from Zotero. */
export function deleteZoteroItem(
  apiKey: string,
  userID: string,
  key: string,
): Promise<void> {
  return writeItem(apiKey, userID, key, "DELETE");
}

/** Zotero's own highlight colors, which its apps show as named swatches. */
export const ZOTERO_HIGHLIGHT_COLORS = {
  yellow: "#ffd400",
  red: "#ff6666",
  green: "#5fb236",
  blue: "#2ea8e5",
  purple: "#a28ae5",
  magenta: "#e56eee",
  orange: "#f19837",
  gray: "#aaaaaa",
} as const;

export interface NewZoteroHighlight {
  pageIndex: number;
  pageLabel?: string;
  /** PDF coordinates, origin bottom-left: [x1, y1, x2, y2] per line. */
  rects: [number, number, number, number][];
  text: string;
  comment?: string;
  color: string;
  /** An area of the page (a figure, a table), as Zotero's "select area"
   *  makes: an image annotation, its one rect the area. */
  type?: "highlight" | "image";
}

export class ZoteroWriteDeniedError extends Error {
  constructor() {
    super(
      "Zotero didn't allow saving. Reconnect Zotero in Settings → Zotero so Latex4All may write to your library (or use an API key with write access).",
    );
  }
}

/** Zotero's reading order for annotations: page, offset, distance from the top. */
export function annotationSortIndex(pageIndex: number, top: number): string {
  const pad = (n: number, w: number) =>
    String(Math.max(0, Math.round(n)))
      .padStart(w, "0")
      .slice(-w);
  return `${pad(pageIndex, 5)}|${pad(0, 6)}|${pad(top, 5)}`;
}

/**
 * Saves a highlight on a PDF attachment in the Zotero library, where the
 * Zotero apps (and anything syncing from Zotero) see it like one made there.
 * Returns the new annotation's key.
 */
export async function createZoteroHighlight(
  apiKey: string,
  userID: string,
  attachmentKey: string,
  highlight: NewZoteroHighlight,
  pageHeight: number,
): Promise<string> {
  const top = Math.max(...highlight.rects.map((r) => r[3]));
  const body = [
    {
      itemType: "annotation",
      parentItem: attachmentKey,
      annotationType: highlight.type ?? "highlight",
      ...(highlight.type === "image" ? {} : { annotationText: highlight.text }),
      annotationComment: highlight.comment ?? "",
      annotationColor: highlight.color,
      annotationPageLabel:
        highlight.pageLabel ?? String(highlight.pageIndex + 1),
      annotationSortIndex: annotationSortIndex(
        highlight.pageIndex,
        pageHeight - top,
      ),
      annotationPosition: JSON.stringify({
        pageIndex: highlight.pageIndex,
        rects: highlight.rects,
      }),
      tags: [],
    },
  ];
  const response = await zoteroWrite(apiKey, `/users/${userID}/items`, {
    method: "POST",
    headers: { "Zotero-Write-Token": crypto.randomUUID().replace(/-/g, "") },
    body: JSON.stringify(body),
  });
  const result = (await response.json()) as {
    successful?: Record<string, { key: string }>;
    failed?: Record<string, { message?: string }>;
  };
  const saved = result.successful?.["0"];
  if (!saved) {
    throw new Error(result.failed?.["0"]?.message ?? "Zotero didn't save it.");
  }
  return saved.key;
}

/** The pen a drawing was made with: Zotero draws every one as a plain
 * line; this app draws a fountain pen's pressure and a highlighter's
 * see-through ink too. */
export type InkTool = "pen" | "fountain" | "highlighter";

/** A drawing on a page: strokes in PDF points, as Zotero's ink keeps them. */
export interface NewZoteroInk {
  pageIndex: number;
  pageLabel?: string;
  /** Each stroke [x1, y1, x2, y2, …], origin at the page's bottom left. */
  paths: number[][];
  width: number;
  color: string;
  comment?: string;
  tool?: InkTool;
  /** Fountain pen: each point's width, as a share of `width`. */
  pressures?: number[][];
}

/** A drawing's position, as Zotero keeps it (and this app's pen beside). */
export function inkPosition(ink: {
  pageIndex: number;
  width: number;
  paths: number[][];
  tool?: InkTool;
  pressures?: number[][];
}): string {
  const r = (n: number) => Math.round(n * 1000) / 1000;
  return JSON.stringify({
    pageIndex: ink.pageIndex,
    width: ink.width,
    paths: ink.paths.map((p) => p.map(r)),
    // This app's pen and the pressure each point was drawn with, beside
    // what Zotero reads (Zotero draws a plain line of the width).
    ...((ink.tool && ink.tool !== "pen") || ink.pressures
      ? {
          latex4all: {
            tool: ink.tool ?? "pen",
            ...(ink.pressures
              ? {
                  pressures: ink.pressures.map((p) =>
                    p.map((n) => Math.round(n * 100) / 100),
                  ),
                }
              : {}),
          },
        }
      : {}),
  });
}

/** The box around some strokes, [x1, y1, x2, y2] in PDF points. */
export function inkBox(paths: number[][]): [number, number, number, number] {
  const xs = paths.flatMap((p) => p.filter((_, i) => i % 2 === 0));
  const ys = paths.flatMap((p) => p.filter((_, i) => i % 2 === 1));
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/**
 * Saves a drawing (the Apple Pencil's, say) on a PDF attachment as a Zotero
 * ink annotation: Zotero's apps show it, and it syncs like the rest.
 * Returns the new annotation's key.
 */
export async function createZoteroInk(
  apiKey: string,
  userID: string,
  attachmentKey: string,
  ink: NewZoteroInk,
  pageHeight: number,
): Promise<string> {
  const top = inkBox(ink.paths)[3];
  const body = [
    {
      itemType: "annotation",
      parentItem: attachmentKey,
      annotationType: "ink",
      annotationComment: ink.comment ?? "",
      annotationColor: ink.color,
      annotationPageLabel: ink.pageLabel ?? String(ink.pageIndex + 1),
      annotationSortIndex: annotationSortIndex(ink.pageIndex, pageHeight - top),
      annotationPosition: inkPosition(ink),
      tags: [],
    },
  ];
  const response = await zoteroWrite(apiKey, `/users/${userID}/items`, {
    method: "POST",
    headers: { "Zotero-Write-Token": crypto.randomUUID().replace(/-/g, "") },
    body: JSON.stringify(body),
  });
  const result = (await response.json()) as {
    successful?: Record<string, { key: string }>;
    failed?: Record<string, { message?: string }>;
  };
  const saved = result.successful?.["0"];
  if (!saved) {
    throw new Error(result.failed?.["0"]?.message ?? "Zotero didn't save it.");
  }
  return saved.key;
}

/** Highlight/underline annotations on a PDF attachment (a "child of a child" —
 * they're nested under the attachment, not the parent bibliographic item). */
export async function fetchAnnotations(
  apiKey: string,
  userID: string,
  attachmentKey: string,
): Promise<ZoteroAnnotation[]> {
  const result: ZoteroAnnotation[] = [];
  let start = 0;
  const limit = 100;

  while (true) {
    const params = new URLSearchParams({
      format: "json",
      // The Zotero app leaves annotations out of children unless asked.
      itemType: "annotation",
      limit: String(limit),
      start: String(start),
    });
    const response = await zoteroFetch(
      apiKey,
      `/users/${userID}/items/${attachmentKey}/children?${params}`,
    );
    const children = (await response.json()) as {
      key?: string;
      data: {
        key?: string;
        itemType: string;
        annotationText?: string;
        annotationComment?: string;
        annotationPageLabel?: string;
        annotationType?: string;
        annotationColor?: string;
        annotationPosition?: string;
      };
    }[];
    if (children.length === 0) break;

    for (const child of children) {
      if (child.data.itemType !== "annotation") continue;
      const type = child.data.annotationType;
      if (
        type !== "highlight" &&
        type !== "underline" &&
        type !== "ink" &&
        type !== "image"
      )
        continue;
      if (!child.data.annotationPosition) continue;
      if (type === "ink") {
        // A drawing: its strokes, and the box around them.
        try {
          const position = JSON.parse(child.data.annotationPosition) as {
            pageIndex: number;
            width?: number;
            paths?: number[][];
            latex4all?: { tool?: InkTool; pressures?: number[][] };
          };
          const paths = (position.paths ?? []).filter(
            (p) => Array.isArray(p) && p.length >= 2,
          );
          if (!paths.length) continue;
          result.push({
            key: child.key ?? child.data.key,
            comment: child.data.annotationComment,
            pageLabel: child.data.annotationPageLabel,
            pageIndex: position.pageIndex,
            rects: [inkBox(paths)],
            color: child.data.annotationColor || "#ffd400",
            type,
            paths,
            width: position.width ?? 2,
            tool: position.latex4all?.tool,
            pressures:
              position.latex4all?.pressures?.length === paths.length
                ? position.latex4all.pressures
                : undefined,
          });
        } catch {
          // Malformed: skip just this one.
        }
        continue;
      }
      try {
        const position = JSON.parse(child.data.annotationPosition) as {
          pageIndex: number;
          rects: [number, number, number, number][];
        };
        if (!Array.isArray(position.rects) || position.rects.length === 0) {
          continue;
        }
        result.push({
          key: child.key ?? child.data.key,
          text: child.data.annotationText,
          comment: child.data.annotationComment,
          pageLabel: child.data.annotationPageLabel,
          pageIndex: position.pageIndex,
          rects: position.rects,
          color: child.data.annotationColor || "#ffd400",
          type,
        });
      } catch {
        // Malformed annotationPosition JSON — skip just this one annotation.
      }
    }

    if (children.length < limit) break;
    start += limit;
  }

  return result;
}

/**
 * Creates items in the library, 50 to a request as Zotero allows. Returns,
 * for each item given, its new key or why Zotero refused it.
 */
export async function createZoteroItems(
  apiKey: string,
  userID: string,
  items: Record<string, unknown>[],
): Promise<({ key: string } | { error: string })[]> {
  const out: ({ key: string } | { error: string })[] = [];
  for (let start = 0; start < items.length; start += 50) {
    const batch = items.slice(start, start + 50);
    const response = await zoteroWrite(apiKey, `/users/${userID}/items`, {
      method: "POST",
      headers: { "Zotero-Write-Token": crypto.randomUUID().replace(/-/g, "") },
      body: JSON.stringify(batch),
    });
    const result = (await response.json()) as {
      successful?: Record<string, { key: string }>;
      failed?: Record<string, { message?: string }>;
    };
    batch.forEach((_, i) => {
      const saved = result.successful?.[String(i)];
      out.push(
        saved
          ? { key: saved.key }
          : {
              error:
                result.failed?.[String(i)]?.message ?? "Zotero didn't save it.",
            },
      );
    });
  }
  return out;
}
