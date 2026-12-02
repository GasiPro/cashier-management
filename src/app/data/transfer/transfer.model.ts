import type { AppMode } from '../settings/settings.model';
export type DataCategory = 'users' | 'application' | 'business';
export type ImportMode = 'merge' | 'replace';
export interface UsersSummary {
  accounts: number;
  blacklist: number;
}
export interface ApplicationSummary {
  display_profiles: number;
  organization: string | null;
  mode: AppMode | null;
}
export interface BusinessSummary {
  orders: number;
  pricing_items: number;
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
export interface ImportApplied {
  summary: DataSummary;
  restart_required: boolean;
}
export type HistoryCategory = 'connections' | 'prices' | 'stock';
export interface HistorySummary {
  connections: number | null;
  price_history: number | null;
  price_log: number | null;
  stock: number | null;
}
export interface HistoryExportPrepared {
  summary: HistorySummary;
  data: number[];
}
