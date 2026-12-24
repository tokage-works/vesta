// Remembering what was used lately, up to a number.

/** The last `max` keys that were noted; noting one again makes it the newest. */
export function recent(max: number): { note: (key: string) => void; has: (key: string) => boolean } {
  const keys = new Set<string>(); // a Set keeps the order things were added in
  return {
    note: (key) => {
      keys.delete(key);
      keys.add(key);
      for (const oldest of keys) {
        if (keys.size <= max) break;
        keys.delete(oldest);
      }
    },
    has: (key) => keys.has(key),
  };
}
