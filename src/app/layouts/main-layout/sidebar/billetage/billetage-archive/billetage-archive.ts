import { Component, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { errorMessage } from '../../../../core/error/error-messages';
import { translate } from '../../../../core/i18n/translate';
import { BilletageRecord, listBilletages } from '../../../../data/report/billetage.api';
import { DateTimeDayPipe } from '../../../../shared/pipes/date-time-day.pipe';
import { MoneyPipe } from '../../../../shared/pipes/money.pipe';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
@Component({
  selector: 'app-billetage-archive',
  standalone: true,
  imports: [CommonModule, DateTimeDayPipe, MoneyPipe, TranslatePipe],
  templateUrl: './billetage-archive.html',
  host: { class: 'flex flex-col flex-1 min-h-0' },
})
export class BilletageArchive implements OnInit {
  records = signal<BilletageRecord[]>([]);
  loading = signal(true);
  error = signal('');
  expandedId = signal<number | null>(null);
  async ngOnInit(): Promise<void> {
    try {
      this.records.set(await listBilletages());
    } catch (e) {
      console.error('billetage_list failed', e);
      this.error.set(errorMessage(e, translate('Impossible de charger les archives.')));
    } finally {
      this.loading.set(false);
    }
  }
  toggle(id: number): void {
    this.expandedId.update((current) => (current === id ? null : id));
  }
  gapClass(gap: number): string {
    if (gap === 0) return 'text-emerald-700';
    return gap > 0 ? 'text-amber-700' : 'text-red-700';
  }
  gapLabel(gap: number): string {
    if (gap === 0) return translate('Caisse juste');
    return gap > 0 ? translate('Excédent') : translate('Manquant');
  }
}
