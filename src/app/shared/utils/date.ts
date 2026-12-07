import { currentDayIso, dayOfIso, localeDate, localeDateTime } from '../../core/display/datetime-settings';
import { translate } from '../../core/i18n/translate';
export function formatIsoDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function parseIsoDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}
export function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}
export function formatRelativeDay(iso: string): string {
  const date = new Date(iso);
  const diffDays = Math.round(
    (parseIsoDate(currentDayIso()).getTime() - parseIsoDate(dayOfIso(date)).getTime()) / 86_400_000,
  );
  if (diffDays === 0) return translate('aujourd\'hui');
  if (diffDays === 1) return translate('Hier').toLowerCase();
  return localeDate(date);
}
export function formatDateTimeDay(
  iso: string,
  options: Intl.DateTimeFormatOptions = {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  },
): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const dateTime = localeDateTime(date, options);
  const day = formatRelativeDay(iso);
  return day === localeDate(date) ? dateTime : `${day} · ${dateTime}`;
}
