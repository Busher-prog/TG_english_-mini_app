/**
 * Lesson transcripts for Lumi AI (TEACHER_SPEC §6). Pure functions shared by the cabinet (to show
 * the teacher exactly what will be sent) and the server (which applies the same cleaning again, so
 * a modified client cannot skip it).
 */

const TIME = /(\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{1,3}/;
const CUE = new RegExp(`^\\s*${TIME.source}\\s*-->\\s*${TIME.source}.*$`);

/** «00:01:05,200» → «01:05»: a short time mark the AI can quote back. */
function mark(stamp: string): string {
  const parts = stamp.split(/[.,]/)[0]!.split(':').map(Number);
  const [h, m, s] = parts.length === 3 ? parts : [0, ...parts];
  return `${String(h! * 60 + m!).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * Text of an SRT or VTT file: cue numbers, headers, notes and styling go; each cue keeps its start
 * time as «[01:05]» and its speaker («<v Anna>» → «Anna:»). Plain text comes back unchanged.
 */
export function readTranscript(raw: string, name = ''): string {
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const subtitles = /\.(srt|vtt)$/i.test(name) || /^WEBVTT/.test(text) || CUE.test(text.split('\n').find((l) => l.includes('-->')) ?? '');
  if (!subtitles) return text.trim();
  const out: string[] = [];
  let at = '';
  let skip = false;
  for (const line of text.split('\n')) {
    const l = line.trim();
    if (!l) {
      skip = false;
      continue;
    }
    if (skip || /^WEBVTT/.test(l) || /^(NOTE|STYLE|REGION)\b/.test(l)) {
      skip = !/^WEBVTT/.test(l);
      continue;
    }
    if (/^\d+$/.test(l)) continue;
    const cue = CUE.exec(l);
    if (cue) {
      at = mark(l.split('-->')[0]!.trim());
      continue;
    }
    const speaker = /^<v\s+([^>]+)>/.exec(l)?.[1];
    const words = l.replace(/<[^>]+>/g, '').replace(/\{[^}]*\}/g, '').trim();
    if (!words) continue;
    out.push(`${at ? `[${at}] ` : ''}${speaker ? `${speaker.trim()}: ` : ''}${words}`);
    at = '';
  }
  return out.join('\n');
}

export type Hidden = 'email' | 'phone' | 'link' | 'card' | 'handle' | 'name';

/**
 * Removes what the AI does not need and must not see: e-mails, phone and card numbers, links,
 * @handles and the student's names (TEACHER_SPEC §6, SPEC §15.1). Returns the text and what was hidden.
 */
export function scrubTranscript(text: string, names: string[] = []): { text: string; hidden: Record<Hidden, number> } {
  const hidden: Record<Hidden, number> = { email: 0, phone: 0, link: 0, card: 0, handle: 0, name: 0 };
  const swap = (re: RegExp, kind: Hidden, to: string) => {
    t = t.replace(re, () => {
      hidden[kind]++;
      return to;
    });
  };
  let t = text;
  swap(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, 'email', '[email]');
  swap(/\b(?:https?:\/\/|www\.)\S*[^\s.,;:!?)\]]/gi, 'link', '[link]');
  swap(/\b(?:\d[ -]?){13,19}\b/g, 'card', '[number]');
  swap(/(?<![\w[])\+?\d[\d ()-]{7,}\d(?!\])/g, 'phone', '[phone]');
  swap(/(?<![\w@])@[A-Za-z0-9_]{4,32}\b/g, 'handle', '[handle]');
  for (const n of names.map((x) => x.trim()).filter((x) => x.length > 1)) {
    const escaped = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    swap(new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'giu'), 'name', 'Student');
  }
  return { text: t, hidden };
}
