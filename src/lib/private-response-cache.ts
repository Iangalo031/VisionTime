/**
 * Headers for short-lived, browser-only caches of authenticated VisionTime
 * read responses. `private` prevents Netlify/CDNs from sharing a response,
 * while `Vary` keeps a browser cache entry scoped to the current credentials.
 *
 * Never use this helper for mutations, edge configuration, face embeddings,
 * camera credentials, or any endpoint that returns an enrollment token.
 */
export function privateResponseCache(seconds: number): HeadersInit {
  const maxAge = Math.max(0, Math.floor(seconds));
  return {
    "Cache-Control": `private, max-age=${maxAge}, must-revalidate`,
    "Vary": "Cookie, Authorization",
    "X-VisionTime-Cache": "private-browser",
  };
}
