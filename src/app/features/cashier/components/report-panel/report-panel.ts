import { Component, EventEmitter, OnDestroy, Output, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { currentDayIso } from '../../../../core/display/datetime-settings';
import { CommonModule } from '@angular/common';
import { OrderLine } from '../../../../data/order/order.model';
import { ReportExportInput, exportReportXlsx } from '../../../../data/report/report-export';
import { CurrencyStore } from '../../../../data/pricing/currency.store';
import { RemovedStore } from '../../../../data/removed/removed.store';
import { BilletageRecord, listBilletages, listVerifiedDays } from '../../../../data/report/billetage.api';
import { BilletageStore } from '../../../../data/report/billetage.store';
import { DayCloseStore, afterCloseCounted } from '../../../../data/report/day-close.store';
import { listReports, submitReport } from '../../../../data/report/report.api';
import { exportedKeys, orderKey, paidOrdersOfDay, unexportedPastDays } from '../../../../data/report/report-archive';
import {
  Period,
  comparisonLabel,
  currentPeriodLabel,
  mondayOfIsoWeek,
  periodBounds,
  previousPeriodBounds,
  previousPeriodLabel,
  reportDateLabel,
  reportDefaultFileName,
  reportTitle,
  toIsoWeekValue,
} from '../../../../data/report/report-period';
import * as reportCalc from '../../../../data/report/report.calculator';
import { formatIsoDate, parseIsoDate } from '../../../../shared/utils/date';
import { MoneyPipe } from '../../../../shared/pipes/money.pipe';
import { RemovedUserPipe } from '../../../../shared/pipes/removed-name.pipe';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { translate } from '../../../../core/i18n/translate';
import { errorMessage } from '../../../../core/error/error-messages';
@Component({
  selector: 'app-report-panel',
  standalone: true,
  imports: [CommonModule, MoneyPipe, TranslatePipe, RemovedUserPipe],
  templateUrl: './report-panel.html',
})
export class ReportPanel implements OnDestroy {
  private readonly currencyStore = inject(CurrencyStore);
  private readonly removed = inject(RemovedStore);
  private readonly billetageStore = inject(BilletageStore);
  private readonly closeStore = inject(DayCloseStore);
  private readonly records = signal<BilletageRecord[]>([]);
  private readonly exportedIds = signal<Set<string>>(new Set());
  private readonly verifiedDays = signal<Set<string>>(new Set());
  private readonly archiveLoaded = signal(false);
  archiveMode = signal(false);
  archiveDay = signal<string | null>(null);
  /** Jour clôturé : un rapport ne contient plus que les ventes après clôture, comptées à part. */
  private readonly close = computed(() =>
    this.rapportPeriod() === 'jour' ? this.closeStore.closeOf(this.rapportSelectedDate()) : undefined,
  );
  readonly afterCloseView = computed(() => (this.close()?.pending_total ?? 0) > 0);
  readonly closedIdle = computed(() => !!this.close() && !this.afterCloseView());
  readonly verified = computed(() => {
    const close = this.close();
    if (close && this.afterCloseView()) return afterCloseCounted(this.records(), close);
    const day = this.rapportPeriod() === 'jour' ? this.rapportSelectedDate() : currentDayIso();
    return this.verifiedDays().has(day);
  });
  paidOrders = input.required<OrderLine[]>();
  pendingCount = input<number>(0);
  @Output() closed = new EventEmitter<void>();
  @Output() notify = new EventEmitter<string>();
  constructor() {
    effect(() => {
      this.billetageStore.submitted();
      this.paidOrders();
      untracked(() => void this.loadArchiveData());
    });
  }
  ngOnDestroy(): void {
    this.billetageStore.target.set(null);
  }
  private async loadArchiveData(): Promise<void> {
    try {
      const [reports, verified, records] = await Promise.all([
        listReports(),
        listVerifiedDays(),
        listBilletages(),
      ]);
      this.exportedIds.set(exportedKeys(reports));
      this.verifiedDays.set(new Set(verified));
      this.records.set(records);
      this.archiveLoaded.set(true);
    } catch (e) {
      console.error('load archive data failed', e);
    }
  }
  openArchive(): void {
    this.archiveMode.set(true);
    this.archiveDay.set(null);
    this.showRapportDatePicker.set(false);
    this.billetageStore.target.set(null);
    void this.loadArchiveData();
  }
  openArchiveDay(entry: { day: string; revenue: number; verified: boolean }): void {
    this.rapportPeriod.set('jour');
    this.rapportSelectedDate.set(entry.day);
    this.archiveDay.set(entry.day);
    this.billetageStore.target.set(
      entry.verified ? null : { day: entry.day, theoretical: entry.revenue },
    );
  }
  backToToday(): void {
    this.archiveMode.set(false);
    this.archiveDay.set(null);
    this.billetageStore.target.set(null);
    this.rapportPeriod.set('jour');
    this.rapportSelectedDate.set(currentDayIso());
    this.showRapportDatePicker.set(false);
  }
  exportingRapport = signal(false);
  rapportPeriod = signal<Period>('jour');
  rapportSelectedDate = signal<string>(currentDayIso());
  showRapportDatePicker = signal(false);
  private rapportPeriodBounds = computed(() =>
    periodBounds(this.rapportSelectedDate(), this.rapportPeriod()),
  );
  private rapportPaidOrders = computed(() => {
    const orders = reportCalc.paidOrdersInPeriod(this.paidOrders(), this.rapportPeriodBounds());
    return this.archiveDay() || this.afterCloseView() ? orders.filter((o) => !this.exportedIds().has(orderKey(o))) : orders;
  });
  readonly archiveEntries = computed(() => {
    if (!this.archiveLoaded()) return [];
    return [...unexportedPastDays(this.paidOrders(), this.exportedIds()).entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([day, orders]) => {
        const close = this.closeStore.closeOf(day);
        return {
          day,
          label: reportDateLabel('jour', day, { start: day, end: day }),
          count: reportCalc.clientsCountOf(orders),
          revenue: close ? close.pending_total : reportCalc.revenueOf(paidOrdersOfDay(this.paidOrders(), day)),
          verified: close ? afterCloseCounted(this.records(), close) : this.verifiedDays().has(day),
          afterClose: !!close,
        };
      });
  });
  rapportGroupsByUsername = computed(() => reportCalc.sectionsByCounterOf(this.rapportPaidOrders()));
  rapportByCounter = computed(() => reportCalc.byCounterOf(this.rapportPaidOrders()));
  rapportAverageBasket = computed(() => reportCalc.averageBasketOf(this.rapportPaidOrders()));
  rapportItemsCount = computed(() => reportCalc.itemsCountOf(this.rapportPaidOrders()));
  rapportTopServices = computed(() =>
    reportCalc.topServicesOf(reportCalc.buildCategoryGroups(this.rapportPaidOrders()), 5),
  );
  rapportAdjustmentsSummary = computed(() =>
    reportCalc.adjustmentsSummaryOf(this.rapportPaidOrders()),
  );
  rapportRevenue = computed(() => reportCalc.revenueOf(this.rapportPaidOrders()));
  rapportClientsCount = computed(() => reportCalc.clientsCountOf(this.rapportPaidOrders()));
  rapportTimeRange = computed(() => reportCalc.timeRangeOf(this.rapportPaidOrders()));
  rapportRevenueTrend = computed(() =>
    reportCalc.computeRevenueTrend(
      this.rapportRevenue(),
      reportCalc.revenueForPeriod(
        this.paidOrders(),
        previousPeriodBounds(this.rapportSelectedDate(), this.rapportPeriod()),
      ),
    ),
  );
  rapportDateLabel = computed(() =>
    reportDateLabel(
      this.rapportPeriod(),
      this.rapportSelectedDate(),
      reportCalc.ordersDateBounds(this.rapportPaidOrders(), this.rapportPeriodBounds()),
    ),
  );
  rapportCurrentPeriodLabel = computed(() => currentPeriodLabel(this.rapportPeriod()));
  rapportPreviousPeriodLabel = computed(() => previousPeriodLabel(this.rapportPeriod()));
  rapportComparisonLabel = computed(() => comparisonLabel(this.rapportPeriod()));
  rapportWeekInputValue = computed(() =>
    toIsoWeekValue(parseIsoDate(this.rapportPeriodBounds().start)),
  );
  rapportMonthInputValue = computed(() => {
    const anchor = parseIsoDate(this.rapportSelectedDate());
    return `${anchor.getFullYear()}-${String(anchor.getMonth() + 1).padStart(2, '0')}`;
  });
  rapportYearInputValue = computed(() => parseIsoDate(this.rapportSelectedDate()).getFullYear());
  rapportLineShare(line: reportCalc.CategoryLine): number {
    return reportCalc.lineShare(line.total, this.rapportRevenue());
  }
  setRapportPeriod(period: Period): void {
    if (this.rapportPeriod() === period) return;
    this.rapportPeriod.set(period);
    this.showRapportDatePicker.set(false);
  }
  setRapportCurrentPeriod(): void {
    this.rapportSelectedDate.set(currentDayIso());
    this.showRapportDatePicker.set(false);
  }
  setRapportPreviousPeriod(): void {
    const todayIso = currentDayIso();
    const previous = previousPeriodBounds(todayIso, this.rapportPeriod());
    this.rapportSelectedDate.set(previous.start);
    this.showRapportDatePicker.set(false);
  }
  isRapportCurrentPeriod(): boolean {
    const todayIso = currentDayIso();
    const bounds = this.rapportPeriodBounds();
    return todayIso >= bounds.start && todayIso <= bounds.end;
  }
  isRapportPreviousPeriod(): boolean {
    const todayIso = currentDayIso();
    const previous = previousPeriodBounds(todayIso, this.rapportPeriod());
    const anchor = this.rapportSelectedDate();
    return anchor >= previous.start && anchor <= previous.end;
  }
  isRapportCustomPeriod(): boolean {
    return !this.isRapportCurrentPeriod() && !this.isRapportPreviousPeriod();
  }
  toggleRapportDatePicker(): void {
    if (this.archiveMode()) return;
    this.showRapportDatePicker.update((v) => !v);
  }
  onRapportDateChange(value: string): void {
    if (!value) return;
    this.rapportSelectedDate.set(value);
    this.showRapportDatePicker.set(false);
  }
  onRapportWeekChange(value: string): void {
    const match = /^(\d{4})-W(\d{2})$/.exec(value);
    if (!match) return;
    const year = Number(match[1]);
    const week = Number(match[2]);
    const monday = mondayOfIsoWeek(year, week);
    this.rapportSelectedDate.set(formatIsoDate(monday));
    this.showRapportDatePicker.set(false);
  }
  onRapportMonthChange(value: string): void {
    const match = /^(\d{4})-(\d{2})$/.exec(value);
    if (!match) return;
    const year = Number(match[1]);
    const month = Number(match[2]);
    if (month < 1 || month > 12) return;
    this.rapportSelectedDate.set(`${year}-${String(month).padStart(2, '0')}-01`);
    this.showRapportDatePicker.set(false);
  }
  onRapportYearChange(value: string): void {
    const year = Number(value);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) return;
    this.rapportSelectedDate.set(`${year}-01-01`);
    this.showRapportDatePicker.set(false);
  }
  async exportRapportXlsx(): Promise<void> {
    if (!this.verified() || this.closedIdle()) return;
    this.exportingRapport.set(true);
    try {
      const period = this.rapportPeriod();
      const input: ReportExportInput = {
        title: reportTitle(period),
        dateLabel: this.rapportDateLabel(),
        currency: this.currencyStore.code(),
        orders: this.rapportPaidOrders(),
        trend: this.rapportRevenueTrend(),
        comparisonLabel: this.rapportComparisonLabel(),
        timeRange: period === 'jour' ? this.rapportTimeRange() : undefined,
        period,
        day: period === 'jour' ? this.rapportSelectedDate() : undefined,
        afterClose: this.afterCloseView() ? true : undefined,
        defaultFileName: reportDefaultFileName(
          period,
          this.rapportSelectedDate(),
          this.rapportPeriodBounds(),
        ),
      };
      const result = await exportReportXlsx(input, (username) => this.removed.markUser(username));
      if (result === 'saved') {
        this.notify.emit(translate('Rapport exporté avec succès !'));
        const failure = await this.sendToAdmin(input);
        if (failure === null) {
          await this.closeStore.refresh();
          await this.loadArchiveData();
          if (this.archiveDay() && this.rapportPaidOrders().length === 0) this.openArchive();
        } else {
          this.notify.emit(failure);
        }
      } else if (result === 'dialog_failed') {
        this.notify.emit(translate('Échec de l\'export : impossible d\'ouvrir la boîte de dialogue.'));
      } else if (result === 'save_failed') {
        this.notify.emit(translate('Échec de l\'enregistrement du fichier Excel.'));
      }
    } catch (e) {
      console.error('export rapport failed', e);
      this.notify.emit(translate('Échec de l\'export du rapport.'));
    } finally {
      this.exportingRapport.set(false);
    }
  }
  private async sendToAdmin(input: ReportExportInput): Promise<string | null> {
    try {
      await submitReport(input);
      return null;
    } catch (e) {
      console.error('submit report failed', e);
      return errorMessage(e, translate('Échec de l\'envoi du rapport à l\'administrateur.'));
    }
  }
}
