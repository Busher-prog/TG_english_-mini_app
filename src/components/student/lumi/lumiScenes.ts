/**
 * Lumi hero scenes. To add a scene, put the image in public/lumi/ and add an entry here:
 * the card picks among the scenes whose time window contains the student's local time.
 */
export interface LumiScene {
  id: string;
  src: string;
  /** Local time window, "HH:MM", start inclusive, end exclusive. A window may cross midnight (21:00–09:00). */
  from: string;
  to: string;
}

export const LUMI_SCENES: readonly LumiScene[] = [
  { id: 'morning', src: '/lumi/morning.webp', from: '06:00', to: '12:00' },
  { id: 'library', src: '/lumi/library.webp', from: '08:00', to: '21:00' },
  { id: 'flashcards', src: '/lumi/flashcards.webp', from: '08:00', to: '22:00' },
  { id: 'writing', src: '/lumi/writing.webp', from: '09:00', to: '23:00' },
  { id: 'lake', src: '/lumi/lake.webp', from: '10:00', to: '20:00' },
  { id: 'sleeping', src: '/lumi/sleeping.webp', from: '21:00', to: '09:00' },
];

/** Shown when the chosen image fails to load. If it fails too, the card keeps the brand purple background. */
export const LUMI_FALLBACK_SCENE = 'flashcards';

/** After the app has been away this long, the next opening shows a new scene. */
export const LUMI_REFRESH_AFTER_MS = 10 * 60 * 1000;
