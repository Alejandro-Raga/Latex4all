/**
 * A Zotero paper's PDF and its highlights, ready to read: where its PDF is
 * (from the saved library when it knows, offline too, else asked of
 * Zotero), the file (cached on the device), and its annotations.
 */
import type { PdfAnnotationRect } from "@/components/workspace/preview/pdf-viewer";
import { createLogger } from "@/lib/debug/logger";
import { fetchAnnotations, findPdfAttachment } from "@/lib/zotero-api";
import { pdfOf, useZoteroLibrary } from "@/lib/zotero-library";
import { zoteroPdfBytes } from "@/lib/zotero-pdf-cache";
import { canOpenPdf } from "@/lib/zotero-source";

const log = createLogger("zotero-paper");

export type ZoteroPaperLoad =
  | {
      kind: "pdf";
      data: Uint8Array;
      annotations: PdfAnnotationRect[];
      annotationsError?: string;
      attachmentKey: string;
    }
  | { kind: "unsupported" }
  | { kind: "error"; message: string };

export async function loadZoteroPaper(
  apiKey: string,
  userID: string,
  itemKey: string,
): Promise<ZoteroPaperLoad> {
  const known = useZoteroLibrary.getState().mirror;
  const attachment =
    (known && pdfOf(known, itemKey)) ??
    (await findPdfAttachment(apiKey, userID, itemKey));
  if (!attachment) return { kind: "unsupported" };
  if (!(await canOpenPdf(attachment))) {
    return {
      kind: "error",
      message:
        "This PDF is a linked file in Zotero, not uploaded to Zotero storage. Open Zotero to view it here.",
    };
  }
  const [data, annotationsResult] = await Promise.all([
    zoteroPdfBytes(apiKey, userID, attachment),
    fetchAnnotations(apiKey, userID, attachment.key)
      .then((annotations) => ({ annotations, error: undefined }))
      .catch((err) => {
        const message = err instanceof Error ? err.message : String(err);
        log.warn("Failed to load Zotero annotations", {
          attachmentKey: attachment.key,
          error: message,
        });
        return { annotations: [] as PdfAnnotationRect[], error: message };
      }),
  ]);
  return {
    kind: "pdf",
    data,
    annotations: annotationsResult.annotations,
    annotationsError: annotationsResult.error,
    attachmentKey: attachment.key,
  };
}
