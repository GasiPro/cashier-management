import { NgTemplateOutlet } from '@angular/common';
import { Component, OnDestroy, computed, signal } from '@angular/core';
import { relaunch } from '@tauri-apps/plugin-process';
import { APP_SLUG } from '../../../core/config/app.constants';
import { errorMessage } from '../../../core/error/error-messages';
import { activeLocale } from '../../../core/i18n/locale';
import { translate } from '../../../core/i18n/translate';
import { ipcSaveDialog } from '../../../core/ipc/tauri-ipc';
import {
  applyImport,
  inspectImport,
  pickImportFile,
  prepareExport,
  saveExportFile,
} from '../../../data/transfer/transfer.api';
import type { DataCategory, DataSummary } from '../../../data/transfer/transfer.model';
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
interface SummaryRow {
  label: string;
  value: string | number;
}
interface SummaryGroup {
  title: string;
  rows: SummaryRow[];
}
interface PendingExport {
  path: string;
  categories: DataCategory[];
  groups: SummaryGroup[];
}
interface PendingImport {
  path: string;
  groups: SummaryGroup[] | null;
}
const CATEGORIES: CategoryOption[] = [
  {
    id: 'users',
    label: 'Données utilisateurs',
    hint: 'Historique, journaux et toutes les informations liées aux utilisateurs.',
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
const RELAUNCH_DELAY_MS = 2000;
const EXPORT_ERROR = "Échec de l'exportation.";
const SAVE_ERROR = "Échec de l'enregistrement du fichier.";
const IMPORT_READ_ERROR = 'Fichier illisible.';
const IMPORT_ERROR = "Échec de l'importation.";
const MIN_FILE_PASSWORD_LEN = 8;
const LOCKED_OUT = /\d+\s*seconde\(s\)/;
function rawError(e: unknown, fallback: string): string {
  if (typeof e === 'string') return e.trim() || fallback;
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message).trim() || fallback;
  return fallback;
}
function describe(summary: DataSummary): SummaryGroup[] {
  const groups: SummaryGroup[] = [];
  const { users, application, business } = summary;
  if (users) {
    groups.push({
      title: 'Données utilisateurs',
      rows: [
        { label: 'Comptes', value: users.accounts },
        { label: 'Historique des connexions', value: users.connection_history },
        { label: 'Liste noire', value: users.blacklist },
      ],
    });
  }
  if (application) {
    const rows: SummaryRow[] = [{ label: "Profils d'affichage", value: application.display_profiles }];
    if (application.organization) rows.unshift({ label: 'Organisation', value: application.organization });
    groups.push({ title: "Données de l'application", rows });
  }
  if (business) {
    groups.push({
      title: 'Données commerciales',
      rows: [
        { label: 'Commandes', value: business.orders },
        { label: 'Tarifs existants', value: business.pricing_items },
        { label: 'Historique des prix', value: business.price_entries },
        { label: 'Articles en stock', value: business.stock_items },
        { label: 'Historique du stock', value: business.stock_history },
        { label: 'Rapports', value: business.reports },
      ],
    });
  }
  return groups;
}
@Component({
  imports: [Button, Modal, NgTemplateOutlet, PasswordInput, TranslatePipe],
  selector: 'app-admin-data',
  standalone: true,
  templateUrl: './data.page.html',
})
export class DataPage implements OnDestroy {
  readonly categories = CATEGORIES;
  readonly selected = signal<Record<DataCategory, boolean>>({
    users: false,
    application: false,
    business: false,
  });
  readonly canExport = computed(() => Object.values(this.selected()).some(Boolean));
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
  readonly canConfirmImport = computed(
    () => !this.busy() && !this.locked() && this.password().length > 0 && this.filePassword().length > 0,
  );
  readonly canInspectImport = computed(() => !this.busy() && this.filePassword().length > 0);
  readonly showPassword = signal(false);
  readonly notice = signal('');
  readonly restarting = signal(false);
  readonly exportPending = signal<PendingExport | null>(null);
  readonly importPending = signal<PendingImport | null>(null);
  private relaunchTimer: ReturnType<typeof setTimeout> | null = null;
  ngOnDestroy(): void {
    if (this.relaunchTimer !== null) {
      clearTimeout(this.relaunchTimer);
      this.relaunchTimer = null;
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
        defaultPath: `${APP_SLUG}-data-${new Date().toISOString().slice(0, 10)}.backup`,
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
      if (picked) this.importPending.set({ path: picked.path, groups: null });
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
      this.importPending.set({ path: pending.path, groups: this.groupsOf(summary) });
    } catch (e) {
      this.authError.set(rawError(e, IMPORT_READ_ERROR));
      this.filePassword.set('');
    } finally {
      this.busy.set(false);
    }
  }
  async confirmImport(): Promise<void> {
    const pending = this.importPending();
    if (!pending?.groups || !this.canConfirmImport()) return;
    this.authError.set('');
    this.busy.set(true);
    try {
      await applyImport(pending.path, this.password(), this.filePassword());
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
    this.notice.set(translate('Données importées.'));
    this.restarting.set(true);
    this.relaunchTimer = setTimeout(() => {
      void relaunch();
    }, RELAUNCH_DELAY_MS);
  }
  cancelImport(): void {
    if (this.busy()) return;
    this.importPending.set(null);
    this.authError.set('');
    this.clearSecrets();
    this.showPassword.set(false);
  }
  private groupsOf(summary: DataSummary): SummaryGroup[] {
    const groups = describe(summary);
    const exportedAt = new Date(summary.exported_at);
    if (!Number.isNaN(exportedAt.getTime())) {
      groups.unshift({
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
