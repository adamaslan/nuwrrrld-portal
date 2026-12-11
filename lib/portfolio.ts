/**
 * Portfolio intelligence types — single-sourced for app and web.
 * Health score + optimizer suggestions schema.
 */

export type HealthGrade = 'A' | 'B' | 'C' | 'D' | 'F';

export interface HealthFactor {
  name: string;
  score: number;       // 0–100
  impact: 'positive' | 'negative' | 'neutral';
  description: string;
}

export interface HealthDiagnostics {
  requested: number;
  covered: number;
  freshFinal: number;
  stale: number;
  partial: number;
  undated: number;
  meanQualityPct: number | null;
  buy: number;
  hold: number;
  sell: number;
  highVolatility: number;
  volatilityKnown: number;
  oldestBar: string | null;
  latestBar: string | null;
}

export interface PortfolioHealth {
  score: number | null; // 0–100; null when the evidence cannot support a grade
  grade: HealthGrade | null;
  gradeStatus?: 'graded' | 'provisional' | 'insufficient';
  factors: HealthFactor[];
  summary: string;
  generatedAt: string; // ISO
  diagnostics?: HealthDiagnostics;
}

export function isHealthFactor(value: unknown): value is HealthFactor {
  if (!value || typeof value !== 'object') return false;
  const f = value as Record<string, unknown>;
  return (
    typeof f.name === 'string' &&
    typeof f.score === 'number' &&
    (f.impact === 'positive' || f.impact === 'negative' || f.impact === 'neutral') &&
    typeof f.description === 'string'
  );
}

/**
 * Validates a PortfolioHealth response client-side. Catches contract drift
 * from an unadapted upstream payload (e.g. gcp3's ai_grade/ai_insights shape)
 * that would otherwise pass an unchecked `as PortfolioHealth` cast and render
 * as a silent "score 0 / Grade F" — see
 * docs/wiki-portal/incident-2026-07-26-portfolio-health-endpoint-missing.md.
 */
export function isPortfolioHealth(value: unknown): value is PortfolioHealth {
  if (!value || typeof value !== 'object') return false;
  const h = value as Record<string, unknown>;
  return (
    ((typeof h.score === 'number' && Number.isFinite(h.score) && h.score >= 0 && h.score <= 100 && typeof h.grade === 'string') ||
      (h.score === null && h.grade === null && (h.gradeStatus === 'provisional' || h.gradeStatus === 'insufficient'))) &&
    Array.isArray(h.factors) && h.factors.every(isHealthFactor) &&
    typeof h.summary === 'string' &&
    typeof h.generatedAt === 'string'
  );
}

export interface OptimizerEvidence {
  source: string | null;
  barDate: string | null;
  isFinal: boolean | null;
  observedAt: string | null;
  scoreVersion: string | null;
  action: "BUY" | "HOLD" | "SELL";
  score: number;
  dataQualityPct: number;
  signals: string[];
  missingFields: string[];
}

export interface OptimizerSuggestion {
  id: string;
  title: string;
  rationale: string;
  /** Optional ticker this suggestion relates to */
  ticker?: string;
  provenance?: 'local' | 'upstream' | 'breadth';
  evidence?: OptimizerEvidence;
  priority: 'high' | 'medium' | 'low';
  /** Informational only — not personalised financial advice */
  disclaimer: string;
}

export interface WatchlistItem {
  ticker: string;
  addedAt: string; // ISO
  alertThreshold?: {
    priceAbove?: number;
    priceBelow?: number;
    signalFired?: boolean;
  };
}

export function gradeFromScore(score: number): HealthGrade {
  if (score >= 90) return 'A';
  if (score >= 80) return 'B';
  if (score >= 70) return 'C';
  if (score >= 60) return 'D';
  return 'F';
}

export const PORTFOLIO_DISCLAIMER =
  'Portfolio analysis is informational only and is not personalised financial advice. ' +
  'All suggestions are educational and should not be acted upon without independent research.';
