import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { errorMessage } from '../../../core/error/error-messages';
import { BilletageRecord, DayClose, listBilletages, listCloses } from '../../../data/report/billetage.api';
import { recordDay } from '../../../data/report/day-close.store';
import { exportReportXlsx } from '../../../data/report/report-export';
import { reportDateLabel } from '../../../data/report/report-period';
import {
  averageBasketOf,
  byCounterOf,
  clientsCountOf,
  itemsCountOf,
  revenueOf,
  timeRangeOf,
} from '../../../data/report/report.calculator';
import { listReports } from '../../../data/report/report.api';
import { ReportRecord, formatReportId } from '../../../data/report/report.model';
import { RemovedStore } from '../../../data/removed/removed.store';
import { ClockDatePipe } from '../../../shared/pipes/clock-date.pipe';
import { TimePipe } from '../../../shared/pipes/time.pipe';
import { MoneyPipe } from '../../../shared/pipes/money.pipe';
import { RemovedUserPipe } from '../../../shared/pipes/removed-name.pipe';
import { TranslatePipe } from '../../../shared/pipes/translate.pipe';
import { translate } from '../../../core/i18n/translate';
interface ReportRow {
  record: ReportRecord;
  idLabel: string;
  revenue: number;
  transactions: number;
  averageBasket: number;
  items: number;
  counters: string;
  timeRange: string;
}
interface CountRow {
  record: BilletageRecord;
  dayLabel: string;
  kindLabel: string;
  reportLabel: string;
  afterCloseTotal: number | null;
}
interface Notice {
  message: string;
  error: boolean;
}
function gapClass(gap: number): string {
  if (gap === 0) return 'text-emerald-700';
  return gap > 0 ? 'text-amber-700' : 'text-red-700';
}
const NOTICE_DURATION_MS = 3000;
const COPIED_DURATION_MS = 1500;
function toRow(record: ReportRecord): ReportRow {
  const orders = record.payload.orders;
  return {
    record,
    idLabel: formatReportId(record.id),
    revenue: revenueOf(orders),
    transactions: clientsCountOf(orders),
    averageBasket: averageBasketOf(orders),
    items: itemsCountOf(orders),
    counters: byCounterOf(orders)
      .map((counter) => counter.username)
      .join(', '),
    timeRange: timeRangeOf(orders),
  };
}
@Component({
  selector: 'app-admin-reports',
  standalone: true,
  imports: [CommonModule, ClockDatePipe, TimePipe, MoneyPipe, TranslatePipe, RemovedUserPipe],
  templateUrl: './reports.page.html',
})
export class ReportsPage implements OnInit, OnDestroy {
  private readonly removed = inject(RemovedStore);
  readonly reports = signal<ReportRecord[]>([]);
  readonly loading = signal(true);
  readonly loadError = signal('');
  readonly expandedId = signal<number | null>(null);
  readonly copiedId = signal<number | null>(null);
  readonly downloadingId = signal<number | null>(null);
  readonly notice = signal<Notice | null>(null);
  readonly rows = computed<ReportRow[]>(() => this.reports().map(toRow));
  private readonly billetages = signal<BilletageRecord[]>([]);
  private readonly closes = signal<DayClose[]>([]);
  readonly countRows = computed<CountRow[]>(() =>
    this.billetages().map((record) => {
      const day = recordDay(record);
      const close = record.closed_at ? this.closes().find((c) => c.day === day) : undefined;
      return {
        record,
        dayLabel: reportDateLabel('jour', day, { start: day, end: day }),
        kindLabel: record.kind === 'recount' ? translate('Recomptage') : record.kind === 'after_close' ? translate('Après clôture') : translate('Comptage'),
        reportLabel: record.report_id === null ? '' : formatReportId(record.report_id),
        afterCloseTotal: close && close.after_close.length > 0 ? close.after_close_total : null,
      };
    }),
  );
  readonly gapClass = gapClass;
  private copiedTimer?: ReturnType<typeof setTimeout>;
  private noticeTimer?: ReturnType<typeof setTimeout>;
  ngOnInit(): void {
    void this.load();
  }
  ngOnDestroy(): void {
    clearTimeout(this.copiedTimer);
    clearTimeout(this.noticeTimer);
  }
  async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set('');
    try {
      this.reports.set(await listReports());
      await this.loadCounts();
    } catch (e) {
      console.error('list reports failed', e);
      this.loadError.set(errorMessage(e, translate('Impossible de charger les rapports.')));
    } finally {
      this.loading.set(false);
    }
  }
  private async loadCounts(): Promise<void> {
    try {
      const [records, closes] = await Promise.all([listBilletages(), listCloses()]);
      this.billetages.set(records);
      this.closes.set(closes);
    } catch (e) {
      console.error('load billetages failed', e);
    }
  }
  toggle(id: number): void {
    this.expandedId.update((current) => (current === id ? null : id));
  }
  isExpanded(id: number): boolean {
    return this.expandedId() === id;
  }
  async copyId(record: ReportRecord): Promise<void> {
    try {
      await navigator.clipboard.writeText(formatReportId(record.id));
      this.copiedId.set(record.id);
      clearTimeout(this.copiedTimer);
      this.copiedTimer = setTimeout(() => this.copiedId.set(null), COPIED_DURATION_MS);
    } catch (e) {
      console.error('copy report id failed', e);
      this.showNotice(translate('Impossible de copier l\'identifiant.'), true);
    }
  }
  async download(record: ReportRecord): Promise<void> {
    if (this.downloadingId() !== null) return;
    this.downloadingId.set(record.id);
    try {
      const result = await exportReportXlsx(record.payload, (username) => this.removed.markUser(username));
      if (result === 'saved') {
        this.showNotice(translate('Rapport téléchargé.'), false);
      } else if (result === 'dialog_failed') {
        this.showNotice(translate('Échec du téléchargement : impossible d\'ouvrir la boîte de dialogue.'), true);
      } else if (result === 'save_failed') {
        this.showNotice(translate('Échec de l\'enregistrement du fichier Excel.'), true);
      }
    } catch (e) {
      console.error('download report failed', e);
      this.showNotice(translate('Échec du téléchargement du rapport.'), true);
    } finally {
      this.downloadingId.set(null);
    }
  }
  private showNotice(message: string, error: boolean): void {
    this.notice.set({ message, error });
    clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => this.notice.set(null), NOTICE_DURATION_MS);
  }
}
