import { LUMI_REFRESH_AFTER_MS, LUMI_SCENES, type LumiScene } from './lumiScenes';
import { pickScene } from './pick-scene';

/**
 * Which Lumi scene the Home card shows, per student.
 *
 * The choice is made once per app launch and kept in memory, so re-renders and coming back to Home
 * show the same picture. It is saved in localStorage with the time the app was last seen: opening
 * the app again within LUMI_REFRESH_AFTER_MS keeps the scene, a longer absence (app closed or in the
 * background) picks a new one, never repeating the previous scene when another is available.
 */

export const LUMI_STORAGE_PREFIX = 'ela:lumi:';

interface Saved {
  scene: string;
  seenAt: number;
}

interface Options {
  scenes?: readonly LumiScene[];
  refreshAfterMs?: number;
  storage?: () => Storage | undefined;
  now?: () => number;
  random?: () => number;
}

function browserStorage(): Storage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

export function createLumiStore({
  scenes = LUMI_SCENES,
  refreshAfterMs = LUMI_REFRESH_AFTER_MS,
  storage = browserStorage,
  now = Date.now,
  random = Math.random,
}: Options = {}) {
  const current = new Map<string, string>();
  const listeners = new Set<() => void>();
  let hiddenAt: number | null = null;

  const known = (id: string | undefined) => scenes.some((s) => s.id === id);

  function read(studentId: string): Saved | null {
    try {
      const raw = storage()?.getItem(LUMI_STORAGE_PREFIX + studentId);
      if (!raw) return null;
      const v = JSON.parse(raw) as Partial<Saved>;
      return typeof v.scene === 'string' && typeof v.seenAt === 'number' ? { scene: v.scene, seenAt: v.seenAt } : null;
    } catch {
      return null;
    }
  }

  function write(studentId: string, scene: string) {
    try {
      storage()?.setItem(LUMI_STORAGE_PREFIX + studentId, JSON.stringify({ scene, seenAt: now() } satisfies Saved));
    } catch {
      // Storage full or blocked: the scene still works for this launch.
    }
  }

  function choose(studentId: string, previous: string | null | undefined): string {
    const scene = pickScene(scenes, new Date(now()), previous, random)?.id ?? '';
    current.set(studentId, scene);
    write(studentId, scene);
    return scene;
  }

  /** The scene for this student; picks one on first use in this launch. */
  function sceneFor(studentId: string): string {
    const kept = current.get(studentId);
    if (kept !== undefined) return kept;
    const saved = read(studentId);
    if (saved && known(saved.scene) && now() - saved.seenAt <= refreshAfterMs) {
      current.set(studentId, saved.scene);
      write(studentId, saved.scene);
      return saved.scene;
    }
    return choose(studentId, saved?.scene);
  }

  /** Marks every shown scene as seen now, so a quick reopen keeps it. */
  function touch() {
    for (const [id, scene] of current) write(id, scene);
  }

  function notify() {
    for (const l of listeners) l();
  }

  /** The app went to the background (or is closing). */
  function hide() {
    if (hiddenAt === null) hiddenAt = now();
    touch();
  }

  /** The app is visible again: after a long absence every student gets a new scene. */
  function show() {
    const away = hiddenAt === null ? 0 : now() - hiddenAt;
    hiddenAt = null;
    if (away <= refreshAfterMs) return touch();
    for (const [id, scene] of current) choose(id, scene);
    notify();
  }

  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  return { sceneFor, touch, hide, show, subscribe };
}

export type LumiStore = ReturnType<typeof createLumiStore>;

let shared: LumiStore | null = null;

/** The app-wide store, wired to page visibility once, on first use in the browser. */
export function lumiStore(): LumiStore {
  if (shared) return shared;
  const store = createLumiStore();
  shared = store;
  if (typeof document !== 'undefined') {
    const onVisibility = () => (document.visibilityState === 'hidden' ? store.hide() : store.show());
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', () => store.hide());
    window.setInterval(() => {
      if (document.visibilityState === 'visible') store.touch();
    }, 60_000);
  }
  return store;
}
