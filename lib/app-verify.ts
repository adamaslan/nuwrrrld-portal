/**
 * app-verify — pure evaluation for the 5th pipeline (Modal app `nwf5`,
 * deploy/app-verify/modal_app.py), which runs at 13:00 America/New_York on
 * weekdays, hydrates what is stale, and verifies the whole app.
 *
 * No I/O here: lib/app-verify-db.ts reads the snapshot from Neon, and
 * GET /api/pipeline/app-verify glues the two together. Keeping the thresholds
 * pure means a "why did verification go red" question is answered by a unit
 * test, not by re-running the pipeline.
 */
import { tradingDaysBetween } from "@/lib/shared/followed-tickers-policy";

export type CheckStatus = "ok" | "warn" | "fail";

export interface VerifyCheck {
  /** Stable id, used as the row key in the report email and run log. */
  id: string;
  label: string;
  status: CheckStatus;
  detail: string;
}

/** Everything the evaluator needs, read in one pass by lib/app-verify-db.ts.
 *  Timestamps are ISO strings; null means "no rows" or "query failed". */
export interface AppSnapshot {
  activeUniverse: number | null;
  cardTickers: number | null;
  cardsLatestBarDate: string | null;
  livePricesLatest: string | null;
  livePricesCount: number | null;
  precomputedLatest: string | null;
  precomputedCount: number | null;
  digestLatest: string | null;
  paperLatest: string | null;
  paperLatestStatus: string | null;
  groundingPackCount: number | null;
  /** pipeline name -> latest run_at, from pipeline_run_log. */
  pipelineRuns: Record<string, string>;
}

const CARD_STALE_WARN_TRADING_DAYS = 2;
const CARD_STALE_FAIL_TRADING_DAYS = 3;
const CARD_COVERAGE_OK = 0.9;
const CARD_COVERAGE_WARN = 0.5;
const LIVE_PRICE_OK_MINUTES = 30;
const LIVE_PRICE_WARN_HOURS = 24;
const DAILY_JOB_OK_HOURS = 36;
const DAILY_JOB_WARN_HOURS = 72;
const PAPER_OK_HOURS = 26;
/** A Monday run looks back across the weekend, when no daily job fires. */
const WEEKEND_ALLOWANCE_HOURS = 48;

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;

function ageMs(iso: string | null, now: Date): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? null : now.getTime() - t;
}

function fmtAge(ms: number): string {
  if (ms < MS_PER_HOUR) return `${Math.max(0, Math.round(ms / MS_PER_MINUTE))}m`;
  if (ms < 48 * MS_PER_HOUR) return `${Math.round(ms / MS_PER_HOUR)}h`;
  return `${Math.round(ms / (24 * MS_PER_HOUR))}d`;
}

/** 48h on a New York Monday (the previous run was Friday), else 0. */
export function weekendAllowanceHours(now: Date): number {
  const weekday = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
  }).format(now);
  return weekday === "Mon" ? WEEKEND_ALLOWANCE_HOURS : 0;
}

function checkDailyAge(
  id: string,
  label: string,
  iso: string | null,
  now: Date,
  okHours = DAILY_JOB_OK_HOURS,
): VerifyCheck {
  const age = ageMs(iso, now);
  if (age === null) return { id, label, status: "fail", detail: "no rows" };
  const slack = weekendAllowanceHours(now) * MS_PER_HOUR;
  const status: CheckStatus =
    age <= okHours * MS_PER_HOUR + slack
      ? "ok"
      : age <= DAILY_JOB_WARN_HOURS * MS_PER_HOUR + slack
        ? "warn"
        : "fail";
  return { id, label, status, detail: `last write ${fmtAge(age)} ago` };
}

function checkCards(s: AppSnapshot, now: Date): VerifyCheck[] {
  const out: VerifyCheck[] = [];

  if (!s.cardsLatestBarDate) {
    out.push({ id: "cards-fresh", label: "Ticker cards fresh", status: "fail", detail: "no cards" });
  } else {
    const stale = tradingDaysBetween(new Date(`${s.cardsLatestBarDate}T00:00:00Z`), now);
    const status: CheckStatus =
      stale >= CARD_STALE_FAIL_TRADING_DAYS ? "fail" : stale >= CARD_STALE_WARN_TRADING_DAYS ? "warn" : "ok";
    out.push({
      id: "cards-fresh",
      label: "Ticker cards fresh",
      status,
      detail: `latest bar ${s.cardsLatestBarDate} (${stale} trading day${stale === 1 ? "" : "s"} old)`,
    });
  }

  const universe = s.activeUniverse ?? 0;
  if (universe === 0) {
    out.push({ id: "universe", label: "Active universe", status: "fail", detail: "0 active tickers" });
  } else {
    const coverage = (s.cardTickers ?? 0) / universe;
    const status: CheckStatus =
      coverage >= CARD_COVERAGE_OK ? "ok" : coverage >= CARD_COVERAGE_WARN ? "warn" : "fail";
    out.push({
      id: "cards-coverage",
      label: "Card coverage of universe",
      status,
      detail: `${s.cardTickers ?? 0}/${universe} tickers (${Math.round(coverage * 100)}%)`,
    });
  }
  return out;
}

function checkLivePrices(s: AppSnapshot, now: Date): VerifyCheck {
  const age = ageMs(s.livePricesLatest, now);
  if (age === null) return { id: "live-prices", label: "Live prices", status: "fail", detail: "no rows" };
  const status: CheckStatus =
    age <= LIVE_PRICE_OK_MINUTES * MS_PER_MINUTE
      ? "ok"
      : age <= (LIVE_PRICE_WARN_HOURS + weekendAllowanceHours(now)) * MS_PER_HOUR
        ? "warn"
        : "fail";
  return {
    id: "live-prices",
    label: "Live prices",
    status,
    detail: `${s.livePricesCount ?? 0} tickers, newest ${fmtAge(age)} ago`,
  };
}

/** Evaluate a snapshot into ordered checks. Order is the report's row order. */
export function evaluateSnapshot(s: AppSnapshot, now: Date = new Date()): VerifyCheck[] {
  const checks: VerifyCheck[] = [...checkCards(s, now), checkLivePrices(s, now)];

  checks.push(checkDailyAge("precompute-ai", "Precomputed AI", s.precomputedLatest, now));
  checks.push(checkDailyAge("signal-digest", "Signal digest cache", s.digestLatest, now));

  const paper = checkDailyAge("paper-runs", "Paper portfolios", s.paperLatest, now, PAPER_OK_HOURS);
  if (paper.status !== "fail" && s.paperLatestStatus === "failed") {
    paper.status = "warn";
    paper.detail += ", latest slot failed";
  }
  checks.push(paper);

  checks.push(
    (s.groundingPackCount ?? 0) > 0
      ? { id: "grounding", label: "Grounding pack", status: "ok", detail: `${s.groundingPackCount} rules` }
      : // Warn, not fail: prod has shipped with an empty pack (found 2026-10-09
        // by this check's first run), and a permanently red run gets ignored.
        { id: "grounding", label: "Grounding pack", status: "warn", detail: "empty (0 rules)" },
  );

  return checks;
}

/** Worst status across checks — the run's headline. */
export function overallStatus(checks: { status: CheckStatus }[]): CheckStatus {
  if (checks.some((c) => c.status === "fail")) return "fail";
  if (checks.some((c) => c.status === "warn")) return "warn";
  return "ok";
}
