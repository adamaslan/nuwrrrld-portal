import { execFileSync } from 'node:child_process';

function connectionArgs(): string[] {
  const host = process.env.NWF_EMULATION_PGHOST;
  const port = process.env.NWF_EMULATION_PGPORT;
  const database = process.env.NWF_EMULATION_PGDATABASE;
  if (!host || !port || !database?.startsWith('nwf_hydration_')) {
    throw new Error('Refusing psql access without an explicitly named local NWF emulation database');
  }
  if (!['/tmp', 'localhost', '127.0.0.1', '::1'].includes(host)) {
    throw new Error(`Refusing non-loopback PostgreSQL host: ${host}`);
  }
  return ['-h', host, '-p', port, '-d', database, '-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1'];
}

function literal(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Non-finite SQL number in emulation adapter');
    return String(value);
  }
  if (Array.isArray(value)) {
    if (!value.length) return "ARRAY[]::text[]";
    return `ARRAY[${value.map(item => `'${String(item).replaceAll("'", "''")}'`).join(',')}]`;
  }
  return `'${String(value).replaceAll("'", "''")}'`;
}

export async function psqlTaggedQuery(strings: TemplateStringsArray, ...values: unknown[]): Promise<Record<string, unknown>[]> {
  let query = strings[0];
  values.forEach((value, index) => { query += literal(value) + strings[index + 1]; });
  const trimmed = query.trim().replace(/;$/, '');
  const isSelect = /^SELECT\b/i.test(trimmed);
  const hasReturning = /\bRETURNING\b/i.test(trimmed);
  const executable = isSelect
    ? `SELECT COALESCE(json_agg(emulation_rows), '[]'::json)::text FROM (${trimmed}) emulation_rows`
    : hasReturning
      ? `WITH emulation_rows AS (${trimmed}) SELECT COALESCE(json_agg(emulation_rows), '[]'::json)::text FROM emulation_rows`
      : trimmed;
  const result = execFileSync(process.env.NWF_PSQL_BIN ?? 'psql', [...connectionArgs(), '-c', executable], {
    encoding: 'utf8',
    env: { ...process.env, PGPASSWORD: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  if (!isSelect && !hasReturning) return [];
  return JSON.parse(result || '[]') as Record<string, unknown>[];
}

export function psqlCommand(sql: string): string {
  return execFileSync(process.env.NWF_PSQL_BIN ?? 'psql', [...connectionArgs(), '-c', sql], {
    encoding: 'utf8',
    env: { ...process.env, PGPASSWORD: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}
