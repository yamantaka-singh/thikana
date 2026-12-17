// Shared response helpers for the read-only block routes. The leading `_`
// keeps Void from registering this file as a route.
import { kv } from "void/kv";

export const CACHE_OK = "public, max-age=300, stale-while-revalidate=86400";
const NO_STORE = "no-store";

// No `set-cookie`, no CORS headers: the API is anonymous and same-origin. The three
// hardening headers repeat what public/_headers sets, so the API stays covered if that file is
// ever dropped: no MIME sniffing, no cross-origin embedding of the body, no referrer to leak.
function json(body: string, status: number, cacheControl: string): Response {
  return new Response(body, {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": cacheControl,
      "x-content-type-options": "nosniff",
      "cross-origin-resource-policy": "same-origin",
      "referrer-policy": "no-referrer",
    },
  });
}

/** 200 with the stored value re-serialised (`void/kv` decodes JSON on read). */
export function ok(value: unknown): Response {
  return json(JSON.stringify(value), 200, CACHE_OK);
}

export function notFound(): Response {
  return json(JSON.stringify({ error: "unknown block" }), 404, NO_STORE);
}

export function notSynced(): Response {
  return json(JSON.stringify({ error: "not synced" }), 503, NO_STORE);
}

/** Generic 500. Logs the error name only: messages can carry URLs or tokens. */
export function unavailable(cause: unknown): Response {
  console.error("kv read failed", cause instanceof Error ? cause.name : "unknown");
  return json(JSON.stringify({ error: "unavailable" }), 500, NO_STORE);
}

/**
 * Read one KV key. The only KV reads in the API go through here, and callers
 * pass either the constant `blocks` or a key built from a validated block id.
 * Resolves to `{ value }` or, when KV rejects, to `{ failure }`.
 */
export async function read<T>(key: string): Promise<{ value: T | null } | { failure: Response }> {
  try {
    return { value: await kv.get<T>(key) };
  } catch (cause) {
    return { failure: unavailable(cause) };
  }
}
