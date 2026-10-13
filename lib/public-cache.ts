/** CDN caching for successful, public, user-independent GET responses only. */
export function publicCacheHeaders(
  sharedMaxAgeSeconds: number,
  staleWhileRevalidateSeconds: number,
): Record<string, string> {
  return {
    "Cache-Control": `public, max-age=0, s-maxage=${sharedMaxAgeSeconds}, stale-while-revalidate=${staleWhileRevalidateSeconds}`,
  };
}
