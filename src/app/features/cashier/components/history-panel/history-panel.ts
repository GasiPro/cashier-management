import { Component, EventEmitter, Output, inject, input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { OrderGroup } from '../../../../data/order/order.model';
import {
  formatGroupId,
  formatPaidTime,
  getGroupItemsSummary,
  getGroupObservations,
  groupHasDiscount,
  groupHasIncrease,
} from '../../../../data/order/order.utils';
import { DayCloseStore } from '../../../../data/report/day-close.store';
import { HistoriqueDayGroup } from '../../cashier.store';
import { MoneyPipe } from '../../../../shared/pipes/money.pipe';
import { RemovedUserPipe } from '../../../../shared/pipes/removed-name.pipe';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
@Component({
  selector: 'app-history-panel',
  standalone: true,
  imports: [CommonModule, MoneyPipe, TranslatePipe, RemovedUserPipe],
  templateUrl: './history-panel.html',
})
export class HistoryPanel {
  groups = input.required<OrderGroup[]>();
  usernames = input.required<string[]>();
  selectedUser = input.required<string>();
  allCounters = input.required<string>();
  totalAmount = input.required<number>();
  groupsByDay = input.required<HistoriqueDayGroup[]>();
  hasPaidGroups = input.required<boolean>();
  @Output() closed = new EventEmitter<void>();
  @Output() userFilterChange = new EventEmitter<string>();
  @Output() groupOpened = new EventEmitter<OrderGroup>();
  readonly dayCloses = inject(DayCloseStore);
  readonly formatGroupId = formatGroupId;
  readonly formatPaidTime = formatPaidTime;
  readonly getGroupItemsSummary = getGroupItemsSummary;
  readonly getGroupObservations = getGroupObservations;
  readonly groupHasDiscount = groupHasDiscount;
  readonly groupHasIncrease = groupHasIncrease;
  historiqueItemCount(group: OrderGroup): number {
    return group.lines.reduce((sum, l) => sum + l.quantity, 0);
  }
}
