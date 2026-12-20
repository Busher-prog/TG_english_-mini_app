'use client';

import { AlertTriangle, CheckCircle2, ExternalLink, Send } from 'lucide-react';
import { useState } from 'react';
import { useTeacherWrite, useTelegramStatus } from '@/client/teacher-hooks';
import type { Invite } from '@/client/types';
import { useCabinet } from '@/components/cabinet/i18n';
import { useErrorText } from '@/components/cabinet/ui';
import { Panel } from '@/components/teacher/common';
import { useToast } from '@/components/student/toast';
import { Button } from '@/components/ui/button';

function Line({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  const Icon = ok ? CheckCircle2 : AlertTriangle;
  return (
    <p className="flex items-start gap-2 text-sm">
      <Icon className={ok ? 'mt-0.5 size-4 shrink-0 text-success' : 'mt-0.5 size-4 shrink-0 text-warning'} />
      <span className="min-w-0 break-words">{children}</span>
    </p>
  );
}

/** Bot health, connecting the webhook, and linking the teacher's own Telegram for answers. */
export function TelegramPanel() {
  const { t } = useCabinet();
  const toast = useToast();
  const errorText = useErrorText();
  const [invite, setInvite] = useState<Invite | null>(null);
  const status = useTelegramStatus(invite !== null);
  const setup = useTeacherWrite('post_teacher_telegram_webhook');
  const link = useTeacherWrite('post_teacher_telegram_link');
  const unlink = useTeacherWrite('delete_teacher_telegram');

  if (status.isPending) return <Panel title={t('settings.telegram')}><p className="text-sm text-muted-foreground">…</p></Panel>;
  if (status.isError) return <Panel title={t('settings.telegram')}><p className="text-sm text-danger">{errorText(status.error)}</p></Panel>;
  const s = status.data;
  const configured = s.tokenConfigured && s.botUsername !== '';

  return (
    <>
      <Panel title={t('settings.telegram')}>
        <div className="space-y-2" data-testid="telegram-status">
          {!configured ? (
            <Line ok={false}>{t('tg.botMissing')}</Line>
          ) : (
            <>
              <p className="text-sm font-medium">{t('tg.bot', { name: s.botUsername })}</p>
              {!s.secretConfigured && <Line ok={false}>{t('tg.secretMissing')}</Line>}
              {s.webhookError ? (
                <Line ok={false}>{t('tg.unreachable', { error: s.webhookError })}</Line>
              ) : s.webhook ? (
                s.webhook.ok ? (
                  <Line ok>{t('tg.webhookOk')}</Line>
                ) : s.webhook.url ? (
                  <Line ok={false}>{t('tg.webhookOther', { url: s.webhook.url })}</Line>
                ) : (
                  <Line ok={false}>{t('tg.webhookNone')}</Line>
                )
              ) : null}
              {s.webhook?.lastError && <Line ok={false}>{t('tg.webhookError', { error: s.webhook.lastError })}</Line>}
              {s.webhook && s.webhook.pendingUpdates > 0 && <p className="text-xs text-muted-foreground">{t('tg.pending', { n: s.webhook.pendingUpdates })}</p>}
              {!s.cronConfigured && <Line ok={false}>{t('tg.cronMissing')}</Line>}
            </>
          )}
        </div>
        {configured && (
          <div className="mt-4">
            {s.canSetup ? (
              <Button
                size="sm"
                variant={s.webhook?.ok ? 'outline' : 'default'}
                disabled={setup.isPending || !s.secretConfigured}
                onClick={() =>
                  setup.mutate({}, { onSuccess: () => toast(t('tg.connected')), onError: (e) => toast(errorText(e), 'error') })
                }
              >
                <Send className="size-4" /> {s.webhook?.ok ? t('tg.reconnectBot') : t('tg.connectBot')}
              </Button>
            ) : (
              <p className="text-xs text-muted-foreground">{t('tg.previewOnly')}</p>
            )}
          </div>
        )}
      </Panel>

      {configured && (
        <Panel title={t('tg.me')}>
          {s.linked ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Line ok>{t('tg.meLinked')}</Line>
              <Button
                size="sm"
                variant="outline"
                disabled={unlink.isPending}
                onClick={() => unlink.mutate({}, { onSuccess: () => toast(t('tg.unlinked')), onError: (e) => toast(errorText(e), 'error') })}
              >
                {t('tg.unlink')}
              </Button>
            </div>
          ) : (
            <>
              <p className="mb-3 text-sm text-muted-foreground">{t('tg.meHint')}</p>
              {invite ? (
                <div className="space-y-2">
                  <Button asChild size="sm">
                    <a href={invite.url} target="_blank" rel="noreferrer" data-testid="teacher-telegram-link">
                      {t('tg.openLink')} <ExternalLink className="size-4" />
                    </a>
                  </Button>
                  <p className="text-xs text-muted-foreground">{t('tg.linkHint')}</p>
                </div>
              ) : (
                <Button
                  size="sm"
                  disabled={link.isPending}
                  onClick={() => link.mutate({}, { onSuccess: (r) => setInvite(r), onError: (e) => toast(errorText(e), 'error') })}
                >
                  {t('tg.link')}
                </Button>
              )}
            </>
          )}
        </Panel>
      )}
    </>
  );
}
