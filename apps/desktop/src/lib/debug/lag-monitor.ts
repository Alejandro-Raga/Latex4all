/**
 * On the iPad: says in the log when the page stops answering (a timer that
 * should tick every 100 ms runs late), to find what makes it feel slow.
 */
import { createLogger } from "./logger";

const log = createLogger("lag");

export function installLagMonitor(): void {
  let last = performance.now();
  window.setInterval(() => {
    const now = performance.now();
    const late = now - last - 100;
    last = now;
    // Not while the app is in the background (timers pause then).
    if (late > 150 && document.visibilityState === "visible") {
      log.warn(`blocked ${Math.round(late)} ms`);
    }
  }, 100);
}
