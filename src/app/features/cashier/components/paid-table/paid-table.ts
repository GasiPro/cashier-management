import { Component, EventEmitter, Output, inject, input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { OrderGroup } from '../../../../data/order/order.model';
import {
  formatGroupId,
  formatPaidLabel,
  getGroupItemsSummary,
  groupHasDiscount,
  groupHasIncrease,
} from '../../../../data/order/order.utils';
import { DayCloseStore } from '../../../../data/report/day-close.store';
import { MoneyPipe } from '../../../../shared/pipes/money.pipe';
import { RemovedUserPipe } from '../../../../shared/pipes/removed-name.pipe';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
@Component({
  selector: 'app-paid-table',
  standalone: true,
  imports: [CommonModule, MoneyPipe, TranslatePipe, RemovedUserPipe],
  templateUrl: './paid-table.html',
  host: { class: 'block' },
})
export class PaidTable {
  groups = input.required<OrderGroup[]>();
  totalCount = input.required<number>();
  @Output() opened = new EventEmitter<OrderGroup>();
  readonly dayCloses = inject(DayCloseStore);
  readonly formatGroupId = formatGroupId;
  readonly formatPaidLabel = formatPaidLabel;
  readonly getGroupItemsSummary = getGroupItemsSummary;
  readonly groupHasDiscount = groupHasDiscount;
  readonly groupHasIncrease = groupHasIncrease;
}
