/**
 * Pinching something to make it larger or smaller (the iPad): a vault
 * note's text, say. Remembered under `key`. Only the iPad sends the
 * gesture events this listens to; elsewhere it's just the saved size.
 */
import { type RefObject, useEffect, useState } from "react";
import { IS_IPAD } from "@/lib/platform";

type GestureEvent = Event & { scale: number };

export function usePinchZoom(
  ref: RefObject<HTMLElement | null>,
  key: string,
  { min = 0.7, max = 2.2 }: { min?: number; max?: number } = {},
): number {
  const [zoom, setZoom] = useState(() => {
    const saved = Number(localStorage.getItem(key));
    return Number.isFinite(saved) && saved > 0 ? saved : 1;
  });
  useEffect(() => {
    const el = ref.current;
    if (!el || !IS_IPAD) return;
    let start = 1;
    let frame = 0;
    let next = 1;
    const onStart = (e: Event) => {
      e.preventDefault();
      setZoom((z) => {
        start = z;
        return z;
      });
    };
    const onChange = (e: Event) => {
      e.preventDefault();
      next = Math.min(max, Math.max(min, start * (e as GestureEvent).scale));
      if (!frame) {
        frame = requestAnimationFrame(() => {
          frame = 0;
          setZoom(next);
        });
      }
    };
    const onEnd = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      setZoom(next);
      try {
        localStorage.setItem(key, String(Math.round(next * 100) / 100));
      } catch {
        // For this session.
      }
    };
    el.addEventListener("gesturestart", onStart, { passive: false });
    el.addEventListener("gesturechange", onChange, { passive: false });
    el.addEventListener("gestureend", onEnd);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      el.removeEventListener("gesturestart", onStart);
      el.removeEventListener("gesturechange", onChange);
      el.removeEventListener("gestureend", onEnd);
    };
  }, [ref, key, min, max]);
  return zoom;
}
