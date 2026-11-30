/**
 * The §8.2 news_vote formula (docs/fin-api-and-4th-aws-modal-pipeline.md),
 * shared by hydrate-local.mjs's call into confluence() and by any later
 * caller that needs the same number without re-deriving it.
 *
 * Deliberately separate from confluence() itself: this is "how strong is the
 * news signal," confluence() decides "does it get to vote at all" (only when
 * weight > 0 and state !== 'absent' — see confluence()'s own doc comment).
 */
import constants from "./news-confluence.json" with { type: "json" };

const { neutral_band, saturation, attention_boost_per_z, attention_boost_max_z } = constants;

export { constants as NEWS_CONFLUENCE_CONSTANTS };

/**
 * @param {number|null} newsScore -1..1, or null when news_state is 'absent'
 * @param {number|null} volumeZ attention vs the ticker's own 60-day baseline
 * @param {number} weight the active confluence_news_weights row's weight, 0..1
 * @returns {number} news_vote in [-1, 1]. 0 whenever newsScore is null or weight is 0,
 *   which is also what makes confluence()'s "never push when weight<=0" check
 *   redundant-but-safe: even if a future caller skips that check, a 0 vote at
 *   weight 0 still can't move a score.
 */
export function newsVote(newsScore, volumeZ, weight) {
  if (newsScore === null || newsScore === undefined || !weight) return 0;
  const z = Math.max(0, Math.min(attention_boost_max_z, volumeZ ?? 0));
  const attention = 1 + attention_boost_per_z * z;
  const raw = (weight * (newsScore * attention)) / saturation;
  return Math.max(-1, Math.min(1, raw));
}

/** |news_score| < neutral_band is the three-state 'neutral' boundary (§6.4/§8). */
export function isNeutralNewsScore(newsScore) {
  return newsScore !== null && newsScore !== undefined && Math.abs(newsScore) < neutral_band;
}
