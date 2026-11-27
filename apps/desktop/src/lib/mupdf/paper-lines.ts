/**
 * A PDF's text as lines in reading order, with where each starts: to find
 * a citation's entry in the paper's reference list (lib/plan/references).
 */
import type { TextLine } from "@/lib/plan/references";
import { getMupdfClient } from "./mupdf-client";
import { getOrOpenDocument } from "./pdf-doc-cache";

const read = new WeakMap<Uint8Array, Promise<TextLine[]>>();

/** Every line of the PDF, read once per document. */
export function paperLines(data: Uint8Array): Promise<TextLine[]> {
  let lines = read.get(data);
  if (!lines) {
    lines = readLines(data);
    read.set(data, lines);
    // A failed read is tried again next time.
    lines.catch(() => read.delete(data));
  }
  return lines;
}

async function readLines(data: Uint8Array): Promise<TextLine[]> {
  const { docId, pageSizes } = await getOrOpenDocument(data);
  const client = getMupdfClient();
  const out: TextLine[] = [];
  for (let i = 0; i < pageSizes.length; i++) {
    const page = await client.getPageText(docId, i);
    for (const block of page.blocks) {
      for (const line of block.lines) {
        const text = line.text.trim();
        if (text) out.push({ text, x: line.bbox.x });
      }
    }
  }
  return out;
}
