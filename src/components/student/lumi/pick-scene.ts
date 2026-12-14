import type { LumiScene } from './lumiScenes';

function minutes(hhmm: string): number {
  const [h = 0, m = 0] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/** Whether the scene's local time window contains `date` (in the device's time zone). */
export function isSceneAvailable(scene: LumiScene, date: Date): boolean {
  const now = date.getHours() * 60 + date.getMinutes();
  const from = minutes(scene.from);
  const to = minutes(scene.to);
  return from <= to ? now >= from && now < to : now >= from || now < to;
}

/**
 * Picks a random scene available at `date`, avoiding `previous` when another scene is available.
 * If no window covers the time, every scene is a candidate, so the card always has a picture.
 */
export function pickScene(
  scenes: readonly LumiScene[],
  date: Date,
  previous: string | null | undefined,
  random: () => number = Math.random,
): LumiScene | undefined {
  const available = scenes.filter((s) => isSceneAvailable(s, date));
  const candidates = available.length ? available : [...scenes];
  const fresh = candidates.filter((s) => s.id !== previous);
  const pool = fresh.length ? fresh : candidates;
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
}
