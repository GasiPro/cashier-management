import { Component, OnDestroy, signal, computed, effect, inject, untracked } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { errorMessage } from '../../../core/error/error-messages';
import * as orderApi from '../../../data/order/order.api';
import { OrderStore } from '../../../data/order/order.store';
import { DayCloseStore, afterCloseCounted } from '../../../data/report/day-close.store';
import { BilletageRecord, listBilletages, listVerifiedDays } from '../../../data/report/billetage.api';
import { BilletageStore } from '../../../data/report/billetage.store';
import { listReports } from '../../../data/report/report.api';
import { timeRangeOf } from '../../../data/report/report.calculator';
import { exportedKeys, orderKey } from '../../../data/report/report-archive';
import { OrderGroup, OrderLine } from '../../../data/order/order.model';
import { buildGroups, formatGroupId, getGroupItemsSummary } from '../../../data/order/order.utils';
import { stockShortfallMessage } from '../../../data/stock/stock.model';
import { dayOfIso, localeDate, localeTime, msUntilNextDay, startOfTodayMs } from '../../../core/display/datetime-settings';
import { MoneyPipe } from '../../../shared/pipes/money.pipe';
import { RemovedUserPipe } from '../../../shared/pipes/removed-name.pipe';
import { TranslatePipe } from '../../../shared/pipes/translate.pipe';
import { translate } from '../../../core/i18n/translate';
type StatusFilter = 'all' | OrderLine['status'];
type SortKey = 'date-desc' | 'date-asc' | 'amount-desc' | 'amount-asc';
@Component({
  selector: 'app-admin-orders',
  standalone: true,
  imports: [CommonModule, FormsModule, MoneyPipe, TranslatePipe, RemovedUserPipe],
  templateUrl: './orders.page.html'
})
export class OrdersPage implements OnDestroy {
  private readonly orderStore = inject(OrderStore);
  readonly dayCloses = inject(DayCloseStore);
  readonly wsConnected = this.orderStore.wsConnected;
  orderStatusMessage = signal('');
  orderStatusIsError = signal(false);
  private setOrderStatus(message: string, isError: boolean): void {
    this.orderStatusMessage.set(message);
    this.orderStatusIsError.set(isError);
  }
  markingPaidGroupId = signal<number | null>(null);
  async markGroupAsPaid(group: OrderGroup): Promise<void> {
    if (this.markingPaidGroupId() !== null) return;
    this.markingPaidGroupId.set(group.groupId);
    this.setOrderStatus('', false);
    try {
      const shortfalls = await orderApi.markGroupPaid(group.groupId);
      await this.orderStore.resync();
      const paid = translate('Commande {formatGroupId} encaissée.', { formatGroupId: this.formatGroupId(group.groupId) });
      this.setOrderStatus([paid, ...shortfalls.map(stockShortfallMessage)].join(' '), shortfalls.length > 0);
    } catch (e) {
      console.error('group_mark_paid failed', e);
      this.setOrderStatus(errorMessage(e, translate('Échec de l\'encaissement de la commande. Réessayez.')), true);
    } finally {
      this.markingPaidGroupId.set(null);
    }
  }
  private readonly todayStart = signal(startOfTodayMs());
  private midnightTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly billetages = inject(BilletageStore);
  private readonly records = signal<BilletageRecord[]>([]);
  private readonly exportedIds = signal<Set<string>>(new Set());
  private readonly verifiedDays = signal<Set<string>>(new Set());
  constructor() {
    this.scheduleMidnight();
    effect(() => {
      this.orderStore.orders();
      this.billetages.submitted();
      untracked(() => void this.loadVerification());
    });
  }
  private async loadVerification(): Promise<void> {
    try {
      const [reports, verified, records] = await Promise.all([
        listReports(),
        listVerifiedDays(),
        listBilletages(),
      ]);
      this.exportedIds.set(exportedKeys(reports));
      this.verifiedDays.set(new Set(verified));
      this.records.set(records);
    } catch (e) {
      console.error('load order verification failed', e);
    }
  }
  isVerified(group: OrderGroup): boolean {
    if (group.lines.every((line) => this.exportedIds().has(orderKey(line)))) return true;
    const day = group.paidAt ? dayOfIso(group.paidAt) : '';
    const close = this.dayCloses.closeOf(day);
    if (close && this.dayCloses.isGroupAfterClose(group)) return afterCloseCounted(this.records(), close);
    return this.verifiedDays().has(day);
  }
  ngOnDestroy(): void {
    if (this.midnightTimer) clearTimeout(this.midnightTimer);
  }
  private scheduleMidnight(): void {
    this.midnightTimer = setTimeout(() => {
      this.todayStart.set(startOfTodayMs());
      this.scheduleMidnight();
    }, Math.min(msUntilNextDay() + 1000, 3_600_000));
  }
  showArchive = signal(false);
  toggleArchive(): void {
    this.showArchive.update((value) => !value);
    this.expandedGroupId.set(null);
    this.confirmingRejectGroupId.set(null);
    this.resetFilters();
  }
  referenceTime(group: OrderGroup): string {
    return group.status === 'PAYE' && group.paidAt ? group.paidAt : group.createdAt;
  }
  private isArchived(group: OrderGroup): boolean {
    return (
      group.status !== 'EN_ATTENTE' &&
      new Date(this.referenceTime(group)).getTime() < this.todayStart()
    );
  }
  private readonly allGroups = computed<OrderGroup[]>(() => buildGroups(this.orderStore.orders()));
  readonly archiveCount = computed(() => this.allGroups().filter((g) => this.isArchived(g)).length);
  readonly groups = computed<OrderGroup[]>(() => {
    const archive = this.showArchive();
    return this.allGroups().filter((g) => this.isArchived(g) === archive);
  });
  readonly totalCount = computed(() => this.groups().length);
  readonly paidCount = computed(() => this.groups().filter((g) => g.status === 'PAYE').length);
  readonly pendingCount = computed(() => this.groups().filter((g) => g.status === 'EN_ATTENTE').length);
  readonly rejectedCount = computed(() => this.groups().filter((g) => g.status === 'REJETEE').length);
  readonly totalRevenue = computed(() =>
    this.groups()
      .filter((g) => g.status === 'PAYE')
      .reduce((sum, g) => sum + g.totalAmount, 0),
  );
  readonly timeRange = computed(() => timeRangeOf(this.groups().flatMap((g) => g.lines)));
  statusFilter = signal<StatusFilter>('all');
  searchTerm = signal('');
  sortKey = signal<SortKey>('date-desc');
  setStatusFilter(status: StatusFilter): void {
    this.statusFilter.set(status);
  }
  isStatusFilterActive(status: StatusFilter): boolean {
    return this.statusFilter() === status;
  }
  readonly filtersActive = computed(
    () => this.statusFilter() !== 'all' || this.searchTerm().trim().length > 0,
  );
  resetFilters(): void {
    this.statusFilter.set('all');
    this.searchTerm.set('');
  }
  readonly filteredGroups = computed<OrderGroup[]>(() => {
    const status = this.statusFilter();
    const term = this.searchTerm().trim().toLowerCase();
    const sort = this.sortKey();
    const list = this.groups().filter((group) => {
      if (status !== 'all' && group.status !== status) return false;
      if (term) {
        const idMatch = this.formatGroupId(group.groupId).toLowerCase().includes(term);
        const counterMatch = group.counterUsername.toLowerCase().includes(term);
        const lineMatch = group.lines.some((l) => l.service_type.toLowerCase().includes(term));
        if (!idMatch && !counterMatch && !lineMatch) return false;
      }
      return true;
    });
    return [...list].sort((a, b) => {
      switch (sort) {
        case 'date-asc':
          return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        case 'amount-desc':
          return b.totalAmount - a.totalAmount;
        case 'amount-asc':
          return a.totalAmount - b.totalAmount;
        case 'date-desc':
        default:
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      }
    });
  });
  expandedGroupId = signal<number | null>(null);
  toggleExpand(group: OrderGroup): void {
    this.expandedGroupId.set(this.expandedGroupId() === group.groupId ? null : group.groupId);
  }
  isExpanded(group: OrderGroup): boolean {
    return this.expandedGroupId() === group.groupId;
  }
  readonly formatGroupId = formatGroupId;
  statusLabel(status: OrderLine['status']): string {
    switch (status) {
      case 'PAYE':
        return translate('Payée');
      case 'REJETEE':
        return translate('Refusée');
      case 'EN_ATTENTE':
      default:
        return translate('En attente');
    }
  }
  statusBadgeClass(status: OrderLine['status']): string {
    const base = 'inline-flex items-center text-[10px] font-semibold uppercase tracking-wide' +
      ' border rounded-full px-1.5 py-0.5 flex-shrink-0';
    switch (status) {
      case 'PAYE':
        return `${base} text-emerald-700 bg-emerald-50 border-emerald-200`;
      case 'REJETEE':
        return `${base} text-red-700 bg-red-50 border-red-200`;
      case 'EN_ATTENTE':
      default:
        return `${base} text-amber-700 bg-amber-50 border-amber-200`;
    }
  }
  readonly getGroupItemsSummary = getGroupItemsSummary;
  formatDateTime(iso: string): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    return localeDate(date, {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  formatTime(iso: string): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    return localeTime(date);
  }
  confirmingRejectGroupId = signal<number | null>(null);
  rejectReason = signal('');
  rejectingGroup = signal(false);
  rejectGroupError = signal('');
  requestRejectGroup(group: OrderGroup): void {
    this.expandedGroupId.set(group.groupId);
    this.confirmingRejectGroupId.set(group.groupId);
    this.rejectReason.set('');
    this.rejectGroupError.set('');
    setTimeout(() => {
      document.getElementById(`order-reject-confirm-btn-${group.groupId}`)?.focus();
    });
  }
  cancelRejectGroup(): void {
    const groupId = this.confirmingRejectGroupId();
    this.confirmingRejectGroupId.set(null);
    this.rejectGroupError.set('');
    if (groupId !== null) {
      document.getElementById(`order-reject-btn-${groupId}`)?.focus();
    }
  }
  async confirmRejectGroup(group: OrderGroup): Promise<void> {
    if (this.rejectingGroup()) return;
    this.rejectingGroup.set(true);
    this.rejectGroupError.set('');
    this.setOrderStatus('', false);
    try {
      await orderApi.rejectGroup(
        group.groupId,
        this.rejectReason().trim() ? this.rejectReason().trim() : null,
      );
      await this.orderStore.resync();
      this.confirmingRejectGroupId.set(null);
      this.setOrderStatus(translate('Commande {formatGroupId} refusée.', { formatGroupId: this.formatGroupId(group.groupId) }), false);
      document.getElementById(`order-toggle-btn-${group.groupId}`)?.focus();
    } catch (e) {
      console.error('reject_group failed', e);
      const message = errorMessage(e, translate('Échec du refus de la commande. Réessayez.'));
      this.rejectGroupError.set(message);
    } finally {
      this.rejectingGroup.set(false);
    }
  }
}
