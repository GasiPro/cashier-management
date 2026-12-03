import { ipcInvoke } from '../../core/ipc/tauri-ipc';
import type { RemovedLinks } from './removed.model';
export function getRemovedLinks(): Promise<RemovedLinks> {
  return ipcInvoke<RemovedLinks>('data', { method: 'removed_links' });
}