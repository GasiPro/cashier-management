import { ipcInvoke } from '../../core/ipc/tauri-ipc';
import { getStoredUsername } from '../../core/storage/local-storage';
import type { DataCategory, DataSummary, ExportPrepared, ImportApplied, ImportPicked } from './transfer.model';
export function prepareExport(
  categories: DataCategory[],
  password: string,
  filePassword: string,
): Promise<ExportPrepared> {
  return ipcInvoke<ExportPrepared>('data', {
    method: 'export_prepare',
    categories,
    username: getStoredUsername() ?? '',
    password,
    file_password: filePassword,
  });
}
export function saveExportFile(path: string, data: number[]): Promise<void> {
  return ipcInvoke<void>('file', { method: 'save_binary', path, data });
}
export function pickImportFile(): Promise<ImportPicked | null> {
  return ipcInvoke<ImportPicked | null>('data', { method: 'import_pick' });
}
export function inspectImport(path: string, filePassword: string): Promise<DataSummary> {
  return ipcInvoke<DataSummary>('data', { method: 'import_inspect', path, file_password: filePassword });
}
export function applyImport(path: string, password: string, filePassword: string): Promise<ImportApplied> {
  return ipcInvoke<ImportApplied>('data', {
    method: 'import_apply',
    path,
    username: getStoredUsername() ?? '',
    password,
    file_password: filePassword,
  });
}
export function inspectRestore(path: string, filePassword: string): Promise<DataSummary> {
  return ipcInvoke<DataSummary>('data', { method: 'restore_inspect', path, file_password: filePassword });
}
export function restoreImport(
  path: string,
  username: string,
  password: string,
  filePassword: string,
): Promise<ImportApplied> {
  return ipcInvoke<ImportApplied>('data', {
    method: 'restore_apply',
    path,
    username,
    password,
    file_password: filePassword,
  });
}
