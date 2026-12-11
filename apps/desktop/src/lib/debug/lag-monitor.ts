/**
 * On the iPad: says in the log when the page stops answering (a timer that
 * should tick every 100 ms runs late), to find what makes it feel slow.
 */
import { createLogger } from "./logger";

const log = createLogger("lag");

export function installLagMonitor(): void {
  // How many frames a second the page is drawn at (120 on a ProMotion
  // iPad when main.mm's switch took), measured once, a little after start.
  // Measured when the app has settled (20 s after start, over 2 s), with
  // what main.mm found and set.
  window.setTimeout(() => {
    let frames = 0;
    const from = performance.now();
    const count = () => {
      frames++;
      if (performance.now() - from < 2000) requestAnimationFrame(count);
      else {
        const native =
          (window as unknown as { __l4aFrameRate?: string }).__l4aFrameRate ??
          "nothing reported";
        log.warn(
          `page drawn at ${Math.round(frames / 2)} frames a second (native: ${native})`,
        );
      }
    };
    requestAnimationFrame(count);
  }, 20000);
  let last = performance.now();
  window.setInterval(() => {
    const now = performance.now();
    const late = now - last - 100;
    last = now;
    // Not while the app is in the background (timers pause then).
    if (late > 90 && document.visibilityState === "visible") {
      log.warn(`blocked ${Math.round(late)} ms`);
    }
  }, 100);
}
