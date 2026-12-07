import { Component, EventEmitter, Input, Output, computed, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { OrderGroup } from '../../../../data/order/order.model';
import { formatGroupId } from '../../../../data/order/order.utils';
import { MoneyPipe } from '../../../../shared/pipes/money.pipe';
import { PAYMENT_METHOD_LABELS, PaymentMethod } from '../../cashier.store';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
@Component({
  selector: 'app-payment-dialog',
  standalone: true,
  imports: [CommonModule, MoneyPipe, TranslatePipe],
  templateUrl: './payment-dialog.html',
})
export class PaymentDialog {
  @Input({ required: true }) group!: OrderGroup;
  method = input<PaymentMethod>('cash');
  busy = input<boolean>(false);
  @Output() methodChange = new EventEmitter<PaymentMethod>();
  @Output() closed = new EventEmitter<void>();
  @Output() confirmed = new EventEmitter<void>();
  readonly formatGroupId = formatGroupId;
  readonly methods: { id: PaymentMethod; label: string }[] = [
    { id: 'cash', label: PAYMENT_METHOD_LABELS.cash },
  ];
  readonly step = signal<'method' | 'amount'>('method');
  readonly receivedText = signal('');
  readonly received = computed(() => Number(this.receivedText()) || 0);
  readonly change = computed(() => this.received() - this.group.totalAmount);
  readonly canConfirm = computed(() => this.receivedText() !== '' && this.change() >= 0);
  next(): void {
    this.receivedText.set('');
    this.step.set('amount');
  }
  back(): void {
    this.receivedText.set('');
    this.step.set('method');
  }
  onAmountInput(event: Event): void {
    const el = event.target as HTMLInputElement;
    const digits = el.value.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
    el.value = digits;
    this.receivedText.set(digits);
  }
  confirm(): void {
    if (this.canConfirm()) this.confirmed.emit();
  }
}
