const MAX_ENTRIES = 60;
const cache = new Map();
const inFlight = new Map();

export function clearMediaCache() {
  for (const objectUrl of cache.values()) {
    try {
      URL.revokeObjectURL(objectUrl);
    } catch {}
  }
  cache.clear();
  inFlight.clear();
}

export function getCachedMedia(url) {
  const hit = cache.get(url);
  if (!hit) return null;
  cache.delete(url);
  cache.set(url, hit);
  return hit;
}

export async function fetchMediaBlobUrl(url, fetcher, signal) {
  const hit = getCachedMedia(url);
  if (hit) return hit;

  let pending = inFlight.get(url);
  if (!pending) {
    pending = fetcher()
      .then((blob) => {
        const objectUrl = URL.createObjectURL(blob);
        if (cache.size >= MAX_ENTRIES) {
          const oldestKey = cache.keys().next().value;
          const oldestUrl = cache.get(oldestKey);
          cache.delete(oldestKey);
          if (oldestUrl) URL.revokeObjectURL(oldestUrl);
        }
        cache.set(url, objectUrl);
        return objectUrl;
      })
      .finally(() => {
        inFlight.delete(url);
      });
    inFlight.set(url, pending);
  }

  if (!signal) return pending;
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    pending.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}
