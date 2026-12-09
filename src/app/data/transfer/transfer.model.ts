import type { AppMode } from '../settings/settings.model';
export type DataCategory = 'users' | 'application' | 'business';
export type ImportMode = 'merge' | 'replace';
export interface UsersSummary {
  accounts: number;
  blacklist: number;
  display_profiles: number;
}
export interface ApplicationSummary {
  blacklist: number;
  organization: { name: string; email: string; phone: string } | null;
  mode: AppMode | null;
  activated: boolean;
  has_product_key: boolean;
  max_connected_devices: number;
  custom_port: number | null;
  internet_enabled: boolean;
  locale: { language: string; region: string };
  datetime: {
    auto: boolean;
    timezone: string;
    hour12: boolean;
    dateFormat: string;
    offsetSecs: number;
    utcOffsetSecs: number;
  };
}
export interface BusinessSummary {
  orders: number;
  orders_pending: number;
  orders_paid: number;
  orders_rejected: number;
  next_order_id: number;
  next_group_id: number;
  pricing_items: number;
  pricing_categories: number;
  pricing_available: number;
  pricing_editable: number;
  pricing_rules: number;
  currency: string;
  custom_currencies: number;
  denominations: number;
  stock_items: number;
  reports: number;
}
export type ImportWarning = 'already_imported' | 'identical';
export interface SourceSummary {
  device: string;
  username: string;
  display_name: string;
}
export interface DataSummary {
  exported_at: string;
  source: SourceSummary | null;
  warning: ImportWarning | null;
  users: UsersSummary | null;
  application: ApplicationSummary | null;
  business: BusinessSummary | null;
}
export interface ExportPrepared {
  summary: DataSummary;
  data: number[];
}
export interface ImportPicked {
  path: string;
}
export interface RemovedSummary {
  accounts: number;
  items: number;
}
export interface ImportApplied {
  summary: DataSummary;
  restart_required: boolean;
  removed: RemovedSummary;
}
export type HistoryCategory = 'connections' | 'accounts' | 'prices' | 'stock' | 'billetages';
export interface HistorySummary {
  connections: number | null;
  accounts: number | null;
  price_history: number | null;
  price_log: number | null;
  stock: number | null;
  billetages: number | null;
}
export interface HistoryExportPrepared {
  summary: HistorySummary;
  data: number[];
}
