import { translate } from '../../core/i18n/translate';
import type { PricingItemType } from '../pricing/pricing.model';
export type StockAction = 'availability' | 'quantity' | 'empty' | 'created' | 'updated' | 'deleted';
export interface StockChange {
  field: 'label' | 'category' | 'type';
  before: string;
  after: string;
}
export interface StockLogItem extends StockItem {
  price: number;
}
export interface StockItem {
  id: string;
  label: string;
  category: string;
  type: PricingItemType;
  available: boolean;
  quantity: number | null;
}
export interface StockHistoryEntry {
  id: number;
  at: string;
  admin_username: string;
  admin_id: string;
  item_id: string;
  item_label: string;
  item_category: string;
  item_type: PricingItemType;
  action: StockAction;
  before: string;
  after: string;
  order_group_id: number | null;
  items: StockLogItem[];
  changes: StockChange[];
  batch: string | null;
}
export interface StockItemFields {
  type: PricingItemType;
  category: string;
  label: string;
}
export interface StockShortfall {
  label: string;
  available: number;
  requested: number;
}
export function stockShortfallMessage(shortfall: StockShortfall): string {
  return translate('Stock insuffisant pour « {label} » ({available} en stock, {requested} demandés). Stock ramené à 0.', {
    label: shortfall.label,
    available: shortfall.available,
    requested: shortfall.requested,
  });
}
