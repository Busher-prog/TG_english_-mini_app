/**
 * A time zone where it is about midday right now, so student notifications are not held back by
 * quiet hours whenever the suite runs. Etc/GMT signs are inverted: Etc/GMT-3 is UTC+3.
 */
export function middayZone(now = new Date()): string {
  let offset = 12 - now.getUTCHours();
  if (offset > 14) offset -= 24;
  if (offset < -12) offset += 24;
  return offset === 0 ? 'Etc/GMT' : `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}`;
}
