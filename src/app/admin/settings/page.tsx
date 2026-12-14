'use client';

import { useQueryClient } from '@tanstack/react-query';
import { RotateCcw, Smartphone } from 'lucide-react';
import { useState } from 'react';
import { API_MODE } from '@/client';
import { useStudents } from '@/client/teacher-hooks';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/segmented';
import { useToast } from '@/components/student/toast';
import { Field, fullName, PageTitle, Panel, Select, useIsClient } from '@/components/teacher/common';
import { useAdminTheme, type Theme } from '@/components/teacher/provider';

export default function SettingsPage() {
  const { theme, setTheme } = useAdminTheme();
  return (
    <>
      <PageTitle title="Settings" />
      <div className="max-w-3xl space-y-6">
        <Panel title="Appearance">
          <Field label="Theme">
            <Segmented
              ariaLabel="Theme"
              className="mx-0 px-0"
              value={theme}
              onChange={(v: Theme) => setTheme(v)}
              options={[
                { value: 'auto', label: 'System' },
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' },
              ]}
            />
          </Field>
        </Panel>
        <Panel title="Account">
          <p className="text-sm text-muted-foreground">
            Sign-in with email and password (Supabase Auth) and the database arrive in stage 3. Until then the panel works on demo data stored in this browser, and anyone who opens /admin here sees it.
          </p>
        </Panel>
        <Panel title="Telegram bot">
          <p className="text-sm text-muted-foreground">
            Invite links lead to <b>@{process.env.NEXT_PUBLIC_BOT_USERNAME || 'MyLumyBot'}</b>. The bot itself (joining, notifications, answers from Telegram) is connected in stage 4.
          </p>
        </Panel>
        {API_MODE === 'mock' && <DemoPanel />}
      </div>
    </>
  );
}

function DemoPanel() {
  const toast = useToast();
  const qc = useQueryClient();
  const students = useStudents();
  const client = useIsClient();
  const [, rerender] = useState(0);

  const current = client ? currentStudentId() : null;

  return (
    <Panel title="Demo">
      <div className="space-y-5">
        <Field label="The student app opens as" hint="Stands in for the Telegram account. Only students who joined via the bot are listed.">
          <div className="flex gap-2">
            <Select
              className="w-64"
              value={current ?? ''}
              onChange={async (e) => {
                const id = e.target.value; // read before await: the controlled select resets on re-render
                const { getMockServer } = await import('@/client/mock');
                if (getMockServer().demoOpenAs(id)) {
                  toast('Done. Reload the student app to see it.');
                  rerender((n) => n + 1);
                }
              }}
              aria-label="Student app opens as"
              data-testid="demo-student"
            >
              {(students.data ?? [])
                .filter((s) => s.linked && s.profile.active)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {fullName(s.profile)}
                  </option>
                ))}
            </Select>
            <Button variant="outline" size="sm" className="h-10" asChild>
              <a href="/learn/home" target="_blank" rel="noreferrer">
                <Smartphone /> Open
              </a>
            </Button>
          </div>
        </Field>
        <div className="flex items-center justify-between gap-4 rounded-xl border border-border px-4 py-3">
          <p className="text-sm text-muted-foreground">Restore the original demo data: 4 students, lessons, homework and questions. Your changes will be lost.</p>
          <Button
            size="sm"
            variant="outline"
            onClick={async () => {
              if (!window.confirm('Reset all demo data?')) return;
              const { getMockServer, mockFiles } = await import('@/client/mock');
              getMockServer().resetDemo();
              await mockFiles.clear().catch(() => {});
              await qc.invalidateQueries();
              rerender((n) => n + 1);
              toast('Demo data restored');
            }}
            data-testid="demo-reset"
          >
            <RotateCcw /> Reset demo
          </Button>
        </div>
      </div>
    </Panel>
  );
}

function currentStudentId(): string | null {
  try {
    const s = JSON.parse(localStorage.getItem('ela:demo:v1') ?? 'null') as { currentStudentId?: string } | null;
    return s?.currentStudentId ?? null;
  } catch {
    return null;
  }
}
