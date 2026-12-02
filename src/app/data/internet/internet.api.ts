import { ipcInvoke } from '../../core/ipc/tauri-ipc';
import type { InternetStatus } from './internet.model';
export function setInternet(value: boolean): Promise<InternetStatus> {
  return ipcInvoke<InternetStatus>('settings', { method: 'internet_set', value });
}
export function retryInternet(): Promise<InternetStatus> {
  return ipcInvoke<InternetStatus>('settings', { method: 'internet_retry' });
}
