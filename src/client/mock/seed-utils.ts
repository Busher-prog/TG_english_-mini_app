/** Deterministic PRNG so the demo looks the same on every first launch. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic UUID v4-shaped ids for seed rows. */
export function seedId(rand: () => number): string {
  const hex = Array.from({ length: 32 }, () => Math.floor(rand() * 16).toString(16)).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** An instant in the local evening of a given local date (Kyiv is UTC+2/+3). */
export function eveningOf(date: string, minutes: number): string {
  return new Date(new Date(`${date}T15:00:00Z`).getTime() + minutes * 60_000).toISOString();
}
