import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { formatDateTimeDay } from '../../../shared/utils/date';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { errorMessage } from '../../../core/error/error-messages';
import { ipcSaveDialog } from '../../../core/ipc/tauri-ipc';
import { getStoredUsername } from '../../../core/storage/local-storage';
import { formatGroupId } from '../../../data/order/order.utils';
import { PendingStore } from '../../../data/pending/pending.store';
import { CurrencyStore } from '../../../data/pricing/currency.store';
import { getPricingMatrix } from '../../../data/pricing/pricing.api';
import type { PricingItemType } from '../../../data/pricing/pricing.model';
import * as stockApi from '../../../data/stock/stock.api';
import type { StockAction, StockHistoryEntry, StockItem, StockItemFields } from '../../../data/stock/stock.model';
import { saveExportFile } from '../../../data/transfer/transfer.api';
import { Badge, BadgeTone } from '../../../shared/ui/badge/badge';
import { PendingFab } from '../../../shared/ui/pending-fab/pending-fab';
import { RemovedStore, markRemoved } from '../../../data/removed/removed.store';
import { RemovedItemPipe, RemovedOrderPipe, RemovedUserPipe } from '../../../shared/pipes/removed-name.pipe';
import { TranslatePipe } from '../../../shared/pipes/translate.pipe';
import { translate } from '../../../core/i18n/translate';
import { activeLocale } from '../../../core/i18n/locale';
type StockTab = 'product' | 'service' | 'journal';
type CreateMode = 'choose' | 'manual';
const ACTION_BADGES: Record<StockAction, { label: string; tone: BadgeTone }> = {
  availability: { label: 'Disponibilité', tone: 'info' },
  quantity: { label: 'Quantité', tone: 'brand' },
  empty: { label: 'Rupture de stock', tone: 'danger' },
};
const COPIED_FEEDBACK_MS = 1500;
const MAX_LABEL_LEN = 60;
const MAX_CATEGORY_LEN = 40;
const TYPE_OPTIONS: { value: PricingItemType; label: string }[] = [
  { value: 'product', label: 'Produit' },
  { value: 'service', label: 'Service' },
];
@Component({
  selector: 'app-admin-stocks',
  standalone: true,
  imports: [FormsModule, NgTemplateOutlet, Badge, PendingFab, TranslatePipe, RemovedItemPipe, RemovedOrderPipe, RemovedUserPipe],
  templateUrl: './stocks.page.html',
})
export class StocksPage implements OnInit, OnDestroy {
  readonly actionBadges = ACTION_BADGES;
  readonly typeOptions = TYPE_OPTIONS;
  readonly maxLabelLen = MAX_LABEL_LEN;
  readonly maxCategoryLen = MAX_CATEGORY_LEN;
  readonly formatGroupId = formatGroupId;
  private readonly username = getStoredUsername() ?? '';
  private readonly pending = inject(PendingStore);
  private readonly removed = inject(RemovedStore);
  readonly currency = inject(CurrencyStore);
  items = signal<StockItem[]>([]);
  readonly viewItems = computed<StockItem[]>(() => this.items().map((item) => this.project(item)));
  history = signal<StockHistoryEntry[]>([]);
  loading = signal(true);
  loadError = signal('');
  tab = signal<StockTab>('product');
  searchTerm = signal('');
  statusMessage = signal('');
  statusIsError = signal(false);
  editingId = signal<string | null>(null);
  editQuantity = signal<number | null>(null);
  editError = signal('');
  showCreate = signal(false);
  createMode = signal<CreateMode>('choose');
  exporting = signal(false);
  createError = signal('');
  newType = signal<PricingItemType>('product');
  newLabel = signal('');
  newCategory = signal('');
  newPrice = signal<number | null>(null);
  newQuantity = signal<number | null>(null);
  itemEditingId = signal<string | null>(null);
  itemEditError = signal('');
  editLabel = signal('');
  editCategory = signal('');
  editType = signal<PricingItemType>('product');
  copied = signal<string | null>(null);
  expandedId = signal<number | null>(null);
  private copiedTimer?: ReturnType<typeof setTimeout>;
  readonly tabs = computed<{ value: StockTab; label: string; count: number }[]>(() => [
    { value: 'product', label: translate('Produit'), count: this.viewItems().filter((i) => i.type === 'product').length },
    { value: 'service', label: translate('Service'), count: this.viewItems().filter((i) => i.type === 'service').length },
    { value: 'journal', label: translate('Journal'), count: this.history().length },
  ]);
  readonly visibleItems = computed<StockItem[]>(() => {
    const tab = this.tab();
    if (tab === 'journal') return [];
    const term = this.searchTerm().trim().toLowerCase();
    return this.viewItems()
      .filter(
        (item) =>
          item.type === tab &&
          (!term || item.label.toLowerCase().includes(term) || item.category.toLowerCase().includes(term)),
      )
      .sort((a, b) => a.category.localeCompare(b.category, activeLocale()) || a.label.localeCompare(b.label, activeLocale()));
  });
  readonly categories = computed<string[]>(() =>
    [...new Set(this.viewItems().map((i) => i.category))].sort((a, b) => a.localeCompare(b, activeLocale())),
  );
  ngOnInit(): void {
    void this.load();
  }
  ngOnDestroy(): void {
    clearTimeout(this.copiedTimer);
    this.pending.discard();
  }
  reload(): void {
    void this.load();
  }
  private async load(silent = false): Promise<void> {
    if (!silent) {
      this.loading.set(true);
      this.loadError.set('');
    }
    try {
      const [items, history] = await Promise.all([stockApi.getStockItems(), stockApi.getStockHistory()]);
      this.items.set(items);
      this.history.set(history);
    } catch (e) {
      console.error('failed to load stocks', e);
      if (!silent) this.loadError.set(errorMessage(e, translate('Impossible de charger les stocks.')));
    } finally {
      if (!silent) this.loading.set(false);
    }
  }
  private setStatus(message: string, isError: boolean): void {
    this.statusMessage.set(message);
    this.statusIsError.set(isError);
  }
  setTab(tab: StockTab): void {
    this.tab.set(tab);
    this.editingId.set(null);
    this.itemEditingId.set(null);
    this.searchTerm.set('');
    void this.load(true);
  }
  toggleEntry(id: number): void {
    this.expandedId.update((current) => (current === id ? null : id));
  }
  sourceLabel(entry: StockHistoryEntry): string {
    if (entry.order_group_id === null) return translate('Réglage manuel');
    const label = formatGroupId(entry.order_group_id);
    return translate('Commande {formatGroupId}', {
      formatGroupId: this.removed.isOrderGroup(entry.order_group_id) ? markRemoved(label) : label,
    });
  }
  typeLabel(type: PricingItemType): string {
    return type === 'service' ? translate('Service') : translate('Produit');
  }
  typeTone(type: PricingItemType): BadgeTone {
    return type === 'service' ? 'brand' : 'success';
  }
  quantityLabel(item: StockItem): string {
    if (item.quantity === null) return item.type === 'service' ? translate('Illimité') : translate('Non suivi');
    return item.type === 'service' ? translate('Limite : {quantity}', { quantity: item.quantity }) : String(item.quantity);
  }
  formatAt(iso: string): string {
    return formatDateTimeDay(iso, {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  }
  async copy(key: string, value: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(value);
      this.copied.set(key);
      clearTimeout(this.copiedTimer);
      this.copiedTimer = setTimeout(() => this.copied.set(null), COPIED_FEEDBACK_MS);
    } catch (e) {
      console.error('failed to copy id', e);
      this.setStatus(translate('Impossible de copier l\'ID.'), true);
    }
  }
  private project(item: StockItem): StockItem {
    const fields = this.pending.get<StockItemFields>(`stock:${item.id}:item`);
    const available = this.pending.get<boolean>(`stock:${item.id}:available`);
    const quantity = this.pending.get<number | null>(`stock:${item.id}:quantity`);
    return {
      ...item,
      ...(fields?.payload ?? {}),
      available: available ? available.payload : item.available,
      quantity: quantity ? quantity.payload : item.quantity,
    };
  }
  isPending(id: string): boolean {
    return this.pending.has(`stock:${id}:`);
  }
  onApplied(): void {
    this.editingId.set(null);
    this.itemEditingId.set(null);
    void this.load(true);
    this.setStatus(translate('Modifications appliquées.'), false);
  }
  toggleAvailability(item: StockItem): void {
    const real = this.items().find((i) => i.id === item.id);
    if (!real) return;
    const key = `stock:${item.id}:available`;
    const desired = !item.available;
    this.setStatus('', false);
    if (desired === real.available) {
      this.pending.unstage(key);
      return;
    }
    this.pending.stage({
      key,
      payload: desired,
      counter: [translate('{label} : {state}', { label: item.label, state: desired ? translate('disponible') : translate('indisponible') })],
      cashier: [],
      apply: async () => {
        await stockApi.setStockAvailability(item.id, desired, this.username);
      },
    });
  }
  startEdit(item: StockItem): void {
    this.itemEditingId.set(null);
    this.editingId.set(item.id);
    this.editQuantity.set(item.quantity);
    this.editError.set('');
    setTimeout(() => document.getElementById(`stock-qty-${item.id}`)?.focus());
  }
  cancelEdit(): void {
    const id = this.editingId();
    this.editingId.set(null);
    this.editError.set('');
    if (id) document.getElementById(`stock-edit-btn-${id}`)?.focus();
  }
  private quantityLine(item: StockItem, quantity: number | null): string {
    const service = item.type === 'service';
    if (quantity === null) return translate('{label} : {state}', { label: item.label, state: service ? translate('sans limite') : translate('stock non suivi') });
    if (quantity === 0) return translate('{label} : rupture de stock', { label: item.label });
    return translate('{label} : {kind} {quantity}', { label: item.label, kind: service ? translate('limite') : translate('stock'), quantity: quantity });
  }
  saveQuantity(item: StockItem): void {
    const real = this.items().find((i) => i.id === item.id);
    if (!real) return;
    const quantity = this.editQuantity();
    if (quantity !== null && (!Number.isInteger(quantity) || quantity < 0)) {
      this.editError.set(translate('La quantité doit être un nombre entier positif ou nul.'));
      return;
    }
    const key = `stock:${item.id}:quantity`;
    if (quantity === real.quantity) {
      this.pending.unstage(key);
    } else {
      this.pending.stage({
        key,
        payload: quantity,
        counter: [this.quantityLine(item, quantity)],
        cashier: [],
        apply: async () => {
          await stockApi.setStockQuantity(item.id, quantity, this.username);
        },
      });
    }
    this.editError.set('');
    this.setStatus('', false);
    this.editingId.set(null);
    document.getElementById(`stock-edit-btn-${item.id}`)?.focus();
  }
  private fieldsError(label: string, category: string): string {
    if (!label) return translate('Le nom de l\'article est obligatoire.');
    if (!category) return translate('La catégorie est obligatoire.');
    return '';
  }
  private numberError(value: number | null, what: string): string {
    if (value === null || (Number.isInteger(value) && value >= 0)) return '';
    return translate('{what} doit être un nombre entier positif ou nul.', { what: what });
  }
  openCreate(): void {
    this.newType.set(this.tab() === 'service' ? 'service' : 'product');
    this.newLabel.set('');
    this.newCategory.set('');
    this.newPrice.set(null);
    this.newQuantity.set(null);
    this.createError.set('');
    this.createMode.set('choose');
    this.showCreate.set(true);
    setTimeout(() => document.getElementById('new-item-import')?.focus());
  }
  fillManually(): void {
    this.createError.set('');
    this.createMode.set('manual');
    setTimeout(() => document.getElementById('new-item-label')?.focus());
  }
  closeCreate(): void {
    this.showCreate.set(false);
    document.getElementById('stock-add-btn')?.focus();
  }
  async exportStock(): Promise<void> {
    if (this.exporting()) return;
    this.setStatus('', false);
    this.exporting.set(true);
    try {
      const path = await ipcSaveDialog({
        defaultPath: 'stock.json',
        filters: [{ name: translate('Fichier JSON'), extensions: ['json'] }],
      });
      if (!path) return;
      const items = (await getPricingMatrix()).map(({ category, label, price, type }) => ({ category, label, price, type }));
      await saveExportFile(path, Array.from(new TextEncoder().encode(JSON.stringify(items, null, 2))));
      this.setStatus(translate('Exportation terminée.'), false);
    } catch (e) {
      console.error('stock export failed', e);
      this.setStatus(errorMessage(e, translate('Échec de l\'exportation.')), true);
    } finally {
      this.exporting.set(false);
    }
  }
  private stageCreate(fields: StockItemFields, price: number | null, quantity: number | null): void {
    this.pending.stage({
      key: `stock:new-${crypto.randomUUID()}:create`,
      payload: fields,
      counter: [translate('« {label} » a été ajouté.', { label: fields.label })],
      cashier: [],
      apply: async () => {
        await stockApi.createStockItem(fields, price, quantity, this.username);
      },
    });
  }
  private parseImported(raw: unknown): { fields: StockItemFields; price: number } | null {
    if (typeof raw !== 'object' || raw === null) return null;
    const { type, category, label, price } = raw as Record<string, unknown>;
    if ((type !== 'service' && type !== 'product') || typeof category !== 'string' || typeof label !== 'string') return null;
    if (typeof price !== 'number' || !Number.isInteger(price) || price < 0) return null;
    const fields: StockItemFields = { type: type as PricingItemType, category: category.trim(), label: label.trim() };
    if (this.fieldsError(fields.label, fields.category)) return null;
    if (fields.label.length > MAX_LABEL_LEN || fields.category.length > MAX_CATEGORY_LEN) return null;
    return { fields, price };
  }
  async importFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    let data: unknown;
    try {
      data = JSON.parse(await file.text());
    } catch {
      this.createError.set(translate('Fichier JSON invalide.'));
      return;
    }
    if (!Array.isArray(data) || data.length === 0) {
      this.createError.set(translate('Le fichier doit contenir une liste d\'articles.'));
      return;
    }
    const keyOf = (f: { category: string; label: string }) => `${f.category}\u0000${f.label}`.toLowerCase();
    const staged = this.pending.changes().filter((c) => c.key.endsWith(':create')).map((c) => c.payload as StockItemFields);
    const known = new Set([...this.viewItems(), ...staged].map(keyOf));
    let created = 0;
    let skipped = 0;
    let failed = 0;
    for (const raw of data) {
      const entry = this.parseImported(raw);
      if (!entry) {
        failed++;
        continue;
      }
      const key = keyOf(entry.fields);
      if (known.has(key)) {
        skipped++;
        continue;
      }
      known.add(key);
      this.stageCreate(entry.fields, entry.price, null);
      created++;
    }
    this.createError.set('');
    this.showCreate.set(false);
    this.setStatus(
      translate('Import : {created} ajouté(s), {skipped} déjà existant(s), {failed} en erreur.', { created, skipped, failed }),
      failed > 0,
    );
    document.getElementById('stock-add-btn')?.focus();
  }
  createItem(): void {
    const fields: StockItemFields = {
      type: this.newType(),
      category: this.newCategory().trim(),
      label: this.newLabel().trim(),
    };
    const price = this.newPrice();
    const quantity = this.newQuantity();
    const invalid =
      this.fieldsError(fields.label, fields.category) ||
      (price === null ? translate('Le prix est obligatoire.') : this.numberError(price, translate('Le prix'))) ||
      this.numberError(quantity, fields.type === 'service' ? translate('La limite') : translate('La quantité'));
    if (invalid) {
      this.createError.set(invalid);
      return;
    }
    this.stageCreate(fields, price, quantity);
    this.createError.set('');
    this.setStatus('', false);
    this.showCreate.set(false);
    document.getElementById('stock-add-btn')?.focus();
  }
  startItemEdit(item: StockItem): void {
    this.editingId.set(null);
    this.editError.set('');
    this.itemEditingId.set(item.id);
    this.editLabel.set(item.label);
    this.editCategory.set(item.category);
    this.editType.set(item.type);
    this.itemEditError.set('');
    setTimeout(() => document.getElementById(`item-edit-label-${item.id}`)?.focus());
  }
  cancelItemEdit(): void {
    const id = this.itemEditingId();
    this.itemEditingId.set(null);
    this.itemEditError.set('');
    if (id) document.getElementById(`item-edit-btn-${id}`)?.focus();
  }
  private itemLines(real: StockItem, fields: StockItemFields): string[] {
    const lines: string[] = [];
    if (fields.label !== real.label) lines.push(translate('« {label} » renommé « {label2} »', { label: real.label, label2: fields.label }));
    if (fields.category !== real.category) lines.push(translate('{label} : catégorie « {category} »', { label: fields.label, category: fields.category }));
    if (fields.type !== real.type) {
      lines.push(translate('{label} : désormais {type}', { label: fields.label, type: fields.type === 'service' ? translate('un service') : translate('un produit') }));
    }
    return lines;
  }
  saveItem(item: StockItem): void {
    const real = this.items().find((i) => i.id === item.id);
    if (!real) return;
    const fields: StockItemFields = {
      type: this.editType(),
      category: this.editCategory().trim(),
      label: this.editLabel().trim(),
    };
    const invalid = this.fieldsError(fields.label, fields.category);
    if (invalid) {
      this.itemEditError.set(invalid);
      return;
    }
    const key = `stock:${item.id}:item`;
    const lines = this.itemLines(real, fields);
    if (lines.length === 0) {
      this.pending.unstage(key);
    } else {
      this.pending.stage({
        key,
        payload: fields,
        counter: lines,
        cashier: [],
        apply: async () => {
          await stockApi.updateStockItem(item.id, fields);
        },
      });
    }
    this.itemEditError.set('');
    this.setStatus('', false);
    this.itemEditingId.set(null);
    if (fields.type !== item.type) this.setTab(fields.type);
    document.getElementById(`item-edit-btn-${item.id}`)?.focus();
  }
}
