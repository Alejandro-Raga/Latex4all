/**
 * An area of a PDF page (a figure, a table, marked with the highlighter or
 * as Zotero's "select area") as a picture in the vault, for a note to show:
 * drawn from the PDF itself, sharper than the screen, and saved beside the
 * notes in Attachments.
 */
import { getMupdfClient } from "@/lib/mupdf/mupdf-client";
import { getOrOpenDocument } from "@/lib/mupdf/pdf-doc-cache";
import { useVaultStore } from "@/stores/vault-store";
import { areaFile } from "./paper-note";

/** Pixels per PDF point: a figure readable at full width in a note. */
const SCALE = 3;

/** The area's picture, PNG. `rect` in PDF points, origin bottom left. */
export async function areaPng(
  pdf: Uint8Array,
  pageIndex: number,
  rect: [number, number, number, number],
  pageHeight: number,
): Promise<Uint8Array> {
  const { docId } = await getOrOpenDocument(pdf);
  const bitmap = await getMupdfClient().drawPageBitmap(
    docId,
    pageIndex,
    72 * SCALE,
  );
  const [x1, y1, x2, y2] = rect;
  const sx = Math.max(0, Math.floor(x1 * SCALE));
  const sy = Math.max(0, Math.floor((pageHeight - y2) * SCALE));
  const w = Math.min(bitmap.width - sx, Math.ceil((x2 - x1) * SCALE));
  const h = Math.min(bitmap.height - sy, Math.ceil((y2 - y1) * SCALE));
  const canvas = new OffscreenCanvas(Math.max(1, w), Math.max(1, h));
  canvas.getContext("2d")?.drawImage(bitmap, sx, sy, w, h, 0, 0, w, h);
  bitmap.close();
  const blob = await canvas.convertToBlob({ type: "image/png" });
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * The area's picture in the vault (Papers/Images/image-<key>.png, beside the
 * Zotero sync's Papers/Ink), drawn and saved unless it's there already.
 * Returns its file name, which notes embed it by: ![[image-<key>.png]].
 */
export async function ensureAreaImage(
  pdf: Uint8Array,
  area: {
    key: string;
    pageIndex: number;
    rect: [number, number, number, number];
    pageHeight: number;
  },
): Promise<string> {
  await useVaultStore.getState().ensureVault();
  const { source, attachments } = useVaultStore.getState();
  if (!source) throw new Error("Connect your vault first.");
  const name = areaFile(area.key);
  if (attachments.has(name.toLowerCase())) return name;
  const bytes = await areaPng(pdf, area.pageIndex, area.rect, area.pageHeight);
  const path = `Papers/Images/${name}`;
  await source.writeAttachment(path, bytes);
  // Known at once, so the note shows it before the vault is read again.
  useVaultStore.setState((s) => ({
    attachments: new Map(s.attachments).set(name.toLowerCase(), path),
  }));
  return name;
}
