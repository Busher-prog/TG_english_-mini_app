'use client';

import { FileUp, Upload } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useTeacherWrite } from '@/client/teacher-hooks';
import type { ImportField, ImportPreview, ImportReport } from '@/client/types';
import { useCabinet, type CabinetKey } from '@/components/cabinet/i18n';
import { BASE } from '@/components/cabinet/shell';
import { useErrorText } from '@/components/cabinet/ui';
import { useToast } from '@/components/student/toast';
import { PageTitle, Panel, Select, TextArea, td, th } from '@/components/teacher/common';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

const FIELDS: ImportField[] = ['name', 'group', 'currency', 'plan', 'price', 'packageSize', 'paidLessons', 'usedLessons', 'debt', 'dueOn', 'payer'];
const TONE = { new: 'success', attach: 'info', skip: 'muted', duplicate: 'warning', error: 'danger' } as const;
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** «Переход с Notion»: CSV → column mapping and preview → commit. Nothing changes and nothing is sent before commit. */
export default function ImportPage() {
  const { t } = useCabinet();
  const toast = useToast();
  const errorText = useErrorText();
  const check = useTeacherWrite('post_teacher_imports_preview');
  const commit = useTeacherWrite('post_teacher_imports_id_commit');
  const [csv, setCsv] = useState('');
  const [filename, setFilename] = useState<string | undefined>();
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);

  const run = (mapping?: Record<string, number>) => {
    if (!csv.trim()) return toast(t('imp.empty'), 'error');
    setReport(null);
    check.mutate(
      { body: { csv, ...(filename ? { filename } : {}), ...(mapping ? { mapping } : {}), timezone: zone() } },
      { onSuccess: (p) => setPreview(p), onError: (e) => toast(errorText(e), 'error') },
    );
  };
  const remap = (field: ImportField, col: string) => {
    if (!preview) return;
    const m: Record<string, number> = { ...preview.mapping };
    if (col === '') delete m[field];
    else m[field] = Number(col);
    run(m);
  };
  const usable = preview ? preview.rows.filter((r) => r.action === 'new' || r.action === 'attach').length : 0;

  return (
    <>
      <PageTitle title={t('imp.title')} subtitle={t('imp.subtitle')} back={{ href: `${BASE}/payments`, label: t('nav.payments') }} />
      <div className="space-y-6">
        <Panel title={t('imp.file')}>
          <div className="space-y-3">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm hover:bg-muted">
              <FileUp className="size-4" /> {t('imp.choose')}
              <input
                type="file"
                accept=".csv,text/csv,text/plain"
                className="sr-only"
                data-testid="imp-file"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  if (f.size > 1_000_000) return toast(t('imp.tooLarge'), 'error');
                  setFilename(f.name);
                  void f.text().then((text) => (setCsv(text), setPreview(null)));
                }}
              />
            </label>
            <TextArea rows={6} value={csv} onChange={(e) => (setCsv(e.target.value), setPreview(null))} placeholder={t('imp.paste')} className="font-mono text-xs" data-testid="imp-csv" />
            <p className="text-xs text-muted-foreground">{t('imp.hint')}</p>
            <div className="flex justify-end">
              <Button size="sm" onClick={() => run()} disabled={check.isPending} data-testid="imp-check">
                {t('imp.check')}
              </Button>
            </div>
          </div>
        </Panel>

        {preview && !report && (
          <>
            <Panel title={t('imp.mapping')}>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {FIELDS.map((f) => (
                  <label key={f} className="text-xs text-muted-foreground">
                    {t(`imp.field.${f}` as CabinetKey)}
                    <Select value={preview.mapping[f] ?? ''} onChange={(e) => remap(f, e.target.value)} className="mt-1" data-testid={`imp-map-${f}`}>
                      <option value="">{t('imp.none')}</option>
                      {preview.headers.map((h, i) => (
                        <option key={i} value={i}>
                          {h || `#${i + 1}`}
                        </option>
                      ))}
                    </Select>
                  </label>
                ))}
              </div>
            </Panel>

            <Panel
              title={t('imp.rows')}
              action={
                <span className="flex flex-wrap gap-1.5 text-xs" data-testid="imp-counts">
                  {(['new', 'attach', 'skip', 'duplicate', 'error'] as const).map((a) =>
                    preview.counts[a] ? (
                      <Badge key={a} variant={TONE[a]}>
                        {t(`imp.action.${a}` as CabinetKey)}: {preview.counts[a]}
                      </Badge>
                    ) : null,
                  )}
                </span>
              }
              bodyClassName="p-0"
            >
              <div className="max-h-[480px] overflow-auto">
                <table className="w-full min-w-[900px] text-sm" data-testid="imp-rows">
                  <thead className="sticky top-0 border-b border-border bg-card">
                    <tr>
                      <th className={th}>#</th>
                      <th className={th}>{t('imp.col.action')}</th>
                      {FIELDS.filter((f) => preview.mapping[f] !== undefined).map((f) => (
                        <th key={f} className={th}>
                          {t(`imp.field.${f}` as CabinetKey)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {preview.rows.map((r) => (
                      <tr key={r.line} className={r.action === 'error' ? 'bg-danger-soft/40' : ''} data-testid="imp-row">
                        <td className={`${td} text-muted-foreground`}>{r.line}</td>
                        <td className={td}>
                          <Badge variant={TONE[r.action]}>{t(`imp.action.${r.action}` as CabinetKey)}</Badge>
                          {r.problems.map((p) => (
                            <span key={p} className="block max-w-xs text-xs text-muted-foreground">
                              {p}
                            </span>
                          ))}
                        </td>
                        {FIELDS.filter((f) => preview.mapping[f] !== undefined).map((f) => (
                          <td key={f} className={td}>
                            {r.values[f]}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>

            <div className="flex flex-wrap items-center justify-end gap-3">
              <p className="text-xs text-muted-foreground">{t('imp.commitHint')}</p>
              <Button
                onClick={() =>
                  commit.mutate({ path: { id: preview.id }, body: { timezone: zone() } }, { onSuccess: (r) => setReport(r), onError: (e) => toast(errorText(e), 'error') })
                }
                disabled={commit.isPending || usable === 0}
                data-testid="imp-commit"
              >
                <Upload className="size-4" /> {t('imp.commit', { n: usable })}
              </Button>
            </div>
          </>
        )}

        {report && (
          <Panel title={t('imp.done')}>
            <div className="space-y-3 text-sm" data-testid="imp-report">
              <p>{t('imp.report', { created: report.created, attached: report.attached, skipped: report.skipped, errors: report.errors })}</p>
              <p className="text-muted-foreground">{t('imp.report2', { plans: report.plans, charges: report.charges, packages: report.packages })}</p>
              <p className="text-muted-foreground">{t('imp.after')}</p>
              <div className="flex gap-2">
                <Button asChild size="sm">
                  <Link href={`${BASE}/payments`}>{t('nav.payments')}</Link>
                </Button>
                <Button asChild size="sm" variant="outline">
                  <Link href={`${BASE}/payments/reminders`}>{t('rem.title')}</Link>
                </Button>
              </div>
            </div>
          </Panel>
        )}
      </div>
    </>
  );
}
