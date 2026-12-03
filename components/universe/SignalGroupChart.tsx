import { buildSvg, COMPACT_LAYOUT, DARK_TOKENS, type ChartModel } from "@/lib/shared/signal-chart";

/**
 * One hand-rolled SVG chart, rendered twice from the same model: a wide layout
 * for desktop and a compact one for phones (bigger text, short right-edge
 * labels). CSS shows one of them, so the chart always fits its card with no
 * sideways scroll, and the page can still be pinch-zoomed. The markup comes
 * from `buildSvg`, which escapes every string it reads from the model.
 */
export function SignalGroupChart({ model }: { model: ChartModel }) {
  const fit = (svg: string) => svg.replace("<svg viewBox", '<svg style="display:block;width:100%;height:auto" viewBox');
  const id = model.ticker ?? "chart";
  return (
    <div className="signal-chart" data-testid={`signal-chart-${id}`} style={{ background: "#0b0b0d", border: "1px solid #2a2a30" }}>
      <div className="sg-desk" dangerouslySetInnerHTML={{ __html: fit(buildSvg(model, DARK_TOKENS)) }} />
      <div className="sg-mob" dangerouslySetInnerHTML={{ __html: fit(buildSvg(model, DARK_TOKENS, COMPACT_LAYOUT)) }} />
    </div>
  );
}
