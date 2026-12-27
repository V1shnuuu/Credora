"use client";

import { useEffect, useRef } from "react";
import { formatRupees } from "../lib/money.ts";

const LENGTH = 700;

/** An amount that counts up to its value. `delay` is in milliseconds. */
export function Amount({ paise, delay = 0 }: { paise: number; delay?: number }) {
  const shown = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const node = shown.current!;
    const start = performance.now() + delay;
    let frame = 0;
    const tick = (now: number) => {
      const left = 1 - Math.min(1, Math.max(0, (now - start) / LENGTH));
      node.textContent = formatRupees(left === 0 ? paise : Math.round((paise * (1 - left ** 3)) / 100) * 100);
      if (left > 0) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      node.textContent = formatRupees(paise);
    };
  }, [paise, delay]);
  return <span ref={shown}>{formatRupees(paise)}</span>;
}
