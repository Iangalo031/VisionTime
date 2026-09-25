/**
 * Small, browser-session-only cache for read-only workspace screens.
 *
 * It is deliberately scoped to `sessionStorage` instead of a shared CDN or
 * server cache: dashboard and inventory responses are tenant-specific. The
 * caller must include the signed-in user id in the key, and mutations should
 * overwrite or clear their relevant entry after a successful save.
 */
export type ClientViewCacheEntry<T> = {
  savedAt: number;
  value: T;
};

const memoryCache = new Map<string, ClientViewCacheEntry<unknown>>();

function isBrowser() {
  return typeof window !== "undefined";
}

function isCacheEntry(value: unknown): value is ClientViewCacheEntry<unknown> {
  if (!value || typeof value !== "object") return false;
  const candidate = value as { savedAt?: unknown; value?: unknown };
  return Number.isFinite(candidate.savedAt) && "value" in candidate;
}

export function readClientViewCache<T>(
  key: string,
): ClientViewCacheEntry<T> | null {
  if (!isBrowser()) return null;

  const memoryValue = memoryCache.get(key);
  if (memoryValue) return memoryValue as ClientViewCacheEntry<T>;

  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isCacheEntry(parsed)) {
      window.sessionStorage.removeItem(key);
      return null;
    }
    memoryCache.set(key, parsed);
    return parsed as ClientViewCacheEntry<T>;
  } catch {
    // Some browser privacy modes can reject sessionStorage. The UI remains
    // fully functional without the instant-return cache.
    return null;
  }
}

export function writeClientViewCache<T>(key: string, value: T) {
  if (!isBrowser()) return;
  const entry: ClientViewCacheEntry<T> = { savedAt: Date.now(), value };
  memoryCache.set(key, entry);

  try {
    window.sessionStorage.setItem(key, JSON.stringify(entry));
  } catch {
    // Keep the in-memory value for this tab if persistent browser storage is
    // unavailable or full.
  }
}

export function clearClientViewCache(key: string) {
  memoryCache.delete(key);
  if (!isBrowser()) return;
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // Nothing else to clear.
  }
}
