import { NgTemplateOutlet } from '@angular/common';
import { Component, OnDestroy, OnInit, computed, signal } from '@angular/core';
import { relaunch } from '@tauri-apps/plugin-process';
import { APP_SLUG } from '../../../core/config/app.constants';
import { currentDateTimeIso } from '../../../core/display/datetime-settings';
import { errorMessage } from '../../../core/error/error-messages';
import { activeLocale } from '../../../core/i18n/locale';
import { translate } from '../../../core/i18n/translate';
import { ipcSaveDialog } from '../../../core/ipc/tauri-ipc';
import {
  applyImport,
  getHistoryOverview,
  inspectImport,
  pickImportFile,
  prepareExport,
  prepareHistoryExport,
  saveExportFile,
} from '../../../data/transfer/transfer.api';
import type {
  DataCategory,
  DataSummary,
  HistoryCategory,
  HistorySummary,
  ImportApplied,
  ImportMode,
  ImportWarning,
} from '../../../data/transfer/transfer.model';
import { summaryGroups, type SummaryGroup } from '../../../data/transfer/transfer.summary';
import { TranslatePipe } from '../../../shared/pipes/translate.pipe';
import { Button } from '../../../shared/ui/button/button';
import { Modal } from '../../../shared/ui/modal/modal';
import { PasswordInput } from '../../../shared/ui/password-input/password-input';
import { withRetryCountdown } from '../../../shared/utils/retry-countdown';
interface CategoryOption {
  id: DataCategory;
  label: string;
  hint: string;
}
interface PendingExport {
  path: string;
  categories: DataCategory[];
  groups: SummaryGroup[];
}
interface HistoryOption {
  id: HistoryCategory;
  label: string;
  hint: string;
}
interface PendingHistoryExport {
  path: string;
  categories: HistoryCategory[];
  groups: SummaryGroup[];
}
interface PendingImport {
  path: string;
  groups: SummaryGroup[] | null;
  warning: ImportWarning | null;
}
const CATEGORIES: CategoryOption[] = [
  {
    id: 'users',
    label: 'Données utilisateurs',
    hint: 'Comptes et liste noire des utilisateurs.',
  },
  {
    id: 'application',
    label: "Données de l'application",
    hint: 'Préférences, réglages et configuration.',
  },
  {
    id: 'business',
    label: 'Données commerciales',
    hint: 'Commandes, prix, paiements, stock, ventes, rapports et toute autre donnée métier.',
  },
];
const HISTORY_CATEGORIES: HistoryOption[] = [
  {
    id: 'connections',
    label: 'Historique des connexions',
    hint: 'Connexions, déconnexions et refus des appareils.',
  },
  {
    id: 'accounts',
    label: 'Historique des comptes',
    hint: 'Création, suspension, réactivation et modification des comptes.',
  },
  {
    id: 'prices',
    label: 'Historique des prix',
    hint: 'Ajustements de prix appliqués et journal des modifications de tarifs.',
  },
  {
    id: 'stock',
    label: 'Historique du stock',
    hint: 'Modifications de disponibilité et de quantité du stock.',
  },
  {
    id: 'billetages',
    label: 'Historique des billetages',
    hint: 'Comptages de caisse : théorique, physique, écart et motif.',
  },
];
const RELAUNCH_DELAY_MS = 2000;
const EXPORT_ERROR = "Échec de l'exportation.";
const SAVE_ERROR = "Échec de l'enregistrement du fichier.";
const IMPORT_READ_ERROR = 'Fichier illisible.';
const IMPORT_ERROR = "Échec de l'importation.";
const MIN_FILE_PASSWORD_LEN = 8;
const LOCKED_OUT = /\d+\s*seconde\(s\)/;
const SCOPE_NAMES: Record<DataCategory, string> = {
  users: 'users',
  application: 'app',
  business: 'business',
};
function exportScope(chosen: DataCategory[]): string {
  return chosen.length === CATEGORIES.length ? 'all' : chosen.map((id) => SCOPE_NAMES[id]).join('&');
}
function rawError(e: unknown, fallback: string): string {
  if (typeof e === 'string') return e.trim() || fallback;
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message).trim() || fallback;
  return fallback;
}
@Component({
  imports: [Button, Modal, NgTemplateOutlet, PasswordInput, TranslatePipe],
  selector: 'app-admin-data',
  standalone: true,
  templateUrl: './data.page.html',
})
export class DataPage implements OnInit, OnDestroy {
  readonly categories = CATEGORIES;
  readonly historyCategories = HISTORY_CATEGORIES;
  readonly selected = signal<Record<DataCategory, boolean>>({
    users: false,
    application: false,
    business: false,
  });
  readonly historySelected = signal<Record<HistoryCategory, boolean>>({
    connections: false,
    accounts: false,
    prices: false,
    stock: false,
    billetages: false,
  });
  readonly historyOverview = signal<HistorySummary | null>(null);
  readonly canExport = computed(() => Object.values(this.selected()).some(Boolean));
  readonly canExportHistory = computed(() => Object.values(this.historySelected()).some(Boolean));
  readonly busy = signal(false);
  readonly errorText = signal('');
  readonly authError = signal('');
  readonly authErrorText = withRetryCountdown(this.authError);
  readonly locked = computed(() => LOCKED_OUT.test(this.authErrorText()));
  readonly password = signal('');
  readonly filePassword = signal('');
  readonly minFilePasswordLen = MIN_FILE_PASSWORD_LEN;
  readonly canConfirmExport = computed(
    () =>
      !this.busy() &&
      !this.locked() &&
      this.password().length > 0 &&
      this.filePassword().length >= MIN_FILE_PASSWORD_LEN,
  );
  readonly canConfirmHistoryExport = computed(
    () => !this.busy() && !this.locked() && this.password().length > 0,
  );
  readonly importMode = signal<ImportMode | null>(null);
  readonly canConfirmImport = computed(
    () =>
      !this.busy() &&
      !this.locked() &&
      this.importMode() !== null &&
      this.password().length > 0 &&
      this.filePassword().length > 0,
  );
  readonly canInspectImport = computed(() => !this.busy() && this.filePassword().length > 0);
  readonly showPassword = signal(false);
  readonly notice = signal('');
  readonly restarting = signal(false);
  readonly exportPending = signal<PendingExport | null>(null);
  readonly importPending = signal<PendingImport | null>(null);
  readonly historyPending = signal<PendingHistoryExport | null>(null);
  private relaunchTimer: ReturnType<typeof setTimeout> | null = null;
  ngOnInit(): void {
    void this.loadHistoryOverview();
  }
  ngOnDestroy(): void {
    if (this.relaunchTimer !== null) {
      clearTimeout(this.relaunchTimer);
      this.relaunchTimer = null;
    }
  }
  toggleHistory(id: HistoryCategory): void {
    this.historySelected.update((current) => ({ ...current, [id]: !current[id] }));
  }
  historyCount(id: HistoryCategory): number | null {
    const overview = this.historyOverview();
    if (!overview) return null;
    if (id === 'connections') return overview.connections;
    if (id === 'accounts') return overview.accounts;
    if (id === 'stock') return overview.stock;
    if (id === 'billetages') return overview.billetages;
    return (overview.price_history ?? 0) + (overview.price_log ?? 0);
  }
  async startHistoryExport(): Promise<void> {
    if (this.busy() || !this.canExportHistory()) return;
    this.clearMessages();
    const chosen = HISTORY_CATEGORIES.map((c) => c.id).filter((id) => this.historySelected()[id]);
    this.busy.set(true);
    try {
      const path = await ipcSaveDialog({
        defaultPath: `${APP_SLUG}-history-${currentDateTimeIso()}.xlsx`,
        filters: [{ name: translate('Classeur Excel'), extensions: ['xlsx'] }],
      });
      if (!path) return;
      this.historyPending.set({
        path,
        categories: chosen,
        groups: [
          {
            title: 'Historique et journaux',
            rows: HISTORY_CATEGORIES.filter((c) => chosen.includes(c.id)).map((c) => ({
              label: c.label,
              value: this.historyCount(c.id) ?? 0,
            })),
          },
        ],
      });
    } catch (e) {
      this.errorText.set(errorMessage(e, EXPORT_ERROR));
    } finally {
      this.busy.set(false);
    }
  }
  async confirmHistoryExport(): Promise<void> {
    const pending = this.historyPending();
    if (!pending || !this.canConfirmHistoryExport()) return;
    this.authError.set('');
    this.busy.set(true);
    try {
      const prepared = await prepareHistoryExport(pending.categories, this.password());
      await saveExportFile(pending.path, prepared.data);
      this.historyPending.set(null);
      this.showPassword.set(false);
      this.notice.set(translate('Exportation terminée.'));
    } catch (e) {
      this.authError.set(rawError(e, SAVE_ERROR));
    } finally {
      this.clearSecrets();
      this.busy.set(false);
    }
  }
  cancelHistoryExport(): void {
    if (this.busy()) return;
    this.historyPending.set(null);
    this.authError.set('');
    this.clearSecrets();
    this.showPassword.set(false);
  }
  private async loadHistoryOverview(): Promise<void> {
    try {
      this.historyOverview.set(await getHistoryOverview());
    } catch (e) {
      this.errorText.set(errorMessage(e, EXPORT_ERROR));
    }
  }
  toggle(id: DataCategory): void {
    this.selected.update((current) => ({ ...current, [id]: !current[id] }));
  }
  async startExport(): Promise<void> {
    if (this.busy() || !this.canExport()) return;
    this.clearMessages();
    const chosen = CATEGORIES.map((c) => c.id).filter((id) => this.selected()[id]);
    this.busy.set(true);
    try {
      const path = await ipcSaveDialog({
        defaultPath: `${APP_SLUG}-${exportScope(chosen)}-data-${currentDateTimeIso()}.backup`,
        filters: [{ name: translate('Fichier chiffré'), extensions: ['backup'] }],
      });
      if (!path) return;
      this.exportPending.set({
        path,
        categories: chosen,
        groups: CATEGORIES.filter((c) => chosen.includes(c.id)).map((c) => ({ title: c.label, rows: [] })),
      });
    } catch (e) {
      this.errorText.set(errorMessage(e, EXPORT_ERROR));
    } finally {
      this.busy.set(false);
    }
  }
  async confirmExport(): Promise<void> {
    const pending = this.exportPending();
    if (!pending || !this.canConfirmExport()) return;
    this.authError.set('');
    this.busy.set(true);
    try {
      const prepared = await prepareExport(pending.categories, this.password(), this.filePassword());
      await saveExportFile(pending.path, prepared.data);
      this.exportPending.set(null);
      this.showPassword.set(false);
      this.notice.set(translate('Exportation terminée.'));
    } catch (e) {
      this.authError.set(rawError(e, SAVE_ERROR));
    } finally {
      this.clearSecrets();
      this.busy.set(false);
    }
  }
  cancelExport(): void {
    if (this.busy()) return;
    this.exportPending.set(null);
    this.authError.set('');
    this.clearSecrets();
    this.showPassword.set(false);
  }
  async startImport(): Promise<void> {
    if (this.busy()) return;
    this.clearMessages();
    this.busy.set(true);
    try {
      const picked = await pickImportFile();
      if (picked) this.importPending.set({ path: picked.path, groups: null, warning: null });
    } catch (e) {
      this.errorText.set(errorMessage(e, IMPORT_READ_ERROR));
    } finally {
      this.busy.set(false);
    }
  }
  async openImport(): Promise<void> {
    const pending = this.importPending();
    if (!pending || pending.groups || !this.canInspectImport()) return;
    this.authError.set('');
    this.busy.set(true);
    try {
      const summary = await inspectImport(pending.path, this.filePassword());
      this.importPending.set({ path: pending.path, groups: this.groupsOf(summary), warning: summary.warning });
    } catch (e) {
      this.authError.set(rawError(e, IMPORT_READ_ERROR));
      this.filePassword.set('');
    } finally {
      this.busy.set(false);
    }
  }
  async confirmImport(): Promise<void> {
    const pending = this.importPending();
    const mode = this.importMode();
    if (!pending?.groups || !mode || !this.canConfirmImport()) return;
    this.authError.set('');
    this.busy.set(true);
    let applied: ImportApplied;
    try {
      applied = await applyImport(pending.path, this.password(), this.filePassword(), mode);
    } catch (e) {
      this.authError.set(rawError(e, IMPORT_ERROR));
      this.password.set('');
      this.busy.set(false);
      return;
    }
    this.clearSecrets();
    this.showPassword.set(false);
    this.busy.set(false);
    this.importPending.set(null);
    this.importMode.set(null);
    const { accounts, items } = applied.removed;
    this.notice.set(
      accounts + items > 0
        ? `${translate('Données importées.')} ${translate(
            'Supprimés : {accounts} compte(s), {items} article(s). Leur nom reste affiché, suivi de « supprimé ».',
            { accounts, items },
          )}`
        : translate('Données importées.'),
    );
    this.restarting.set(true);
    this.relaunchTimer = setTimeout(() => {
      void relaunch();
    }, RELAUNCH_DELAY_MS);
  }
  ignoreImportWarning(): void {
    const pending = this.importPending();
    if (this.busy() || !pending) return;
    this.importPending.set({ ...pending, warning: null });
  }
  chooseImportMode(mode: ImportMode): void {
    if (this.busy()) return;
    this.authError.set('');
    this.password.set('');
    this.importMode.set(mode);
  }
  backImport(): void {
    if (this.busy()) return;
    this.importMode.set(null);
    this.authError.set('');
    this.password.set('');
    this.showPassword.set(false);
  }
  cancelImport(): void {
    if (this.busy()) return;
    this.importPending.set(null);
    this.importMode.set(null);
    this.authError.set('');
    this.clearSecrets();
    this.showPassword.set(false);
  }
  private groupsOf(summary: DataSummary): SummaryGroup[] {
    const groups = summaryGroups(summary);
    const exportedAt = new Date(summary.exported_at);
    if (!Number.isNaN(exportedAt.getTime())) {
      groups.splice(summary.source ? 1 : 0, 0, {
        title: 'Fichier',
        rows: [{ label: "Date d'exportation", value: exportedAt.toLocaleString(activeLocale()) }],
      });
    }
    return groups;
  }
  private clearSecrets(): void {
    this.password.set('');
    this.filePassword.set('');
  }
  private clearMessages(): void {
    this.errorText.set('');
    this.authError.set('');
    this.notice.set('');
  }
}
