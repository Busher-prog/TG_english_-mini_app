/** Lumy Teacher workspace: widgets, presets and how a layout is checked (redesign §3). */
export const WIDGETS = ['next', 'schedule', 'inbox', 'practice', 'finance', 'tasks', 'quick', 'ai'] as const;
export type WidgetId = (typeof WIDGETS)[number];
export const PRESETS = ['desk', 'lessons', 'review'] as const;
export type PresetId = (typeof PRESETS)[number];
export type Slot = { id: WidgetId; width: 1 | 2 | 3; hidden: boolean };
export type Workspace = { version: 1; preset: PresetId; layouts: Partial<Record<PresetId, Slot[]>> };

const s = (id: WidgetId, width: 1 | 2 | 3 = 1, hidden = false): Slot => ({ id, width, hidden });

/** Defaults: three columns, two rows; «Уроки» widens the next lesson, «Проверка» widens the inbox. */
export const DEFAULT_LAYOUTS: Record<PresetId, Slot[]> = {
  desk: [s('next'), s('schedule'), s('inbox'), s('practice'), s('finance'), s('tasks'), s('ai'), s('quick', 1, true)],
  lessons: [s('next', 2), s('schedule'), s('inbox'), s('tasks'), s('quick'), s('ai'), s('practice', 1, true), s('finance', 1, true)],
  review: [s('inbox', 2), s('practice'), s('next'), s('schedule'), s('tasks'), s('ai', 1, true), s('finance', 1, true), s('quick', 1, true)],
};

export const DEFAULT_WORKSPACE: Workspace = { version: 1, preset: 'desk', layouts: {} };

/** A layout as stored: every widget once, unknown ones dropped, missing ones appended hidden. */
export function normalizeSlots(v: unknown, preset: PresetId): Slot[] {
  const out: Slot[] = [];
  if (Array.isArray(v))
    for (const x of v as Partial<Slot>[]) {
      if (!x || !WIDGETS.includes(x.id as WidgetId) || out.some((o) => o.id === x.id)) continue;
      const width = x.width === 2 || x.width === 3 ? x.width : 1;
      out.push({ id: x.id as WidgetId, width, hidden: x.hidden === true });
    }
  for (const d of DEFAULT_LAYOUTS[preset]) if (!out.some((o) => o.id === d.id)) out.push({ ...d, hidden: true });
  return out;
}

export function layoutOf(w: Workspace, preset: PresetId = w.preset): Slot[] {
  return w.layouts[preset] ? normalizeSlots(w.layouts[preset], preset) : DEFAULT_LAYOUTS[preset].map((x) => ({ ...x }));
}

/** Throws a message for a bad body; returns the cleaned workspace. */
export function checkWorkspace(v: unknown): Workspace {
  const b = (v ?? {}) as Partial<Workspace>;
  if (b.version !== 1) throw new Error('version must be 1');
  if (!PRESETS.includes(b.preset as PresetId)) throw new Error('Unknown preset');
  const layouts: Workspace['layouts'] = {};
  if (b.layouts !== undefined && (typeof b.layouts !== 'object' || b.layouts === null || Array.isArray(b.layouts))) throw new Error('layouts must be an object');
  for (const [k, slots] of Object.entries(b.layouts ?? {})) {
    if (!PRESETS.includes(k as PresetId)) throw new Error('Unknown preset');
    if (!Array.isArray(slots) || slots.length > WIDGETS.length * 2) throw new Error('A layout is a list of widgets');
    layouts[k as PresetId] = normalizeSlots(slots, k as PresetId);
  }
  return { version: 1, preset: b.preset as PresetId, layouts };
}
