import { Fragment } from 'react';
import { cn } from '@/lib/utils';

/** Renders **bold**, *italic* and ~~wrong~~ inline. */
function Inline({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*|~~[^~]+~~|\*[^*\s][^*]*\*)/g);
  return (
    <>
      {parts.map((p, i) => {
        if (p.length > 4 && p.startsWith('**') && p.endsWith('**')) {
          return (
            <strong key={i} className="font-semibold text-foreground">
              {p.slice(2, -2)}
            </strong>
          );
        }
        if (p.length > 4 && p.startsWith('~~') && p.endsWith('~~')) {
          return (
            <s key={i} className="text-danger decoration-danger/70">
              {p.slice(2, -2)}
            </s>
          );
        }
        if (p.length > 2 && p.startsWith('*') && p.endsWith('*')) return <em key={i}>{p.slice(1, -1)}</em>;
        return <Fragment key={i}>{p}</Fragment>;
      })}
    </>
  );
}

/**
 * Minimal, safe renderer for lesson blocks: paragraphs, "- " bullets, Markdown tables,
 * and ❌ / ✅ example lines. No HTML is ever injected.
 */
export function RichText({ text, className }: { text: string; className?: string }) {
  const lines = text.split('\n');
  const out: React.ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.trim().startsWith('|')) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i]!.trim().startsWith('|')) {
        const cells = lines[i]!.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
        if (!cells.every((c) => /^:?-+:?$/.test(c))) rows.push(cells);
        i++;
      }
      const [head, ...body] = rows;
      out.push(
        <div key={`t${i}`} className="no-scrollbar -mx-1 overflow-x-auto px-1">
          <table className="w-full border-separate border-spacing-0 overflow-hidden rounded-2xl border border-border text-sm">
            {head && (
              <thead>
                <tr>
                  {head.map((c, j) => (
                    <th key={j} className="bg-muted px-3 py-2 text-left font-semibold">
                      <Inline text={c} />
                    </th>
                  ))}
                </tr>
              </thead>
            )}
            <tbody>
              {body.map((r, k) => (
                <tr key={k}>
                  {r.map((c, j) => (
                    <td key={j} className="border-t border-border px-3 py-2 align-top">
                      <Inline text={c} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (line.trim().startsWith('- ')) {
      const items: string[] = [];
      while (i < lines.length && lines[i]!.trim().startsWith('- ')) items.push(lines[i++]!.trim().slice(2));
      out.push(
        <ul key={`u${i}`} className="space-y-2">
          {items.map((it, k) => (
            <li key={k} className="flex gap-2.5">
              <span className="mt-2 size-1.5 shrink-0 rounded-full bg-primary" />
              <span>
                <Inline text={it} />
              </span>
            </li>
          ))}
        </ul>,
      );
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const wrong = line.startsWith('❌');
    const right = line.startsWith('✅');
    out.push(
      <p
        key={`p${i}`}
        className={cn(
          wrong && 'rounded-xl bg-danger-soft px-3 py-2 font-medium text-danger',
          right && 'rounded-xl bg-success-soft px-3 py-2 font-medium text-success',
        )}
      >
        <Inline text={line} />
      </p>,
    );
    i++;
  }
  return <div className={cn('space-y-3 text-[15px] leading-relaxed text-foreground/90', className)}>{out}</div>;
}
