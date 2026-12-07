/**
 * License gate for refresh-free-models.
 *
 * A model is APPROVED for FREE_MODEL_CHAIN only when its Hugging Face repo
 * (the `hugging_face_id` OpenRouter lists) shows BOTH:
 *   1. a license tag that is on ALLOWED_LICENSES, and
 *   2. a LICENSE file in the repo.
 * Anything else is HELD: no Hugging Face id, a lookup that failed, a tag of
 * `other`/unknown, or a tag with no LICENSE file in the repo. Held models stay
 * out of the chain until the owner decides, and the refresh PR lists them.
 *
 * Rule 2 is deliberate. The owner has not yet said whether a link to the
 * creator's license page counts as evidence for a repo with no LICENSE file
 * (open question as of 2026-12-02), so those repos stay held.
 *
 * Plain Node ESM, no dependencies.
 */

const HF_API = 'https://huggingface.co/api/models';

/** SPDX-style ids (as Hugging Face lowercases them) that allow commercial use. */
export const ALLOWED_LICENSES = new Set([
  'apache-2.0',
  'mit',
  'bsd-2-clause',
  'bsd-3-clause',
  'isc',
  'unlicense',
  'cc0-1.0',
]);

/**
 * Decide from Hugging Face repo metadata. Pure function.
 * Returns `{ approved: boolean, license: string|null, reason: string }`.
 */
export function evaluateLicense(info) {
  if (!info || typeof info !== 'object') {
    return { approved: false, license: null, reason: 'no license metadata' };
  }
  const tags = Array.isArray(info.tags) ? info.tags : [];
  const tagged = tags.find((t) => typeof t === 'string' && t.startsWith('license:'));
  const raw = info.cardData?.license ?? (tagged ? tagged.slice('license:'.length) : null);
  const license = typeof raw === 'string' && raw ? raw.toLowerCase() : null;
  if (!license) return { approved: false, license: null, reason: 'no license declared' };
  if (!ALLOWED_LICENSES.has(license)) {
    return { approved: false, license, reason: `license "${license}" is not on the allowed list` };
  }
  const files = Array.isArray(info.siblings) ? info.siblings : [];
  const hasFile = files.some((s) => /^(licen[cs]e|copying)(\.[a-z]+)?$/i.test(s?.rfilename ?? ''));
  if (!hasFile) {
    return { approved: false, license, reason: `declares ${license} but the repo has no LICENSE file` };
  }
  return { approved: true, license, reason: `${license} with LICENSE file` };
}

/** Fetch one repo's metadata. Returns null on any failure (treated as held). */
export async function fetchHfInfo(hfId, fetchImpl = fetch) {
  try {
    const res = await fetchImpl(`${HF_API}/${hfId}`, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) {
      await res.body?.cancel?.().catch(() => {});
      return null;
    }
    return await res.json();
  } catch {
    return null;
  }
}

/**
 * Split `models` into approved and held. `hfIds` maps OpenRouter id to the
 * Hugging Face id (missing or null means held). Order of `approved` is kept.
 * Logs one `  license OK` or `  held` line per model; the workflow copies
 * the `held` lines into the PR body.
 */
export async function gateByLicense(models, hfIds, fetchImpl = fetch, log = console.log) {
  const approved = [];
  const held = [];
  for (const model of models) {
    const hfId = hfIds.get(model);
    let verdict;
    if (!hfId) {
      verdict = { approved: false, license: null, reason: 'no Hugging Face repo listed' };
    } else {
      const info = await fetchHfInfo(hfId, fetchImpl);
      verdict = info
        ? evaluateLicense(info)
        : { approved: false, license: null, reason: 'license lookup failed' };
    }
    if (verdict.approved) {
      approved.push(model);
      log(`  license OK  ${model} (${verdict.reason})`);
    } else {
      held.push({ model, reason: verdict.reason });
      log(`  held  ${model}: ${verdict.reason}`);
    }
  }
  return { approved, held };
}
