/**
 * Secrets and personal details taken out of text that leaves the device
 * (bug reports): share-link keys, tokens and API keys, passwords in
 * addresses, email addresses, and the user's name in their home folder.
 */
const RULES: Array<[RegExp, string]> = [
  // Share links: the key after # and in latex4all://join/.
  [/(latex4all:\/\/join\/)[A-Za-z0-9_-]+(@[\w.-]+)?/g, "$1…$2"],
  [/(\/p\/[0-9a-f]{32})#[A-Za-z0-9_-]{20,}/g, "$1#…"],
  // Tokens and keys.
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, "$1 …"],
  [/\bsk-[A-Za-z0-9_-]{16,}/g, "sk-…"],
  [/\b(gh[pousr]_|github_pat_|xox[abp]-|AIza)[A-Za-z0-9_-]{10,}/g, "$1…"],
  [
    /([?&;\s"'](?:api[_-]?key|key|token|access[_-]?token|secret|password|passwd|pwd|auth|code)["']?\s*[=:]\s*["']?)[^&\s"',;}]+/gi,
    "$1…",
  ],
  // user:password@ in an address.
  [/(\b[a-z][a-z0-9+.-]*:\/\/)[^/\s:@]+:[^/\s@]+@/gi, "$1…@"],
  // Email addresses.
  [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "…@…"],
  // The user's name in home folders.
  [/\/(Users|home)\/[^/\s"']+/g, "/$1/…"],
  [/\b([A-Za-z]:\\Users\\)[^\\\s"']+/gi, "$1…"],
  // Long secrets left (hub codes, keys): 40+ hex or base64url characters.
  [/\b[0-9a-f]{40,}\b/gi, "…"],
  [
    /\b(?=[A-Za-z0-9_-]*[0-9])(?=[A-Za-z0-9_-]*[A-Z])[A-Za-z0-9_-]{40,}\b/g,
    "…",
  ],
];

export function redact(text: string): string {
  let out = text;
  for (const [re, to] of RULES) out = out.replace(re, to);
  return out;
}
