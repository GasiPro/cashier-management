import type { AppMode } from '../settings/settings.model';
export type DataCategory = 'users' | 'application' | 'business';
export interface UsersSummary {
  accounts: number;
  connection_history: number;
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
  price_entries: number;
  stock_items: number;
  stock_history: number;
  reports: number;
}
export interface DataSummary {
  exported_at: string;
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
