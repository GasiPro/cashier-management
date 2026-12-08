import { invoke } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
export type IpcCommandName =
  | 'auth'
  | 'account'
  | 'order'
  | 'pricing'
  | 'stock'
  | 'report'
  | 'billetage'
  | 'server'
  | 'settings'
  | 'file'
  | 'data'
  | 'splash';
export function ipcInvoke<T>(name: IpcCommandName, command: Record<string, unknown>): Promise<T> {
  return invoke<T>(name, { command });
}
export interface SaveDialogOptions {
  defaultPath?: string;
  filters?: { name: string; extensions: string[] }[];
}
export function ipcSaveDialog(options: SaveDialogOptions): Promise<string | null> {
  return save(options);
}
export function ipcCloseSplash(): Promise<void> {
  return ipcInvoke<void>('splash', { method: 'close' });
}
export function ipcEndSetup(): Promise<void> {
  return ipcInvoke<void>('splash', { method: 'end_setup' });
}
