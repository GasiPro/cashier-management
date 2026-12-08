import { Component, OnDestroy, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { CommonModule } from '@angular/common';
import { DenominationStore } from '../../../../data/pricing/denomination.store';
import { submitBilletage } from '../../../../data/report/billetage.api';
import { BilletageStore } from '../../../../data/report/billetage.store';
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
  lines = signal<BilletageLine[]>([]);
  reason = signal('');
  confirming = signal(false);
  done = signal(false);
  saving = signal(false);
  error = signal('');
  /** CT figée au moment de la validation, pour que l'écart affiché ne change plus. */
  private frozen = signal<number | null>(null);
  readonly available = computed(() => [...this.denominations.values()].sort((a, b) => b - a));
  readonly sortedLines = computed(() => [...this.lines()].sort((a, b) => b.value - a.value));
  readonly reference = computed(() => this.frozen() ?? this.theoretical());
  readonly physical = computed(() => this.lines().reduce((sum, l) => sum + l.value * l.count, 0));
  readonly gap = computed(() => this.physical() - this.reference());
  readonly canConfirm = computed(() => this.gap() === 0 || this.reason().trim().length > 0);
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
      const theoretical = this.theoretical();
      untracked(() => {
        if (this.done() && theoretical !== this.frozen()) this.invalidate();
      });
    });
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
    this.confirming.set(false);
    this.done.set(false);
    this.frozen.set(null);
    this.error.set('');
    this.billetageStore.verified.set(false);
  }
  validate(): void {
    if (this.done()) return;
    if (this.gap() === 0) {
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
    this.billetageStore.verified.set(false);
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
      });
    } catch (e) {
      console.error('billetage_submit failed', e);
      this.error.set(errorMessage(e, translate('Impossible d\'enregistrer le billetage.')));
      return;
    } finally {
      this.saving.set(false);
    }
    this.validated.emit({
      theoretical: this.reference(),
      physical: this.physical(),
      gap,
      reason,
    });
    this.frozen.set(this.reference());
    this.confirming.set(false);
    this.done.set(true);
    this.billetageStore.verified.set(true);
  }
  ngOnDestroy(): void {
    this.billetageStore.verified.set(false);
  }
}
