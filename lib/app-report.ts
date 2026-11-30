/**
 * app-report — parse and render the run report the 5th pipeline (`nwf5`) posts
 * to POST /api/pipeline/app-report. Pure: no I/O, so the email body and the
 * payload validation are unit-tested without Resend or Neon.
 */
import { overallStatus, type CheckStatus, type VerifyCheck } from "@/lib/app-verify";
import { escHtml } from "@/lib/email/resend";

export interface StepResult {
  /** hydration step / page path / dependency name */
  id: string;
  label?: string;
  status: CheckStatus | "skip";
  detail: string;
}

export interface AppRunReport {
  runId: string;
  startedAt: string;
  finishedAt: string;
  dryRun: boolean;
  before: VerifyCheck[];
  after: VerifyCheck[];
  hydration: StepResult[];
  pages: StepResult[];
  health: StepResult[];
  emails: StepResult[];
}

const STATUSES = new Set(["ok", "warn", "fail", "skip"]);
const MAX_ROWS = 200;
const MAX_TEXT = 300;

function str(v: unknown, max = MAX_TEXT): string {
  return typeof v === "string" ? v.slice(0, max) : "";
}

function rows(v: unknown, allowSkip: boolean): StepResult[] {
  if (!Array.isArray(v)) return [];
  const out: StepResult[] = [];
  for (const raw of v.slice(0, MAX_ROWS)) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const status = str(r.status);
    if (!STATUSES.has(status) || (!allowSkip && status === "skip")) continue;
    const id = str(r.id);
    if (!id) continue;
    const label = str(r.label);
    out.push({ id, ...(label ? { label } : {}), status: status as StepResult["status"], detail: str(r.detail) });
  }
  return out;
}

/** Validate the Modal job's JSON body. Returns null when it's unusable. */
export function parseAppRunReport(body: unknown): AppRunReport | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  const runId = str(b.run_id, 80);
  if (!runId) return null;
  const toCheck = (v: unknown): VerifyCheck[] =>
    rows(v, false).map((r) => ({
      id: r.id,
      label: r.label || r.id,
      status: r.status as CheckStatus,
      detail: r.detail,
    }));
  return {
    runId,
    startedAt: str(b.started_at, 40),
    finishedAt: str(b.finished_at, 40),
    dryRun: b.dry_run === true,
    before: toCheck(b.before),
    after: toCheck(b.after),
    hydration: rows(b.hydration, true),
    pages: rows(b.pages, true),
    health: rows(b.health, true),
    emails: rows(b.emails, true),
  };
}

/** Headline across post-hydration checks, pages and health — not `before`,
 *  which is expected to be red when hydration had something to fix. */
export function reportOverall(r: AppRunReport): CheckStatus {
  const scored = [...r.after, ...r.hydration, ...r.pages, ...r.health].filter(
    (x): x is StepResult & { status: CheckStatus } => x.status !== "skip",
  );
  return overallStatus(scored);
}

const ICON: Record<string, string> = { ok: "✅", warn: "⚠️", fail: "❌", skip: "⏭️" };

function table(title: string, items: StepResult[]): string {
  if (items.length === 0) return "";
  const body = items
    .map(
      (i) =>
        `<tr><td style="padding:4px 8px">${ICON[i.status] ?? ""}</td>` +
        `<td style="padding:4px 8px"><strong>${escHtml(i.label ?? i.id)}</strong></td>` +
        `<td style="padding:4px 8px;color:#4b5563">${escHtml(i.detail)}</td></tr>`,
    )
    .join("");
  return `<h3 style="margin:18px 0 6px">${escHtml(title)}</h3><table style="border-collapse:collapse;font-size:13px">${body}</table>`;
}

function counts(items: { status: string }[]): Record<CheckStatus, number> {
  const c = { ok: 0, warn: 0, fail: 0 };
  for (const i of items) if (i.status in c) c[i.status as CheckStatus]++;
  return c;
}

export function renderAppReportEmail(r: AppRunReport): { subject: string; html: string } {
  const overall = reportOverall(r);
  const c = counts([...r.after, ...r.hydration, ...r.pages, ...r.health]);
  const day = (r.startedAt || new Date().toISOString()).slice(0, 10);
  const subject =
    `[NWF5 ${ICON[overall]}] App verify ${day} — ${c.ok} ok, ${c.warn} warn, ${c.fail} fail` +
    (r.dryRun ? " (dry run)" : "");

  const fixed = r.before.filter(
    (b) => b.status !== "ok" && r.after.find((a) => a.id === b.id)?.status === "ok",
  );
  const fixedLine = fixed.length
    ? `<p>Hydration fixed: ${fixed.map((f) => escHtml(f.label ?? f.id)).join(", ")}.</p>`
    : "";

  const html = `
<div style="font-family:-apple-system,Segoe UI,sans-serif;color:#111827">
<h2 style="margin:0 0 4px">${ICON[overall]} NuWrrrld app verification — ${escHtml(day)}</h2>
<p style="color:#6b7280;margin:0">Pipeline 5 (nwf5) · run ${escHtml(r.runId)}${r.dryRun ? " · dry run" : ""}</p>
${fixedLine}
${table("Data freshness (after hydration)", r.after)}
${table("Hydration", r.hydration)}
${table("Dependencies", r.health)}
${table("Pages", r.pages)}
${table("User emails", r.emails)}
${table("Data freshness (before hydration)", r.before)}
</div>`.trim();
  return { subject, html };
}
