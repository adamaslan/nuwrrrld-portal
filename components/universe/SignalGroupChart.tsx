import { buildSvg, DARK_TOKENS, type ChartModel } from "@/lib/shared/signal-chart";

/**
 * One hand-rolled SVG chart. The markup comes from `buildSvg`, which escapes
 * every string it reads from the model, so the HTML is built only from our own
 * numbers and escaped labels.
 */
export function SignalGroupChart({ model }: { model: ChartModel }) {
  return (
    <div
      className="signal-chart"
      style={{ overflowX: "auto", background: "#0b0b0d", border: "1px solid #2a2a30" }}
      data-testid={`signal-chart-${model.ticker ?? "chart"}`}
      dangerouslySetInnerHTML={{ __html: buildSvg(model, DARK_TOKENS).replace("<svg viewBox", '<svg style="display:block;min-width:1000px" width="100%" viewBox') }}
    />
  );
}
