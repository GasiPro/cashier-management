import { currentDayIso, dayOfIso } from '../../core/display/datetime-settings';
import type { OrderLine } from '../order/order.model';
import type { ReportRecord } from './report.model';
export function orderKey(order: Pick<OrderLine, 'id' | 'paid_at'>): string {
  return `${order.id}|${order.paid_at ?? ''}`;
}
export function exportedKeys(reports: ReportRecord[]): Set<string> {
  const keys = new Set<string>();
  for (const report of reports) {
    const period = report.payload?.period;
    if (period && period !== 'jour') continue;
    for (const order of report.payload?.orders ?? []) keys.add(orderKey(order));
  }
  return keys;
}
export function paidOrdersOfDay(paid: OrderLine[], day: string): OrderLine[] {
  return paid.filter((o) => o.paid_at && dayOfIso(o.paid_at) === day);
}
export function unexportedPastDays(paid: OrderLine[], exported: Set<string>): Map<string, OrderLine[]> {
  const today = currentDayIso();
  const byDay = new Map<string, OrderLine[]>();
  for (const o of paid) {
    if (!o.paid_at || exported.has(orderKey(o))) continue;
    const day = dayOfIso(o.paid_at);
    if (!day || day >= today) continue;
    const list = byDay.get(day);
    if (list) list.push(o);
    else byDay.set(day, [o]);
  }
  return byDay;
}
