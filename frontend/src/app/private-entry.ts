const ACCESS_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function extractPrivateAccessToken(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (ACCESS_TOKEN_PATTERN.test(trimmed)) return trimmed;
  const hashIndex = trimmed.indexOf("#");
  if (hashIndex !== -1) {
    const parameters = new URLSearchParams(trimmed.slice(hashIndex + 1));
    if (parameters.size === 1 && parameters.getAll("access").length === 1) {
      const candidate = parameters.get("access");
      if (candidate && ACCESS_TOKEN_PATTERN.test(candidate)) return candidate;
    }
  }
  return null;
}

export function buildPrivateAccessPath(raw: string): string | null {
  const token = extractPrivateAccessToken(raw);
  return token ? `/private#access=${encodeURIComponent(token)}` : null;
}

export interface PrivateEntry {
  read: () => string | null;
  subscribe?: (listener: () => void) => () => void;
}

// Call once, before rendering. No fragment proof in history, storage or telemetry.
export function capturePrivateEntry(): PrivateEntry {
  let proof: string | null = null;
  const listeners = new Set<() => void>();
  const capture = () => {
    proof = extractPrivateAccessToken(window.location.hash);
    window.history.replaceState(null, "", window.location.pathname);
    for (const listener of listeners) listener();
  };
  capture();
  window.addEventListener("hashchange", capture);
  window.addEventListener(
    "pagehide",
    () => {
      proof = null;
      window.removeEventListener("hashchange", capture);
      listeners.clear();
    },
    { once: true },
  );
  return {
    read: () => proof,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
