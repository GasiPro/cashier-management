import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { dayOfIso } from '../../core/display/datetime-settings';
import type { OrderGroup, OrderLine } from '../order/order.model';
import { OrderStore } from '../order/order.store';
import { BilletageRecord, DayClose, listCloses } from './billetage.api';
import { BilletageStore } from './billetage.store';
import { orderKey } from './report-archive';
export function recordDay(record: BilletageRecord): string {
  return record.day ?? dayOfIso(record.created_at);
}
/** Les ventes après clôture d'un jour clôturé ont été comptées et ne sont pas encore dans un rapport. */
export function afterCloseCounted(records: BilletageRecord[], close: DayClose): boolean {
  return (
    close.pending_total > 0 &&
    records.some(
      (b) =>
        b.kind === 'after_close' &&
        b.report_id === null &&
        !b.superseded &&
        b.theoretical === close.pending_total &&
        recordDay(b) === close.day,
    )
  );
}
@Injectable({ providedIn: 'root' })
export class DayCloseStore {
  private readonly orders = inject(OrderStore);
  private readonly billetages = inject(BilletageStore);
  readonly closes = signal<DayClose[]>([]);
  private readonly afterCloseKeys = computed(
    () => new Set(this.closes().flatMap((c) => c.after_close.map((o) => orderKey(o)))),
  );
  constructor() {
    effect(() => {
      this.orders.paidOrders();
      this.billetages.submitted();
      untracked(() => void this.refresh());
    });
  }
  async refresh(): Promise<void> {
    try {
      this.closes.set(await listCloses());
    } catch (e) {
      console.error('billetage_closes failed', e);
    }
  }
  closeOf(day: string): DayClose | undefined {
    return this.closes().find((c) => c.day === day);
  }
  isAfterClose(order: Pick<OrderLine, 'id' | 'paid_at'>): boolean {
    return this.afterCloseKeys().has(orderKey(order));
  }
  isGroupAfterClose(group: OrderGroup): boolean {
    return group.lines.some((line) => this.isAfterClose(line));
  }
}
