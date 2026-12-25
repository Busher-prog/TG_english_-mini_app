/**
 * Lines of "word<TAB>translation" (two spreadsheet columns), "word;translation", "word - translation"
 * or CSV "word,translation". Quotes around a cell are dropped. Lines without both parts are skipped.
 */
export function parsePairs(text: string): { en: string; translation: string }[] {
  const unquote = (v: string) => v.trim().replace(/^"(.*)"$/s, '$1').replace(/""/g, '"').trim();
  const out: { en: string; translation: string }[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let parts: string[] | null = null;
    if (line.includes('\t')) parts = line.split('\t');
    else if (line.includes(';')) parts = line.split(';');
    else {
      const dash = /\s[-–—]\s/.exec(line);
      if (dash) parts = [line.slice(0, dash.index), line.slice(dash.index + dash[0].length)];
      else {
        const m = /^("(?:[^"]|"")*"|[^,]*),(.*)$/.exec(line);
        if (m) parts = [m[1]!, m[2]!];
      }
    }
    if (!parts) continue;
    const en = unquote(parts[0] ?? '');
    const translation = unquote(parts[1] ?? '');
    if (en && translation) out.push({ en, translation });
  }
  return out;
}
