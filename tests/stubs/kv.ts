// In-memory stand-in for `void/kv`, used with:
//   vi.mock("void/kv", () => import("./stubs/kv"));
// Mirrors the parts of Void's KVClient we use: values are stored as JSON and
// decoded on read, and a missing key reads as `null`.

const store = new Map<string, string>();

export const kv = {
  async get<T = string>(key: string): Promise<T | null> {
    const raw = store.get(key);
    return raw === undefined ? null : (JSON.parse(raw) as T);
  },
  async put(key: string, value: unknown): Promise<void> {
    store.set(key, JSON.stringify(value));
  },
  async delete(key: string): Promise<void> {
    store.delete(key);
  },
};

/** Clear every key. Call in `beforeEach`. */
export function resetKv(): void {
  store.clear();
}

/** Raw stored JSON for a key, for assertions. */
export function rawKv(key: string): string | undefined {
  return store.get(key);
}
