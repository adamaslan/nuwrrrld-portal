import { chartGeometry } from "@/lib/shared/fast-scan-chart";

/**
 * F22: mini price line for a scan result. Shows the stored closes, a dot on the event session,
 * and a dashed line at the level when the scan has one. Renders nothing when there is too little data.
 */
export interface FastScanChartProps {
  closes: { dates: string[]; values: number[] };
  eventDate: string | null;
  level: number | null;
  label: string;
}

export function FastScanChart({ closes, eventDate, level, label }: FastScanChartProps) {
  const width = 240;
  const height = 80;
  const g = chartGeometry(closes.values, closes.dates, eventDate, level, width, height);
  if (!g) return null;
  return (
    <svg
      role="img"
      aria-label={`${label}: last ${closes.values.length} closes from ${closes.dates[0]} to ${closes.dates[closes.dates.length - 1]}`}
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      className="fast-scan-chart"
    >
      <path d={g.path} fill="none" stroke="currentColor" strokeWidth={1.5} />
      {g.levelY != null && (
        <line x1={0} x2={width} y1={g.levelY} y2={g.levelY} stroke="currentColor" strokeDasharray="4 3" strokeWidth={1} opacity={0.6} />
      )}
      {g.eventDot && <circle cx={g.eventDot.x} cy={g.eventDot.y} r={3.5} fill="currentColor" />}
    </svg>
  );
}
