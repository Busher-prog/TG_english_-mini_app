/** Student lifecycle shown to the teacher (Lumi Teacher spec §4). */
export type StudentStatus = 'not_invited' | 'invited' | 'connected' | 'paused' | 'archived';

/** What the teacher can set directly; invited/connected follow from the invite and the Telegram link. */
export type StatusChange = 'active' | 'paused' | 'archived';

export function studentStatus(s: {
  archived: boolean;
  active: boolean;
  linked: boolean;
  inviteExpiresAt?: string | null;
  now: Date;
}): StudentStatus {
  if (s.archived) return 'archived';
  if (!s.active) return 'paused';
  if (s.linked) return 'connected';
  if (s.inviteExpiresAt && new Date(s.inviteExpiresAt).getTime() > s.now.getTime()) return 'invited';
  return 'not_invited';
}

export const STATUS_CHANGES: readonly StatusChange[] = ['active', 'paused', 'archived'];

export const GROUP_NAME_MAX = 80;
