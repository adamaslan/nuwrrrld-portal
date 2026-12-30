"use client";

import { useEffect, useRef, useState } from "react";
import { useInView } from "react-intersection-observer";
import { useReducedMotion } from "framer-motion";

interface StatCounterProps {
  /** Numeric value to count up to. */
  value: number;
  /** Text rendered before the number, e.g. "" or "+". */
  prefix?: string;
  /** Text rendered after the number, e.g. "+" or "%". */
  suffix?: string;
  durationMs?: number;
}

/**
 * Renders `value` on the server and on first paint, so crawlers, link previews
 * and no-JS readers see the real number rather than "0". After hydration, if the
 * counter is still below the fold it resets to 0 (invisibly) and counts up when
 * scrolled into view. Already-visible counters and reduced-motion stay static.
 */
export function StatCounter({ value, prefix = "", suffix = "", durationMs = 900 }: StatCounterProps) {
  const reduceMotion = useReducedMotion();
  const { ref: inViewRef, inView } = useInView({ triggerOnce: true, threshold: 0.6 });
  const elRef = useRef<HTMLElement | null>(null);
  const [display, setDisplay] = useState(value);
  const [armed, setArmed] = useState(false);

  // On mount: arm the count-up only for a counter the reader can't see yet.
  useEffect(() => {
    if (reduceMotion) return;
    const el = elRef.current;
    if (!el || typeof window === "undefined") return;
    const r = el.getBoundingClientRect();
    const visible = (r.width > 0 || r.height > 0) && r.bottom > 0 && r.top < window.innerHeight;
    if (visible) return;
    setDisplay(0);
    setArmed(true);
  }, [reduceMotion]);

  useEffect(() => {
    if (reduceMotion || !armed || !inView) return;
    const start = performance.now();
    let frame: number;
    function tick(now: number) {
      const progress = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(Math.round(eased * value));
      if (progress < 1) frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [armed, inView, reduceMotion, value, durationMs]);

  return (
    <strong
      ref={(node) => {
        elRef.current = node;
        inViewRef(node);
      }}
    >
      {prefix}
      {armed ? display : value}
      {suffix}
    </strong>
  );
}
