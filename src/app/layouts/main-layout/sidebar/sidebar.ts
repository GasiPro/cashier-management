import { Component, EventEmitter, Output, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';
import { SessionStore } from '../../../core/auth/session.store';
import { OrderStore } from '../../../data/order/order.store';
import { DenominationStore } from '../../../data/pricing/denomination.store';
import { Billetage, BilletageResult } from './billetage/billetage';
import { BilletageArchive } from './billetage/billetage-archive/billetage-archive';
import { TranslatePipe } from '../../../shared/pipes/translate.pipe';
export type ToolSlot = 'A' | 'B' | 'C';
const SETTINGS_ROUTE = '/reglages';
const SLOT_POSITION_CLASS: Record<ToolSlot, string> = {
  A: 'fixed bottom-17 left-20',
  B: 'fixed bottom-17 left-105',
  C: 'fixed bottom-17 left-190',
};
@Component({
  selector: 'app-left-sidebar',
  standalone: true,
  imports: [CommonModule, Billetage, BilletageArchive, TranslatePipe],
  templateUrl: './sidebar.html',
})
export class LeftSidebar {
  @Output() calculatriceClick = new EventEmitter<void>();
  @Output() memoClick = new EventEmitter<void>();
  @Output() billetageValidated = new EventEmitter<BilletageResult>();
  readonly theoreticalCash = computed(() =>
    this.session.role() === 'caissier' ? this.orders.todaysRevenue() : null,
  );
  private currentUrl = signal('');
  calculatriceSlot = signal<ToolSlot | null>(null);
  display = signal('0');
  memoSlot = signal<ToolSlot | null>(null);
  memoText = signal('');
  billetageSlot = signal<ToolSlot | null>(null);
  archiveOpen = signal(false);
  private storedValue: number | null = null;
  private pendingOperator: string | null = null;
  private waitingForOperand = false;
  private lastExpression = '';
  constructor(
    private router: Router,
    private denominations: DenominationStore,
    private session: SessionStore,
    private orders: OrderStore,
  ) {
    this.currentUrl.set(this.router.url);
    this.router.events
      .pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd))
      .subscribe((e) => this.currentUrl.set(e.urlAfterRedirects));
  }
  isSettingsActive(): boolean {
    return this.currentUrl().startsWith(SETTINGS_ROUTE);
  }
  iconButtonClass(active: boolean): string {
    return active
      ? 'bg-[#EFF4FA] text-[#1E3A5F]'
      : 'text-gray-400 hover:bg-gray-50 hover:text-gray-600';
  }
  openCalculatrice(): void {
    if (this.calculatriceSlot() !== null) {
      this.calculatriceSlot.set(null);
    } else {
      this.calculatriceSlot.set(this.assignSlot());
    }
    this.calculatriceClick.emit();
  }
  closeCalculatrice(): void {
    this.calculatriceSlot.set(null);
  }
  calculatricePanelClass(): string {
    const position = SLOT_POSITION_CLASS[this.calculatriceSlot() ?? 'A'];
    return `${position} z-10 w-80 h-96 rounded-xl border border-gray-200 bg-white shadow-2xl overflow-hidden flex flex-col`;
  }
  openMemo(): void {
    if (this.memoSlot() !== null) {
      this.memoSlot.set(null);
    } else {
      this.memoSlot.set(this.assignSlot());
    }
    this.memoClick.emit();
  }
  closeMemo(): void {
    this.memoSlot.set(null);
  }
  memoPanelClass(): string {
    const position = SLOT_POSITION_CLASS[this.memoSlot() ?? 'A'];
    return `${position} z-10 w-80 h-96 rounded-xl border border-gray-200 bg-white shadow-2xl overflow-hidden flex flex-col`;
  }
  openBilletage(): void {
    if (this.billetageSlot() !== null) {
      this.closeBilletage();
    } else {
      this.billetageSlot.set(this.assignSlot());
      void this.denominations.load();
    }
  }
  closeBilletage(): void {
    this.billetageSlot.set(null);
    this.archiveOpen.set(false);
  }
  toggleArchive(): void {
    this.archiveOpen.update((open) => !open);
  }
  billetagePanelClass(): string {
    const slot = this.billetageSlot();
    const position = SLOT_POSITION_CLASS[slot ?? 'A'];
    return `${position} z-10 w-80 h-[36rem] max-h-[calc(100vh-8rem)] rounded-xl border border-gray-200 bg-white shadow-2xl overflow-hidden flex-col ${slot === null ? 'hidden' : 'flex'}`;
  }
  memoTextChanged(event: Event): void {
    const target = event.target as HTMLTextAreaElement;
    this.memoText.set(target.value);
  }
  private assignSlot(): ToolSlot | null {
    const occupied = new Set<ToolSlot>();
    const calcSlot = this.calculatriceSlot();
    const memoSlot = this.memoSlot();
    const billetageSlot = this.billetageSlot();
    if (calcSlot) occupied.add(calcSlot);
    if (memoSlot) occupied.add(memoSlot);
    if (billetageSlot) occupied.add(billetageSlot);
    if (!occupied.has('A')) return 'A';
    if (!occupied.has('B')) return 'B';
    if (!occupied.has('C')) return 'C';
    return null;
  }
  goToSettings(): void {
    this.router.navigate([SETTINGS_ROUTE]);
  }
  expressionLine(): string {
    if (this.pendingOperator === null || this.storedValue === null) {
      return this.lastExpression;
    }
    const left = `${this.formatValue(this.storedValue)} ${this.pendingOperator}`;
    return this.waitingForOperand ? left : `${left} ${this.display()}`;
  }
  resultLine(): string {
    if (this.pendingOperator === null || this.storedValue === null || this.waitingForOperand) {
      return this.display();
    }
    return this.formatValue(this.compute(this.pendingOperator, this.storedValue, this.parseDisplay()));
  }
  digitPressed(digit: string): void {
    this.lastExpression = '';
    if (this.waitingForOperand) {
      this.display.set(digit);
      this.waitingForOperand = false;
      return;
    }
    this.display.update((value) => (value === '0' ? digit : value + digit));
  }
  decimalPressed(): void {
    this.lastExpression = '';
    if (this.waitingForOperand) {
      this.display.set('0,');
      this.waitingForOperand = false;
      return;
    }
    this.display.update((value) => (value.includes(',') ? value : value + ','));
  }
  toggleSignPressed(): void {
    this.lastExpression = '';
    this.display.update((value) => {
      if (value === '0') return value;
      return value.startsWith('-') ? value.slice(1) : '-' + value;
    });
  }
  clearPressed(): void {
    this.lastExpression = '';
    this.display.set('0');
    this.storedValue = null;
    this.pendingOperator = null;
    this.waitingForOperand = false;
  }
  backspacePressed(): void {
    this.lastExpression = '';
    this.display.update((value) => (value.length > 1 ? value.slice(0, -1) : '0'));
  }
  operatorPressed(operator: string): void {
    this.lastExpression = '';
    const inputValue = this.parseDisplay();
    if (this.storedValue === null) {
      this.storedValue = inputValue;
    } else if (this.pendingOperator && !this.waitingForOperand) {
      this.storedValue = this.compute(this.pendingOperator, this.storedValue, inputValue);
      this.display.set(this.formatValue(this.storedValue));
    }
    this.waitingForOperand = true;
    this.pendingOperator = operator;
  }
  equalsPressed(): void {
    const inputValue = this.parseDisplay();
    if (this.pendingOperator === null || this.storedValue === null) {
      return;
    }
    const result = this.compute(this.pendingOperator, this.storedValue, inputValue);
    this.lastExpression = `${this.formatValue(this.storedValue)} ${this.pendingOperator} ${this.formatValue(inputValue)}`;
    this.display.set(this.formatValue(result));
    this.storedValue = null;
    this.pendingOperator = null;
    this.waitingForOperand = true;
  }
  private parseDisplay(): number {
    return parseFloat(this.display().replace(',', '.')) || 0;
  }
  private formatValue(value: number): string {
    if (!isFinite(value)) return '0';
    return String(Math.round(value * 1e10) / 1e10).replace('.', ',');
  }
  private compute(operator: string, a: number, b: number): number {
    switch (operator) {
      case '+':
        return a + b;
      case '−':
        return a - b;
      case '×':
        return a * b;
      case '÷':
        return b === 0 ? 0 : a / b;
      default:
        return b;
    }
  }
}
