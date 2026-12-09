"use client";
import { useEffect, useState } from "react";

/** Time-of-day greeting boundaries shared by the dashboard. */
export function greetingForHour(hour: number): string {
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

/** Greeting in the visitor's own timezone. The dashboard page is a server
 *  component and previously read `new Date().getUTCHours()` — at 10 PM US
 *  Eastern (03:00 UTC) it greeted with "Good morning" (2026-12-08 production
 *  finding). Rendering the real greeting on the server would make SSR and
 *  hydration disagree across timezones, so it resolves after mount from the
 *  browser's local clock. */
export function Greeting({ firstName }: { firstName: string }) {
  const [greeting, setGreeting] = useState("Hello");
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setGreeting(greetingForHour(new Date().getHours()));
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  return <h1>{greeting}, {firstName}.</h1>;
}
