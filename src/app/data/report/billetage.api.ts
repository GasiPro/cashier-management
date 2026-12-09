import { ipcInvoke } from '../../core/ipc/tauri-ipc';
import { getStoredUsername } from '../../core/storage/local-storage';
export interface BilletageLineRecord {
  value: number;
  count: number;
}
export type BilletageKind = 'count' | 'recount' | 'after_close';
export interface BilletageRecord {
  id: number;
  cashier_username: string;
  created_at: string;
  theoretical: number;
  physical: number;
  gap: number;
  reason: string | null;
  lines: BilletageLineRecord[];
  day: string | null;
  closed_at: string | null;
  report_id: number | null;
  recount_reason: string | null;
  kind: BilletageKind;
  superseded: boolean;
}
export interface BilletageInput {
  theoretical: number;
  reason: string | null;
  lines: BilletageLineRecord[];
  day: string;
  recount_reason?: string | null;
  kind?: BilletageKind;
}
export interface DayClose {
  day: string;
  closed_at: string;
  report_id: number | null;
  theoretical: number;
  after_close_total: number;
  pending_total: number;
  after_close: { id: number; paid_at: string }[];
}
export function listBilletages(): Promise<BilletageRecord[]> {
  return ipcInvoke<BilletageRecord[]>('billetage', { method: 'list' });
}
export function listVerifiedDays(): Promise<string[]> {
  return ipcInvoke<string[]>('billetage', { method: 'verified' });
}
export function listCloses(): Promise<DayClose[]> {
  return ipcInvoke<DayClose[]>('billetage', { method: 'closes' });
}
export function submitBilletage(input: BilletageInput): Promise<void> {
  return ipcInvoke<void>('billetage', {
    method: 'submit',
    cashier_username: getStoredUsername() ?? '',
    ...input,
  });
}
