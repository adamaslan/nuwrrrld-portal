import { buildSvg, DEFAULT_TOKENS, type ChartModel } from "@/lib/shared/signal-chart";

/**
 * One hand-rolled SVG chart. The markup comes from `buildSvg`, which escapes
 * every string it reads from the model, so the HTML is built only from our own
 * numbers and escaped labels.
 */
export function SignalGroupChart({ model }: { model: ChartModel }) {
  return (
    <div
      className="signal-chart"
      data-testid={`signal-chart-${model.ticker ?? "chart"}`}
      dangerouslySetInnerHTML={{ __html: buildSvg(model, DEFAULT_TOKENS).replace("<svg viewBox", '<svg width="100%" viewBox') }}
    />
  );
}
