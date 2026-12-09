import { Component, OnDestroy, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { CommonModule } from '@angular/common';
import { currentDayIso } from '../../../../core/display/datetime-settings';
import { OrderStore } from '../../../../data/order/order.store';
import { DenominationStore } from '../../../../data/pricing/denomination.store';
import { BilletageKind, BilletageRecord, listBilletages, listVerifiedDays, submitBilletage } from '../../../../data/report/billetage.api';
import { BilletageStore } from '../../../../data/report/billetage.store';
import { DayCloseStore, afterCloseCounted, recordDay } from '../../../../data/report/day-close.store';
import { reportDateLabel } from '../../../../data/report/report-period';
import { revenueOf } from '../../../../data/report/report.calculator';
import { listReports } from '../../../../data/report/report.api';
import { exportedKeys, paidOrdersOfDay, unexportedPastDays } from '../../../../data/report/report-archive';
import { MoneyPipe } from '../../../../shared/pipes/money.pipe';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { translate } from '../../../../core/i18n/translate';
import { errorMessage } from '../../../../core/error/error-messages';
export interface BilletageResult {
  theoretical: number;
  physical: number;
  gap: number;
  reason: string | null;
}
interface BilletageLine {
  value: number;
  count: number;
}
interface FormState {
  lines: BilletageLine[];
  reason: string;
  recountReason: string;
  confirming: boolean;
  done: boolean;
  frozen: number | null;
}
interface PastDay {
  day: string;
  label: string;
  revenue: number;
  verified: boolean;
  afterClose: boolean;
}
const MAX_COUNT = 1_000_000;
@Component({
  selector: 'app-billetage',
  standalone: true,
  imports: [CommonModule, MoneyPipe, TranslatePipe],
  templateUrl: './billetage.html',
  host: { class: 'flex flex-col flex-1 min-h-0' },
})
export class Billetage implements OnDestroy {
  theoretical = input.required<number>();
  validated = output<BilletageResult>();
  private readonly denominations = inject(DenominationStore);
  private readonly billetageStore = inject(BilletageStore);
  private readonly orders = inject(OrderStore);
  private readonly closeStore = inject(DayCloseStore);
  lines = signal<BilletageLine[]>([]);
  reason = signal('');
  recountReason = signal('');
  recounting = signal(false);
  confirming = signal(false);
  done = signal(false);
  saving = signal(false);
  error = signal('');
  daysOpen = signal(false);
  /** CT figée au moment de la validation, pour que l'écart affiché ne change plus. */
  private frozen = signal<number | null>(null);
  private currentKey = '';
  private readonly saved = new Map<string, FormState>();
  private readonly exportedIds = signal<Set<string>>(new Set());
  private readonly records = signal<BilletageRecord[]>([]);
  private readonly verifiedDays = signal<Set<string>>(new Set());
  private readonly daysLoaded = signal(false);
  readonly targetDay = computed(() => this.billetageStore.target()?.day ?? null);
  readonly dayLabel = computed(() => {
    const day = this.targetDay();
    return day ? reportDateLabel('jour', day, { start: day, end: day }) : '';
  });
  readonly statusLabel = computed(() => this.dayLabel() || translate('Aujourd\'hui'));
  readonly pastDays = computed<PastDay[]>(() => {
    if (!this.daysLoaded()) return [];
    return [...unexportedPastDays(this.orders.paidOrders(), this.exportedIds()).entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([day]) => {
        const close = this.closeStore.closeOf(day);
        return {
          day,
          label: reportDateLabel('jour', day, { start: day, end: day }),
          revenue: close ? close.pending_total : revenueOf(paidOrdersOfDay(this.orders.paidOrders(), day)),
          verified: close ? afterCloseCounted(this.records(), close) : this.verifiedDays().has(day),
          afterClose: !!close,
        };
      });
  });
  readonly dayIso = computed(() => this.targetDay() ?? currentDayIso());
  /** Jour clôturé : sa caisse théorique est figée, les ventes suivantes sont comptées à part. */
  readonly close = computed(() => this.closeStore.closeOf(this.dayIso()));
  private readonly afterPending = computed(() => (this.close()?.pending_total ?? 0) > 0);
  readonly afterCloseMode = computed(() => this.afterPending() && !this.recounting());
  readonly canRecount = computed(() => !!this.close() && !this.afterPending() && this.done() && !this.recounting());
  private readonly kind = computed<BilletageKind | undefined>(() =>
    this.close() ? (this.afterCloseMode() ? 'after_close' : 'recount') : undefined,
  );
  readonly needsRecountReason = computed(
    () => this.daysLoaded() && this.records().some((b) => recordDay(b) === this.dayIso()),
  );
  private readonly base = computed(() => {
    const close = this.close();
    if (close) return this.afterCloseMode() ? close.pending_total : close.theoretical;
    return this.billetageStore.target()?.theoretical ?? this.theoretical();
  });
  readonly available = computed(() => [...this.denominations.values()].sort((a, b) => b - a));
  readonly sortedLines = computed(() => [...this.lines()].sort((a, b) => b.value - a.value));
  readonly reference = computed(() => this.frozen() ?? this.base());
  readonly physical = computed(() => this.lines().reduce((sum, l) => sum + l.value * l.count, 0));
  readonly gap = computed(() => this.physical() - this.reference());
  readonly canConfirm = computed(
    () =>
      (this.gap() === 0 || this.reason().trim().length > 0) &&
      (!this.needsRecountReason() || this.recountReason().trim().length > 0),
  );
  readonly gapClass = computed(() => {
    const gap = this.gap();
    if (gap === 0) return 'text-emerald-700';
    return gap > 0 ? 'text-amber-700' : 'text-red-700';
  });
  readonly gapLabel = computed(() => {
    const gap = this.gap();
    if (gap === 0) return translate('Caisse juste');
    return gap > 0 ? translate('Excédent') : translate('Manquant');
  });
  constructor() {
    effect(() => {
      const key = this.billetageStore.target()?.day ?? '';
      const base = this.base();
      untracked(() => {
        if (key !== this.currentKey) this.switchTo(key);
        if (this.done() && base !== this.frozen()) this.invalidate();
        this.restoreCurrent();
      });
    });
    effect(() => {
      this.billetageStore.submitted();
      this.orders.paidOrders();
      this.closeStore.closes();
      untracked(() => void this.loadDays());
    });
    effect(() => {
      this.records();
      this.verifiedDays();
      this.closeStore.closes();
      if (!this.daysLoaded()) return;
      untracked(() => this.restoreCurrent());
    });
  }
  /** Le billetage du jour affiché, vérifié par le backend, est restauré (après rechargement ou changement de jour). */
  private snapshot(day: string): FormState | null {
    const close = this.closeStore.closeOf(day);
    const pick = (keep: (b: BilletageRecord) => boolean) =>
      this.records().find((b) => recordDay(b) === day && !b.superseded && keep(b));
    let record: BilletageRecord | undefined;
    if (close && close.pending_total > 0) {
      record = pick(
        (b) => b.kind === 'after_close' && b.report_id === null && b.theoretical === close.pending_total,
      );
    } else if (close || this.verifiedDays().has(day)) {
      record = pick((b) => b.kind !== 'after_close');
    }
    if (!record) return null;
    return {
      lines: record.lines.map((l) => ({ ...l })),
      reason: record.reason ?? '',
      recountReason: record.recount_reason ?? '',
      confirming: false,
      done: true,
      frozen: record.theoretical,
    };
  }
  private restoreCurrent(): void {
    if (!this.daysLoaded() || this.done() || this.recounting() || this.lines().length > 0) return;
    const state = this.snapshot(this.dayIso());
    if (!state) return;
    this.lines.set(state.lines);
    this.reason.set(state.reason);
    this.recountReason.set(state.recountReason);
    this.confirming.set(false);
    this.done.set(true);
    this.frozen.set(state.frozen);
    this.setVerified(true);
  }
  private async loadDays(): Promise<void> {
    try {
      const [reports, records, verified] = await Promise.all([
        listReports(),
        listBilletages(),
        listVerifiedDays(),
      ]);
      this.exportedIds.set(exportedKeys(reports));
      this.records.set(records);
      this.verifiedDays.set(new Set(verified));
      this.daysLoaded.set(true);
      const day = this.targetDay();
      if (day && !this.pastDays().some((d) => d.day === day)) this.billetageStore.target.set(null);
    } catch (e) {
      console.error('load billetage days failed', e);
    }
  }
  toggleDays(): void {
    const open = !this.daysOpen();
    this.daysOpen.set(open);
    if (open) void this.loadDays();
  }
  selectDay(entry: PastDay | null): void {
    this.daysOpen.set(false);
    if (!entry) {
      this.billetageStore.target.set(null);
      return;
    }
    this.billetageStore.target.set({ day: entry.day, theoretical: entry.revenue });
  }
  countId(value: number): string {
    return `billetage-count-${value}`;
  }
  isSelected(value: number): boolean {
    return this.lines().some((l) => l.value === value);
  }
  select(value: number): void {
    if (this.done() || this.isSelected(value)) return;
    this.lines.update((list) => [...list, { value, count: 0 }]);
    setTimeout(() => document.getElementById(this.countId(value))?.focus());
  }
  setCount(value: number, event: Event): void {
    if (this.done()) return;
    const raw = Number((event.target as HTMLInputElement).value);
    const count = Number.isFinite(raw) ? Math.min(Math.max(Math.floor(raw), 0), MAX_COUNT) : 0;
    this.lines.update((list) => list.map((l) => (l.value === value ? { ...l, count } : l)));
  }
  remove(value: number): void {
    if (this.done()) return;
    this.lines.update((list) => list.filter((l) => l.value !== value));
  }
  reasonChanged(event: Event): void {
    this.reason.set((event.target as HTMLTextAreaElement).value);
  }
  reset(): void {
    if (this.done()) return;
    this.lines.set([]);
    this.reason.set('');
    this.recountReason.set('');
    this.confirming.set(false);
    this.done.set(false);
    this.frozen.set(null);
    this.error.set('');
    this.setVerified(false);
  }
  /** Jour clôturé : nouveau comptage de la clôture, comparé à sa caisse théorique figée. */
  startRecount(): void {
    if (!this.canRecount()) return;
    this.recounting.set(true);
    this.clearForm();
  }
  cancelRecount(): void {
    this.recounting.set(false);
    this.clearForm();
    this.restoreCurrent();
  }
  private clearForm(): void {
    this.lines.set([]);
    this.reason.set('');
    this.recountReason.set('');
    this.confirming.set(false);
    this.done.set(false);
    this.frozen.set(null);
    this.error.set('');
  }
  recountReasonChanged(event: Event): void {
    this.recountReason.set((event.target as HTMLTextAreaElement).value);
  }
  validate(): void {
    if (this.done()) return;
    if (this.gap() === 0 && !this.needsRecountReason()) {
      void this.finish();
    } else {
      this.confirming.set(true);
    }
  }
  confirm(): void {
    if (this.canConfirm()) void this.finish();
  }
  /** Rapport non vérifié : le billetage validé part à l'archive, un nouveau billetage est possible. */
  private invalidate(): void {
    this.lines.set([]);
    this.done.set(false);
    this.frozen.set(null);
    this.reason.set('');
    this.recountReason.set('');
    this.setVerified(false);
  }
  /** Le jour d'archive est vérifié via les billetages enregistrés ; seul le billetage du jour utilise le signal. */
  private setVerified(value: boolean): void {
    if (this.currentKey === '') this.billetageStore.verified.set(value);
  }
  /** Change de jour compté : l'état de saisie de chaque jour est conservé. */
  private switchTo(key: string): void {
    this.saved.set(this.currentKey, {
      lines: this.lines(),
      reason: this.reason(),
      recountReason: this.recountReason(),
      confirming: this.confirming(),
      done: this.done(),
      frozen: this.frozen(),
    });
    const next = this.saved.get(key);
    this.recounting.set(false);
    this.lines.set(next?.lines ?? []);
    this.reason.set(next?.reason ?? '');
    this.recountReason.set(next?.recountReason ?? '');
    this.confirming.set(next?.confirming ?? false);
    this.done.set(next?.done ?? false);
    this.frozen.set(next?.frozen ?? null);
    this.error.set('');
    this.currentKey = key;
  }
  private async finish(): Promise<void> {
    if (this.saving()) return;
    const gap = this.gap();
    const reason = gap === 0 ? null : this.reason().trim();
    this.saving.set(true);
    this.error.set('');
    try {
      await submitBilletage({
        theoretical: this.reference(),
        reason,
        lines: this.sortedLines().filter((l) => l.count > 0),
        day: this.currentKey || currentDayIso(),
        recount_reason: this.needsRecountReason() ? this.recountReason().trim() : null,
        kind: this.kind(),
      });
    } catch (e) {
      console.error('billetage_submit failed', e);
      this.error.set(errorMessage(e, translate('Impossible d\'enregistrer le billetage.')));
      return;
    } finally {
      this.saving.set(false);
    }
    this.billetageStore.submitted.update((n) => n + 1);
    this.validated.emit({
      theoretical: this.reference(),
      physical: this.physical(),
      gap,
      reason,
    });
    this.frozen.set(this.reference());
    this.recounting.set(false);
    this.confirming.set(false);
    this.done.set(true);
    this.setVerified(true);
  }
  ngOnDestroy(): void {
    this.billetageStore.verified.set(false);
    this.billetageStore.target.set(null);
  }
}
