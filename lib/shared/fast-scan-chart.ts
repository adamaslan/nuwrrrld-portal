/** F22: geometry for the mini price line on a scan result. Pure; the component draws the SVG. */
export interface ChartGeometry {
  path: string;
  eventDot: { x: number; y: number } | null;
  levelY: number | null;
  min: number;
  max: number;
}

export function chartGeometry(
  closes: readonly number[],
  dates: readonly string[],
  eventDate: string | null,
  level: number | null,
  width = 240,
  height = 80,
): ChartGeometry | null {
  if (closes.length < 2 || dates.length !== closes.length) return null;
  const values = level == null ? [...closes] : [...closes, level];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const x = (i: number) => (i / (closes.length - 1)) * width;
  const y = (v: number) => height - ((v - min) / span) * height;
  const path = closes.map((c, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(c).toFixed(1)}`).join(" ");
  const idx = eventDate ? dates.indexOf(eventDate) : -1;
  return {
    path,
    eventDot: idx >= 0 ? { x: x(idx), y: y(closes[idx]) } : null,
    levelY: level == null ? null : y(level),
    min,
    max,
  };
}
