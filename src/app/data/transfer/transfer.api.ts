import { translate } from '../../core/i18n/translate';
import { ipcInvoke } from '../../core/ipc/tauri-ipc';
import { getStoredUsername } from '../../core/storage/local-storage';
import type {
  DataCategory,
  DataSummary,
  ExportPrepared,
  HistoryCategory,
  HistoryExportPrepared,
  HistorySummary,
  ImportApplied,
  ImportMode,
  ImportPicked,
} from './transfer.model';
const HISTORY_EXPORT_LABELS = [
  'Action',
  'Actuel',
  'Administrateur',
  'Adresse',
  'Ajustement',
  'Approuvée',
  'Après',
  'Après clôture',
  'Article',
  'Avant',
  'Bloquée',
  'Caissier',
  'Catégorie',
  'Clôturé le',
  'Comptage',
  'Comptoir',
  'Connexion',
  'Création',
  'Date',
  'Demande',
  'Demandée',
  'Devise',
  'Devise modifiée',
  'Détail',
  'Disponibilité',
  'Déconnectée',
  'Déconnexion',
  'Déconnexion automatique',
  'En ligne',
  'Historique des billetages',
  'Historique des connexions',
  'Historique des comptes',
  'Historique des prix',
  'Historique du stock',
  'ID',
  'Identifiant administrateur',
  'Identifiant appareil',
  'Identifiant article',
  'Identifiant compte',
  'Identifiant comptoir',
  'Identifiant tarif',
  'Jour',
  'Journal des prix',
  'Machine',
  'Majoration',
  'Majoration/réduction ajoutée',
  'Modification',
  'Motif',
  'Motif du recomptage',
  'Nom',
  'Non',
  'N° commande',
  'N° rapport',
  'Oui',
  'Physique',
  'Pic',
  'Plus bas',
  'Plus haut',
  'Prix appliqué',
  'Prix modifié',
  'Prix normal',
  'Produit',
  'Quantité',
  'Réactivation',
  'Recomptage',
  'Refusée',
  'Remplacé',
  'Réduction',
  'Service',
  'Statut',
  'Suspension',
  'supprimé',
  'Stock épuisé',
  'Théorique',
  'Écart',
  'Type',
  'Utilisateur',
];
function historyExportLabels(): Record<string, string> {
  return Object.fromEntries(HISTORY_EXPORT_LABELS.map((label) => [label, translate(label)]));
}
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
export function applyImport(
  path: string,
  password: string,
  filePassword: string,
  mode: ImportMode,
): Promise<ImportApplied> {
  return ipcInvoke<ImportApplied>('data', {
    method: 'import_apply',
    path,
    username: getStoredUsername() ?? '',
    password,
    file_password: filePassword,
    mode,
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
export function getHistoryOverview(): Promise<HistorySummary> {
  return ipcInvoke<HistorySummary>('data', { method: 'history_overview' });
}
export function prepareHistoryExport(
  categories: HistoryCategory[],
  password: string,
): Promise<HistoryExportPrepared> {
  return ipcInvoke<HistoryExportPrepared>('data', {
    method: 'history_export',
    categories,
    username: getStoredUsername() ?? '',
    password,
    labels: historyExportLabels(),
  });
}
