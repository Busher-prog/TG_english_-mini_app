import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { LUMI_FALLBACK_SCENE, LUMI_SCENES } from '@/components/student/lumi/lumiScenes';
import { isSceneAvailable, pickScene } from '@/components/student/lumi/pick-scene';
import { createLumiStore, LUMI_STORAGE_PREFIX } from '@/components/student/lumi/lumi-store';

const at = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(2026, 11, 14, h, m);
};
const available = (hhmm: string) => LUMI_SCENES.filter((s) => isSceneAvailable(s, at(hhmm))).map((s) => s.id);

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

describe('Lumi scenes config', () => {
  it('every scene has an image in public/ and the fallback exists', () => {
    for (const s of LUMI_SCENES) expect(existsSync(path.join('public', s.src)), s.src).toBe(true);
    expect(LUMI_SCENES.some((s) => s.id === LUMI_FALLBACK_SCENE)).toBe(true);
  });

  it('time windows match the brief, end exclusive, sleeping crosses midnight', () => {
    expect(available('05:59')).toEqual(['sleeping']);
    expect(available('06:00')).toEqual(['morning', 'sleeping']);
    expect(available('08:00')).toEqual(['morning', 'library', 'flashcards', 'sleeping']);
    expect(available('09:00')).toEqual(['morning', 'library', 'flashcards', 'writing']);
    expect(available('12:00')).toEqual(['library', 'flashcards', 'writing', 'lake']);
    expect(available('20:00')).toEqual(['library', 'flashcards', 'writing']);
    expect(available('21:00')).toEqual(['flashcards', 'writing', 'sleeping']);
    expect(available('23:30')).toEqual(['sleeping']);
    expect(available('00:00')).toEqual(['sleeping']);
  });

  it('every minute of the day has at least one scene', () => {
    for (let m = 0; m < 24 * 60; m++) {
      const d = new Date(2026, 11, 14, Math.floor(m / 60), m % 60);
      expect(LUMI_SCENES.some((s) => isSceneAvailable(s, d))).toBe(true);
    }
  });
});

describe('pickScene', () => {
  it('picks only available scenes and avoids the previous one', () => {
    for (let i = 0; i < 50; i++) {
      const s = pickScene(LUMI_SCENES, at('21:30'), 'writing', () => i / 50);
      expect(['flashcards', 'sleeping']).toContain(s?.id);
    }
  });

  it('repeats the previous scene only when it is the only one available', () => {
    expect(pickScene(LUMI_SCENES, at('23:30'), 'sleeping')?.id).toBe('sleeping');
  });

  it('a new scene in the config is picked up without code changes', () => {
    const scenes = [...LUMI_SCENES, { id: 'stars', src: '/lumi/stars.webp', from: '23:00', to: '23:59' }];
    const seen = new Set<string | undefined>();
    for (let i = 0; i < 10; i++) seen.add(pickScene(scenes, at('23:30'), null, () => i / 10)?.id);
    expect(seen).toEqual(new Set(['sleeping', 'stars']));
  });
});

describe('Lumi scene store', () => {
  function setup() {
    const storage = memoryStorage();
    let clock = at('10:30').getTime();
    let r = 0;
    const make = () =>
      createLumiStore({ storage: () => storage, now: () => clock, random: () => (r = (r + 0.37) % 1) });
    return { storage, make, advance: (min: number) => (clock += min * 60_000) };
  }

  it('keeps one scene per launch and saves it per student', () => {
    const { storage, make } = setup();
    const store = make();
    const a = store.sceneFor('anna');
    for (let i = 0; i < 5; i++) expect(store.sceneFor('anna')).toBe(a);
    expect(JSON.parse(storage.getItem(LUMI_STORAGE_PREFIX + 'anna')!).scene).toBe(a);
    store.sceneFor('ivan');
    expect(storage.getItem(LUMI_STORAGE_PREFIX + 'ivan')).not.toBeNull();
  });

  it('reopening within 10 minutes keeps the scene; after a longer absence a different one is shown', () => {
    const { make, advance } = setup();
    const first = make().sceneFor('anna');
    advance(9);
    expect(make().sceneFor('anna')).toBe(first);
    advance(11);
    const third = make().sceneFor('anna');
    expect(third).not.toBe(first);
  });

  it('coming back from the background after more than 10 minutes picks a new scene and notifies', () => {
    const { make, advance } = setup();
    const store = make();
    const first = store.sceneFor('anna');
    let calls = 0;
    store.subscribe(() => calls++);
    store.hide();
    advance(3);
    store.show();
    expect(store.sceneFor('anna')).toBe(first);
    expect(calls).toBe(0);
    store.hide();
    advance(15);
    store.show();
    expect(store.sceneFor('anna')).not.toBe(first);
    expect(calls).toBe(1);
  });

  it('ignores unknown or broken saved values', () => {
    const { storage, make } = setup();
    storage.setItem(LUMI_STORAGE_PREFIX + 'anna', JSON.stringify({ scene: 'gone', seenAt: Date.now() }));
    expect(LUMI_SCENES.map((s) => s.id)).toContain(make().sceneFor('anna'));
    storage.setItem(LUMI_STORAGE_PREFIX + 'ivan', '{oops');
    expect(LUMI_SCENES.map((s) => s.id)).toContain(make().sceneFor('ivan'));
  });
});
