import { ipcInvoke } from '../../core/ipc/tauri-ipc';
import { getStoredUsername } from '../../core/storage/local-storage';
export interface BilletageLineRecord {
  value: number;
  count: number;
}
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
}
export interface BilletageInput {
  theoretical: number;
  reason: string | null;
  lines: BilletageLineRecord[];
  day: string;
}
export function listBilletages(): Promise<BilletageRecord[]> {
  return ipcInvoke<BilletageRecord[]>('billetage', { method: 'list' });
}
export function listVerifiedDays(): Promise<string[]> {
  return ipcInvoke<string[]>('billetage', { method: 'verified' });
}
export function submitBilletage(input: BilletageInput): Promise<void> {
  return ipcInvoke<void>('billetage', {
    method: 'submit',
    cashier_username: getStoredUsername() ?? '',
    ...input,
  });
}
