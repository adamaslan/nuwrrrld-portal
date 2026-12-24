/**
 * Copy what hydration writes from production Neon to the CockroachDB backup.
 *
 * Newest wins: a backup row is replaced only by a strictly newer source row,
 * and the copy refuses to start if the source's cards are behind the backup's
 * (which is what an old or wrong database looks like). Three tables have no
 * row version (universe, detector hits, run log); there the source always wins.
 * It does not require today's hydration to have run or succeeded: whatever Neon
 * holds is backed up.
 *
 * Those three and the cards are compared whole on every run. Cards and the
 * universe are also read back from
 * the backup into Neon's column types, so they are known to be restorable.
 * Other tables are copied incrementally and row counts are checked.
 *
 * Neon is read in one read-only snapshot. The backup is upsert-only: nothing
 * is created, dropped or deleted. Confirm each batch by primary key in the same
 * target transaction before commit. Equal-version content conflicts fail closed.
 * User data is not in this list and is not copied.
 */

// Parents first: ticker_cards references ticker_universe.
// `newest` orders versions of a row and marks how far the backup has got.
// `sourceWins`: rows are revised in place without `newest` changing, so it can
// neither order two versions nor find a revised row. Copied whole, source's version.
export const TABLES = [
  { name: "ticker_universe", key: ["ticker"], restore: true }, // no timestamp and small: always whole
  // Partial (is_final=false) cards are copied too: the backup mirrors Neon.
  { name: "ticker_cards", key: ["ticker", "horizon"], newest: "computed_at", whole: true, restore: true },
  { name: "daily_bars", key: ["ticker", "feed", "bar_date"], newest: "fetched_at" },
  { name: "engine_runs", key: ["id"], newest: "updated_at" },
  { name: "engine_structure", key: ["ticker", "bar_date", "code_version"], newest: "computed_at" },
  { name: "engine_detector_hits", key: ["ticker", "bar_date", "detector", "signal", "code_version"],
    newest: "bar_date", whole: true, sourceWins: true },
  { name: "engine_forward_returns", key: ["hit_id", "horizon_days"], newest: "labeled_at" },
  { name: "pipeline_run_log", key: ["id"], newest: "run_at", where: "pipeline = 'hydrate-universe'",
    whole: true, sourceWins: true },
];

// Re-read this much behind the backup's newest row, for rows that were still
// uncommitted, or updated in place, when the last copy ran.
const OVERLAP = "2 days";
const BATCH_ROWS = 200;
const TARGET_DATABASE = "nwf_backup";

const q = (name) => `"${name}"`;
/** The column that orders two versions of one row, if the table has one. */
const versionOf = (table) => (table.sourceWins ? undefined : table.newest);

function parseUrl(value, name) {
  try {
    return new URL(value);
  } catch {
    throw new Error(`${name} is not a valid connection URL`); // never echo the value
  }
}

export function assertEndpoints(sourceUrl, targetUrl) {
  const source = parseUrl(sourceUrl, "SOURCE_DATABASE_URL");
  if (!source.hostname.endsWith(".neon.tech")) throw new Error("SOURCE_DATABASE_URL must be a Neon endpoint");
  const target = parseUrl(targetUrl, "COCKROACH_DATABASE_URL");
  if (!target.hostname.endsWith(".cockroachlabs.cloud") || target.pathname !== `/${TARGET_DATABASE}`) {
    throw new Error(`COCKROACH_DATABASE_URL must be the ${TARGET_DATABASE} database on CockroachDB Cloud`);
  }
  if (target.searchParams.get("sslmode") !== "verify-full") {
    throw new Error("COCKROACH_DATABASE_URL must use sslmode=verify-full");
  }
}

export function selectSql(table, columns, since) {
  const incremental = since && `${q(table.newest)} >= $1::timestamptz - interval '${OVERLAP}'`;
  const where = [table.where, incremental].filter(Boolean);
  return `SELECT ${columns.map((c) => `${q(c)}::text AS ${q(c)}`).join(", ")} FROM ${q(table.name)}`
    + (where.length ? ` WHERE ${where.join(" AND ")}` : "")
    // Oldest first, so an interrupted copy resumes from where it stopped.
    // Qualified: a bare name would sort by the ::text output column.
    + (table.newest ? ` ORDER BY ${q(table.name)}.${q(table.newest)}` : "");
}

export function upsertSql(table, columns, rowCount) {
  const values = Array.from({ length: rowCount }, (_, r) =>
    `(${columns.map((_, c) => `$${r * columns.length + c + 1}`).join(", ")})`).join(", ");
  const rest = columns.filter((c) => !table.key.includes(c));
  const stored = (c) => `${q(table.name)}.${q(c)}`;
  const incoming = (c) => `excluded.${q(c)}`;
  // Write only rows that differ, and never an older version over a newer one.
  const version = versionOf(table);
  const changed = `(${rest.map((c) => `${stored(c)} IS DISTINCT FROM ${incoming(c)}`).join(" OR ")})`;
  const strictlyNewer = version ? ` AND ${stored(version)} < ${incoming(version)}` : "";
  return `INSERT INTO ${q(table.name)} (${columns.map(q).join(", ")}) VALUES ${values}`
    + ` ON CONFLICT (${table.key.map(q).join(", ")}) DO UPDATE SET ${rest.map((c) => `${q(c)} = ${incoming(c)}`).join(", ")}`
    + ` WHERE ${changed}${strictlyNewer}`;
}

/** Verify the values actually written, or a strictly newer target at the same key.
 * Comparison runs in target SQL using native typed equality (not string formatting
 * across databases).
 */
export function readbackSql(table, columns, rowCount) {
  const version = versionOf(table);
  const stored = (c) => `stored.${q(c)}`;
  const comparable = columns.filter(c => !table.key.includes(c));
  const predicates = Array.from({ length: rowCount }, (_, r) => {
    const slot = c => `$${r * columns.length + columns.indexOf(c) + 1}`;
    const key = table.key.map(c => `${stored(c)} = ${slot(c)}`).join(" AND ");
    const same = comparable.map(c => `${stored(c)} IS NOT DISTINCT FROM ${slot(c)}`).join(" AND ") || "TRUE";
    const accepted = version ? `(${stored(version)} > ${slot(version)} OR (${same}))` : `(${same})`;
    return `(${key} AND ${accepted})`;
  });
  return `SELECT count(*)::int AS matched FROM ${q(table.name)} AS stored WHERE (${predicates.join(" OR ")})`;
}

export async function writeVerifiedBatch(target, table, columns, rows) {
  const values = rows.flatMap(row => columns.map(c => row[c]));
  await target.query("BEGIN");
  try {
    const result = await target.query(upsertSql(table, columns, rows.length), values);
    const check = await target.query(readbackSql(table, columns, rows.length), values);
    if (Number(check.rows[0]?.matched) !== rows.length) {
      throw new Error(`${table.name}: backup readback mismatch or equal-version content conflict; batch rolled back`);
    }
    await target.query("COMMIT");
    return result.rowCount ?? 0;
  } catch (err) {
    await target.query("ROLLBACK");
    throw err;
  }
}

/**
 * Prove a restore of these rows would give Neon's values back: read them from
 * the backup, then compare them inside Neon, in Neon's own column types. Reads
 * only on the source.
 */
export async function assertRestorable(source, target, table, columns, rows) {
  const where = Array.from({ length: rows.length }, (_, r) =>
    `(${table.key.map((k, i) => `${q(k)} = $${r * table.key.length + i + 1}`).join(" AND ")})`).join(" OR ");
  const back = await target.query(
    `SELECT ${columns.map((c) => `${q(c)}::text AS ${q(c)}`).join(", ")} FROM ${q(table.name)} WHERE ${where}`,
    rows.flatMap((row) => table.key.map((k) => row[k])));
  const exact = { ...table, newest: undefined };
  const check = back.rows.length === rows.length && await source.query(
    readbackSql(exact, columns, rows.length), back.rows.flatMap((row) => columns.map((c) => row[c])));
  if (!check || Number(check.rows[0]?.matched) !== rows.length) {
    throw new Error(`${table.name}: the backup would not restore to the source values`);
  }
}

async function countIn(client, table) {
  const where = table.where ? ` WHERE ${table.where}` : "";
  const { rows } = await client.query(`SELECT count(*)::int AS n FROM ${q(table.name)}${where}`);
  return Number(rows[0]?.n);
}

async function columnsOf(client, name) {
  const { rows } = await client.query(
    `SELECT column_name AS name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`, [name]);
  return rows.map((row) => row.name);
}

async function newestIn(client, table) {
  if (!table.newest) return null;
  const where = table.where ? ` WHERE ${table.where}` : "";
  const { rows } = await client.query(`SELECT max(${q(table.newest)})::text AS newest FROM ${q(table.name)}${where}`);
  return rows[0]?.newest ?? null;
}

async function latestCardDate(client) {
  const { rows } = await client.query("SELECT max(bar_date)::text AS latest FROM ticker_cards");
  return rows[0]?.latest?.slice(0, 10) ?? null;
}

export function assertSourceIsNewest(source, target) {
  if (!source) throw new Error("source has no cards; refusing to copy");
  if (target && target > source) throw new Error(`backup (${target}) is newer than the source (${source}); refusing to copy`);
}

/**
 * An old copy of Neon can share the backup's latest session, so the time of the
 * newest card write is compared too. Compared in SQL: the two databases may
 * format a timestamp differently.
 */
export async function assertSourceIsCurrent(source, target) {
  assertSourceIsNewest(await latestCardDate(source), await latestCardDate(target));
  const { rows: [backup] } = await target.query("SELECT max(computed_at)::text AS newest FROM ticker_cards");
  if (!backup?.newest) return; // empty backup
  const { rows } = await source.query("SELECT max(computed_at) >= $1::timestamptz AS current FROM ticker_cards", [backup.newest]);
  if (rows[0]?.current !== true) throw new Error("the source's newest card is older than the backup's; refusing to copy");
}

/** The job needs a role that cannot write production, not just a promise not to. */
async function assertReadOnlyRole(source) {
  const { rows } = await source.query(
    "SELECT bool_or(has_table_privilege(oid, 'INSERT, UPDATE, DELETE, TRUNCATE')) AS writable FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'");
  if (rows[0]?.writable !== false) throw new Error("SOURCE_DATABASE_URL must use a read-only role");
}

async function copyTable(source, target, table, { full, dryRun }) {
  const columns = await columnsOf(source, table.name);
  const present = await columnsOf(target, table.name);
  const missing = columns.filter((c) => !present.includes(c));
  if (!columns.length) throw new Error(`${table.name}: not found in the source`);
  if (missing.length) throw new Error(`${table.name}: backup lacks ${present.length ? `columns ${missing.join(", ")}` : "the table"}`);

  const since = full || table.whole ? null : await newestIn(target, table);
  await source.query(`DECLARE copy_rows NO SCROLL CURSOR FOR ${selectSql(table, columns, since)}`,
    since ? [since] : []);
  let read = 0;
  let written = 0;
  for (;;) {
    const { rows } = await source.query(`FETCH ${BATCH_ROWS} FROM copy_rows`);
    if (!rows.length) break;
    read += rows.length;
    if (dryRun) continue;
    written += await writeVerifiedBatch(target, table, columns, rows);
    if (table.restore) await assertRestorable(source, target, table, columns, rows);
  }
  await source.query("CLOSE copy_rows");
  console.log(`[copy] ${table.name} read=${read} written=${written} verified=${dryRun ? 0 : read}`);

  // An incremental read can miss a row backdated past the overlap.
  if (dryRun || (await countIn(target, table)) >= (await countIn(source, table))) return;
  if (since) {
    console.log(`[copy] ${table.name}: backup has fewer rows than the source; copying the whole table`);
    return copyTable(source, target, table, { full: true, dryRun });
  }
  throw new Error(`${table.name}: backup has fewer rows than the source`);
}

export async function copyBetween(source, target, { full = false, dryRun = false } = {}) {
  await source.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  try {
    await assertReadOnlyRole(source);
    await assertSourceIsCurrent(source, target);
    for (const table of TABLES) await copyTable(source, target, table, { full, dryRun });
  } finally {
    await source.query("ROLLBACK");
  }
}

export async function copyToCockroach({ sourceUrl, targetUrl, ...options }) {
  assertEndpoints(sourceUrl, targetUrl);
  const { default: pg } = await import("pg");
  const connect = { connectionTimeoutMillis: 30_000, query_timeout: 120_000 };
  const source = new pg.Client({ connectionString: sourceUrl, ...connect });
  const target = new pg.Client({ connectionString: targetUrl, ...connect });
  try {
    await source.connect();
    await target.connect();
    await copyBetween(source, target, options);
  } finally {
    await Promise.allSettled([source.end(), target.end()]);
  }
}
