import { NextResponse } from "next/server";
import sql from "@/lib/db";
import { PRICES } from "@/lib/stripe";
import { nyseSessionsBetween } from "@/lib/shared/nyse-calendar";
import { newYorkDate } from "@/scripts/lib/hydrate-indicators.mjs";

// No default host: slot 1 (gcp3-backend) is being retired, and a hard-coded
// fallback would keep probing it after cutover. Unset means not_configured.
const TIMEOUT_MS = 5_000;
// The MCP backend can cold start (17.5s measured), and the default timeout
// reported a healthy backend as unreachable. Keep this under the 25s that
// scripts/nulogdash.mjs waits for this route.
const MCP_TIMEOUT_MS = 22_000;
export const maxDuration = 30;
// Sessions behind today before the card data counts as stale. One session is
// normal (today's bar lands after the close); two means the writer missed a run.
const CARDS_STALE_TRADING_DAYS = 2;
// Share of active tickers whose own newest card must be within a week of the
// newest card. Without it, one fresh card hides a stale universe.
const CARDS_MIN_FRESH_SHARE = 0.8;

type DepStatus = "ok" | "degraded" | "down" | "not_configured";

interface DepResult {
  status: DepStatus;
  latencyMs: number | null;
  error?: string;
}

function unreachableStatus(error: unknown): DepStatus {
  return error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")
    ? "degraded"
    : "down";
}

async function withTimeout<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  timeoutMs = TIMEOUT_MS,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fn(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

async function checkMcp(): Promise<DepResult> {
  const mcpUrl = process.env.MCP_BACKEND_URL;
  if (!mcpUrl) return { status: "not_configured", latencyMs: null, error: "MCP_BACKEND_URL not set" };
  const start = Date.now();
  try {
    const res = await withTimeout((signal) => fetch(`${mcpUrl}/health`, { signal }), MCP_TIMEOUT_MS);
    return { status: res.ok ? "ok" : "degraded", latencyMs: Date.now() - start };
  } catch (err) {
    return { status: unreachableStatus(err), latencyMs: null, error: "unreachable" };
  }
}

async function checkNeon(): Promise<DepResult> {
  const start = Date.now();
  try {
    await sql`SELECT 1`;
    return { status: "ok", latencyMs: Date.now() - start };
  } catch (err) {
    return { status: unreachableStatus(err), latencyMs: null, error: "query failed" };
  }
}

/** Freshness of the ticker cards the portal serves. Reads the newest bar date
 *  directly (not via latestCardBarDate, which hides query errors as null), so
 *  a dead writer shows up here as stale and a dead database as a query error. */
async function checkCardFreshness(): Promise<DepResult> {
  const start = Date.now();
  let latest: unknown;
  let active = 0;
  let fresh = 0;
  try {
    // Denominator is the active universe, not the tickers that already have a
    // card: a registered ticker with no card must count as not fresh.
    const rows = await sql`
      WITH per_ticker AS (
             SELECT u.ticker, MAX(c.bar_date) AS latest
             FROM ticker_universe u LEFT JOIN ticker_cards c ON c.ticker = u.ticker
             WHERE u.active GROUP BY u.ticker),
           newest AS (SELECT MAX(latest) AS latest FROM per_ticker)
      SELECT newest.latest,
             COUNT(p.ticker) AS active,
             COUNT(*) FILTER (WHERE p.latest >= newest.latest - INTERVAL '7 days') AS fresh
      FROM newest LEFT JOIN per_ticker p ON TRUE
      GROUP BY newest.latest`;
    latest = rows[0]?.latest;
    active = Number(rows[0]?.active ?? 0);
    fresh = Number(rows[0]?.fresh ?? 0);
  } catch {
    return { status: "degraded", latencyMs: null, error: "freshness query failed" };
  }
  if (active === 0) {
    return { status: "degraded", latencyMs: Date.now() - start, error: "no active tickers" };
  }
  if (latest == null) {
    return { status: "degraded", latencyMs: Date.now() - start, error: "ticker_cards is empty" };
  }
  const latestIso = latest instanceof Date ? latest.toISOString().slice(0, 10) : String(latest).slice(0, 10);
  const staleTradingDays = nyseSessionsBetween(
    new Date(`${latestIso}T00:00:00Z`),
    new Date(`${newYorkDate(new Date())}T00:00:00Z`),
  );
  const freshShare = fresh / active;
  const problem =
    staleTradingDays >= CARDS_STALE_TRADING_DAYS
      ? `latest bar ${latestIso} is ${staleTradingDays} trading days old`
      : freshShare < CARDS_MIN_FRESH_SHARE
        ? `only ${Math.round(freshShare * 100)}% of active tickers have a recent card`
        : null;
  return {
    status: problem ? "degraded" : "ok",
    latencyMs: Date.now() - start,
    ...(problem ? { error: problem } : {}),
  };
}

async function checkStripe(): Promise<DepResult> {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return { status: "not_configured", latencyMs: null, error: "STRIPE_SECRET_KEY not set" };

  // Checkout can't complete without real price IDs — catch this before a user
  // hits the "price not configured" 500 in app/api/stripe/checkout/route.ts.
  const missingPrice = (["monthly", "annual"] as const).find(
    (plan) => !PRICES[plan] || PRICES[plan].includes("placeholder"),
  );
  if (missingPrice) {
    return {
      status: "not_configured",
      latencyMs: null,
      error: `STRIPE_PRICE_${missingPrice.toUpperCase()} is unset or a placeholder`,
    };
  }

  // Inbound sync (checkout.session.completed, subscription created/updated/
  // deleted, invoice.payment_failed) is dead until this is a real signing
  // secret — app/api/webhooks/stripe/route.ts fails closed on the same
  // placeholder check. Without this, health can report "ok" (key valid,
  // prices valid) while every Stripe webhook 500s and no subscription ever
  // activates — the outbound path looks fine and the inbound path is silent.
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret || webhookSecret.startsWith("whsec_placeholder")) {
    return {
      status: "not_configured",
      latencyMs: null,
      error: "STRIPE_WEBHOOK_SECRET is unset or a placeholder — webhook events will 500",
    };
  }

  const start = Date.now();
  try {
    // Lightweight, cheap call just to confirm the key is valid and Stripe is reachable.
    // A malformed key (e.g. stray newline from a copy-paste) throws here with
    // something like "Invalid character in header content [\"Authorization\"]" —
    // surfaced via err.message below rather than a generic "unreachable".
    const res = await withTimeout((signal) =>
      fetch("https://api.stripe.com/v1/balance", {
        headers: { Authorization: `Bearer ${key}` },
        signal,
      }),
    );
    return { status: res.ok ? "ok" : "degraded", latencyMs: Date.now() - start };
  } catch (err) {
    return { status: unreachableStatus(err), latencyMs: null, error: "unreachable" };
  }
}

async function checkClerk(): Promise<DepResult> {
  const key = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
  if (!key) {
    // Missing entirely in production means auth is completely broken, not
    // just "not set up yet" — that's a degraded (down-counting) state, unlike
    // preview/dev environments where an unset key is an expected inert state.
    return process.env.VERCEL_ENV === "production"
      ? { status: "degraded", latencyMs: null, error: "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY not set in production" }
      : { status: "not_configured", latencyMs: null, error: "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY not set" };
  }

  // A Clerk Development instance key (pk_test_...) backing a live production
  // domain has MAU/sign-up caps and isn't meant for this — flag it loudly
  // instead of letting it silently cap or break sign-up.
  if (process.env.VERCEL_ENV === "production" && key.startsWith("pk_test_")) {
    return {
      status: "degraded",
      latencyMs: null,
      error: "using a Clerk Development instance key (pk_test_...) in production",
    };
  }

  return { status: "ok", latencyMs: null };
}

async function checkOpenRouter(): Promise<DepResult> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) return { status: "not_configured", latencyMs: null, error: "OPENROUTER_API_KEY not set" };
  const start = Date.now();
  try {
    const res = await withTimeout((signal) =>
      // /models is public and returns 200 for any key; /key checks the key itself.
      fetch("https://openrouter.ai/api/v1/key", {
        headers: { Authorization: `Bearer ${key}` },
        signal,
      }),
    );
    return {
      status: res.ok ? "ok" : "degraded",
      latencyMs: Date.now() - start,
      ...(res.ok ? {} : { error: res.status === 401 ? "key rejected" : `HTTP ${res.status}` }),
    };
  } catch (err) {
    return { status: unreachableStatus(err), latencyMs: null, error: "unreachable" };
  }
}

export async function GET() {
  const [mcp, neon, cards, stripe, openrouter, clerk] = await Promise.all([
    checkMcp(),
    checkNeon(),
    checkCardFreshness(),
    checkStripe(),
    checkOpenRouter(),
    checkClerk(),
  ]);

  const deps = { mcp, neon, cards, stripe, openrouter, clerk };
  // Neon down is a hard failure (every persisted feature breaks); Stripe/OpenRouter
  // not_configured is expected in some previews, so only "down" counts against them.
  const anyDown = Object.values(deps).some((d) => d.status === "down");
  const anyDegraded = Object.values(deps).some((d) => d.status === "degraded");
  const overall = anyDown ? "down" : anyDegraded ? "degraded" : "ok";

  return NextResponse.json(
    { status: overall, ...deps, ts: new Date().toISOString() },
    { status: overall === "down" ? 503 : 200, headers: { "Cache-Control": "public, s-maxage=60" } },
  );
}
