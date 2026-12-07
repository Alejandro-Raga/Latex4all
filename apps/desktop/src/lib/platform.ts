/**
 * Which app this is: the desktop one, or the iPad one (the same code built
 * for iOS, without LaTeX, the assistants or the tools they need).
 *
 * On an iPad, WebKit says "Macintosh" like a Mac; only the touch screen
 * tells them apart. `?ipad` in the address forces the iPad app in a browser
 * (the test pages).
 */
function detect(): boolean {
  if (typeof navigator === "undefined") return false;
  try {
    if (new URLSearchParams(window.location.search).has("ipad")) return true;
  } catch {
    // No address to read.
  }
  const ua = navigator.userAgent;
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  return /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
}

export const IS_IPAD = detect();
