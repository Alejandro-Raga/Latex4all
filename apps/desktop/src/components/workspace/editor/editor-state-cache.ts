/**
 * Where each file's editor was (cursor and scroll), by file id. Apart from
 * the editor so the document store can clear it without loading the whole
 * LaTeX editor (it pulled the editor into every start, the iPad's too).
 */
export const editorStateCache = new Map<
  string,
  { cursor: number; scrollTop: number }
>();

/** Clear editor state cache (e.g., on project close). */
export function clearEditorStateCache(): void {
  editorStateCache.clear();
}
