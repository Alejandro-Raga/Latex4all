/**
 * Texts of files read for syncing, kept while the app runs: a shared
 * project that syncs again reads only the files that changed since. A file
 * is the same while its size and modified time are (to the millisecond);
 * anything else reads it again. Bounded, the least recently used going
 * first.
 */

interface Entry {
  size: number;
  mtime: number;
  text: string;
}

export class TextCache {
  private entries = new Map<string, Entry>();
  private total = 0;

  constructor(private readonly budget: number) {}

  /** The text kept for this file, if it's unchanged since. */
  get(path: string, size?: number, mtime?: number): string | undefined {
    if (size === undefined || mtime === undefined) return undefined;
    const entry = this.entries.get(path);
    if (!entry) return undefined;
    if (entry.size !== size || entry.mtime !== mtime) {
      this.drop(path);
      return undefined;
    }
    // Most recently used last.
    this.entries.delete(path);
    this.entries.set(path, entry);
    return entry.text;
  }

  set(
    path: string,
    size: number | undefined,
    mtime: number | undefined,
    text: string,
  ) {
    this.drop(path);
    if (size === undefined || mtime === undefined) return;
    if (text.length > this.budget) return;
    this.entries.set(path, { size, mtime, text });
    this.total += text.length;
    for (const [oldest] of this.entries) {
      if (this.total <= this.budget) break;
      this.drop(oldest);
    }
  }

  drop(path: string) {
    const entry = this.entries.get(path);
    if (!entry) return;
    this.total -= entry.text.length;
    this.entries.delete(path);
  }
}
