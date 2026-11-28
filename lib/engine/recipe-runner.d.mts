export interface DatedRecipeRow {
  date: string; symbol: string; open: number; high: number; low: number; close: number; volume: number;
  source: string; feed: string; adjustment: string; currency: string;
}
export interface RecipeSnapshot {
  cutoff: string; calendar: string[]; calendar_source: string;
  source: string; feed: string; adjustment: string; currency: string;
  rows: DatedRecipeRow[]; scope: 'stock' | 'market'; symbol?: string;
  memberships?: Record<string,string[]>;
}
export const MAX_RECIPE_BATCH: number;
export function adaptRecipeRows(snapshot: RecipeSnapshot): {input: Record<string,unknown>; provenance: Record<string,unknown>};
export function runRecipeBatch(request: {recipe_ids: string[]; snapshot: RecipeSnapshot}): {
  adapter_version: string; status: 'available' | 'missing'; evidence_level: 'E0';
  live_market_verified: false; provenance: Record<string,unknown>;
  results: Array<{status: string; [key:string]: unknown}>;
};
