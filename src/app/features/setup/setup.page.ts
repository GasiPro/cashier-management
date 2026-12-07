import { Component, OnDestroy, OnInit, WritableSignal, computed, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ModeStore } from '../../core/auth/mode.store';
import {
  CONTACT_EMAIL,
  MAX_DISPLAY_NAME_LEN,
  MAX_USERNAME_LEN,
  MIN_PASSWORD_LEN,
} from '../../core/config/app.constants';
import { initDateTimeSettings } from '../../core/display/datetime-settings';
import { errorMessage } from '../../core/error/error-messages';
import { localeSelection, setLocaleSelection } from '../../core/i18n/locale';
import { ipcEndSetup } from '../../core/ipc/tauri-ipc';
import { createInitialAdmin } from '../../data/account/account.api';
import { OrganizationStore } from '../../data/settings/organization.store';
import { DEFAULT_LOCALE_SETTINGS, LANGUAGE_CHOICES } from '../../data/settings/locale.model';
import { activate, getActivated, setLocale } from '../../data/settings/settings.api';
import {
  AppMode,
  Organization,
  PHONE_REGIONS,
} from '../../data/settings/settings.model';
import { inspectRestore, pickImportFile, restoreImport } from '../../data/transfer/transfer.api';
import type { DataSummary } from '../../data/transfer/transfer.model';
import { summaryGroups, type SummaryGroup } from '../../data/transfer/transfer.summary';
import { PasswordInput } from '../../shared/ui/password-input/password-input';
import { withRetryCountdown } from '../../shared/utils/retry-countdown';
import { credentialsRuleError, formatPhone, isValidEmail, isValidPhone } from '../../shared/utils/validators';
import { TranslatePipe } from '../../shared/pipes/translate.pipe';
import { translate } from '../../core/i18n/translate';
type SetupStep =
  | 'language'
  | 'key'
  | 'organization'
  | 'admin'
  | 'mode'
  | 'file'
  | 'filePassword'
  | 'summary'
  | 'login';
type SetupFlow = 'choose' | 'install' | 'restore';
interface StepInfo {
  id: SetupStep;
  label: string;
}
interface FlowChoice {
  value: Exclude<SetupFlow, 'choose'>;
  title: string;
  description: string;
}
interface ModeChoice {
  value: AppMode;
  label: string;
  title: string;
  description: string;
}
const LAUNCH_MIN_DELAY_MS = 6000;
const CONTACT_CLOSE_DELAY_MS = 10_000;
const KEY_SEGMENT_COUNT = 4;
const KEY_SEGMENT_LEN = 4;
const OTHER_PREFIX = 'other';
const MAX_ORGANIZATION_NAME_LEN = 60;
function cleanKey(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '');
}
@Component({
  selector: 'app-setup',
  standalone: true,
  imports: [PasswordInput, TranslatePipe],
  templateUrl: './setup.page.html',
})
export class SetupPage implements OnInit, OnDestroy {
  readonly installSteps: StepInfo[] = [
    { id: 'language', label: 'Langue' },
    { id: 'key', label: 'Clé de produit' },
    { id: 'organization', label: 'Organisation' },
    { id: 'admin', label: 'Administrateur' },
    { id: 'mode', label: 'Type de poste' },
  ];
  readonly restoreSteps: StepInfo[] = [
    { id: 'file', label: 'Fichier' },
    { id: 'filePassword', label: 'Mot de passe' },
    { id: 'summary', label: 'Résumé' },
    { id: 'login', label: 'Connexion' },
  ];
  readonly flowChoices: FlowChoice[] = [
    {
      value: 'install',
      title: 'Nouvelle installation',
      description: 'Configurez cet ordinateur étape par étape.',
    },
    {
      value: 'restore',
      title: 'Restaurer une sauvegarde',
      description: 'Reprenez une installation à partir d\'un fichier de sauvegarde.',
    },
  ];
  readonly choices: ModeChoice[] = [
    {
      value: 'caisse',
      label: 'Poste principal',
      title: 'Caisse',
      description: 'Caissier et administration. Ce poste héberge le serveur auquel les comptoirs se connectent.',
    },
    {
      value: 'comptoir',
      label: 'Poste service',
      title: 'Comptoir',
      description: 'Saisie des commandes clients, envoyées à la caisse par le réseau.',
    },
  ];
  readonly languageChoices = LANGUAGE_CHOICES;
  readonly regions = PHONE_REGIONS;
  readonly otherPrefix = OTHER_PREFIX;
  readonly maxNameLen = MAX_ORGANIZATION_NAME_LEN;
  readonly maxUsernameLen = MAX_USERNAME_LEN;
  readonly maxDisplayNameLen = MAX_DISPLAY_NAME_LEN;
  readonly minPasswordLen = MIN_PASSWORD_LEN;
  readonly contactEmail = CONTACT_EMAIL;
  readonly segmentIndexes = Array.from({ length: KEY_SEGMENT_COUNT }, (_, i) => i);
  readonly ready = signal(false);
  readonly stepIndex = signal(0);
  readonly busy = signal(false);
  readonly launching = signal(false);
  readonly error = signal('');
  readonly segments = signal<string[]>(this.segmentIndexes.map(() => ''));
  readonly keyValidated = signal(false);
  readonly showContact = signal(false);
  readonly copied = signal(false);
  readonly orgName = signal('');
  readonly orgEmail = signal('');
  readonly prefixChoice = signal(OTHER_PREFIX);
  readonly customPrefix = signal('+');
  readonly phoneNumber = signal('');
  readonly adminDisplayName = signal('');
  readonly adminUsername = signal('');
  readonly adminPassword = signal('');
  readonly adminPasswordConfirm = signal('');
  readonly showAdminPassword = signal(false);
  readonly selectedMode = signal<AppMode | null>(null);
  readonly flow = signal<SetupFlow>('choose');
  readonly selectedFlow = signal<Exclude<SetupFlow, 'choose'> | null>(null);
  readonly importPath = signal('');
  readonly filePassword = signal('');
  readonly showFilePassword = signal(false);
  readonly summary = signal<SummaryGroup[]>([]);
  readonly missingSections = signal<string[]>([]);
  readonly restoreUsername = signal('');
  readonly restorePassword = signal('');
  readonly showRestorePassword = signal(false);
  readonly errorText = withRetryCountdown(this.error);
  readonly fileName = computed(() => this.importPath().split(/[\\/]/).pop() ?? '');
  readonly language = computed(() => localeSelection().language);
  /** Full key in the XXXX-XXXX-XXXX-XXXX form expected by the backend; the dashes are added here, never typed. */
  readonly productKey = computed(() => this.segments().join('-'));
  readonly isKeyComplete = computed(() => this.segments().every((s) => s.length === KEY_SEGMENT_LEN));
  readonly phonePrefix = computed(() =>
    this.prefixChoice() === OTHER_PREFIX ? this.customPrefix() : this.prefixChoice(),
  );
  readonly steps = computed(() => (this.flow() === 'restore' ? this.restoreSteps : this.installSteps));
  readonly currentStep = computed(() => this.steps()[this.stepIndex()].id);
  readonly isLastStep = computed(() => this.stepIndex() === this.steps().length - 1);
  readonly canNext = computed(() => {
    if (this.flow() === 'choose') return this.selectedFlow() !== null;
    switch (this.currentStep()) {
      case 'key':
        return this.keyValidated() || this.isKeyComplete();
      case 'mode':
        return this.selectedMode() !== null;
      case 'file':
        return this.importPath() !== '';
      case 'filePassword':
        return this.filePassword().length > 0;
      case 'summary':
        return this.missingSections().length === 0;
      case 'login':
        return this.restoreUsername().trim() !== '' && this.restorePassword() !== '';
      default:
        return true;
    }
  });
  private contactTimer: ReturnType<typeof setTimeout> | null = null;
  constructor(
    private router: Router,
    private modeStore: ModeStore,
    private organization: OrganizationStore,
  ) {}
  async ngOnInit(): Promise<void> {
    try {
      this.keyValidated.set(await getActivated());
    } catch (e) {
      console.error('failed to read activation status', e);
    }
    const saved = await this.organization.load();
    if (saved) this.fillOrganization(saved);
    else this.prefixChoice.set(this.detectPrefix());
    setLocaleSelection(DEFAULT_LOCALE_SETTINGS);
    this.ready.set(true);
  }
  ngOnDestroy(): void {
    this.clearContactTimer();
  }
  setField(field: WritableSignal<string>, event: Event): void {
    field.set((event.target as HTMLInputElement).value);
    this.error.set('');
  }
  onSegmentInput(index: number, event: Event): void {
    const input = event.target as HTMLInputElement;
    const value = cleanKey(input.value).slice(0, KEY_SEGMENT_LEN);
    input.value = value;
    this.segments.update((list) => list.map((s, i) => (i === index ? value : s)));
    this.error.set('');
    if (value.length === KEY_SEGMENT_LEN && index < KEY_SEGMENT_COUNT - 1) {
      this.focusSegment(index + 1);
    }
  }
  onSegmentKeydown(index: number, event: KeyboardEvent): void {
    if (event.key === 'Backspace' && index > 0 && (event.target as HTMLInputElement).value === '') {
      event.preventDefault();
      this.focusSegment(index - 1);
    }
  }
  /** A pasted key (with or without dashes) is spread over the four segments. */
  onPaste(event: ClipboardEvent): void {
    event.preventDefault();
    const text = cleanKey(event.clipboardData?.getData('text') ?? '').slice(0, KEY_SEGMENT_COUNT * KEY_SEGMENT_LEN);
    if (!text) return;
    this.segments.set(this.segmentIndexes.map((i) => text.slice(i * KEY_SEGMENT_LEN, (i + 1) * KEY_SEGMENT_LEN)));
    this.error.set('');
    this.focusSegment(Math.min(Math.floor(text.length / KEY_SEGMENT_LEN), KEY_SEGMENT_COUNT - 1));
  }
  /** Opens the contact message and (re)starts its auto-close countdown. */
  requestKey(): void {
    this.copied.set(false);
    this.showContact.set(true);
    this.startContactTimer();
  }
  async copyEmail(): Promise<void> {
    try {
      await navigator.clipboard.writeText(CONTACT_EMAIL);
      this.copied.set(true);
    } catch (e) {
      console.error('failed to copy email', e);
    }
    this.startContactTimer();
  }
  selectLanguage(code: string): void {
    if (this.busy()) return;
    setLocaleSelection({ language: code, region: localeSelection().region });
    this.error.set('');
  }
  selectMode(value: AppMode): void {
    if (this.busy()) return;
    this.selectedMode.set(value);
    this.error.set('');
  }
  selectFlow(value: Exclude<SetupFlow, 'choose'>): void {
    if (this.busy()) return;
    this.selectedFlow.set(value);
    this.error.set('');
  }
  async pickFile(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const picked = await pickImportFile();
      if (picked) {
        this.importPath.set(picked.path);
        this.filePassword.set('');
      }
    } catch (e) {
      console.error('failed to pick backup file', e);
      this.error.set(errorMessage(e, translate('Fichier illisible.')));
    } finally {
      this.busy.set(false);
    }
  }
  previous(): void {
    if (this.busy() || this.flow() === 'choose') return;
    this.error.set('');
    if (this.stepIndex() > 0) {
      this.stepIndex.update((i) => i - 1);
      return;
    }
    this.resetRestore();
    this.flow.set('choose');
  }
  async next(event: Event): Promise<void> {
    event.preventDefault();
    if (this.busy() || !this.canNext()) return;
    this.error.set('');
    if (this.flow() === 'choose') {
      this.startFlow();
      return;
    }
    this.busy.set(true);
    try {
      switch (this.currentStep()) {
        case 'language':
          await this.submitLanguage();
          break;
        case 'key':
          await this.submitKey();
          break;
        case 'organization':
          await this.submitOrganization();
          break;
        case 'admin':
          await this.submitAdmin();
          break;
        case 'mode':
          await this.submitMode();
          break;
        case 'file':
          this.go('filePassword');
          break;
        case 'filePassword':
          await this.submitFilePassword();
          break;
        case 'summary':
          this.go('login');
          break;
        case 'login':
          await this.submitRestore();
          break;
      }
    } finally {
      this.busy.set(false);
    }
  }
  private startFlow(): void {
    const choice = this.selectedFlow();
    if (!choice) return;
    this.stepIndex.set(0);
    this.flow.set(choice);
  }
  private async submitFilePassword(): Promise<void> {
    let backup: DataSummary;
    try {
      backup = await inspectRestore(this.importPath(), this.filePassword());
    } catch (e) {
      console.error('failed to read backup', e);
      this.filePassword.set('');
      this.error.set(errorMessage(e, translate('Fichier illisible.')));
      return;
    }
    this.summary.set(this.summaryOf(backup));
    this.missingSections.set(this.missingOf(backup));
    this.go('summary');
  }
  private async submitRestore(): Promise<void> {
    try {
      await restoreImport(
        this.importPath(),
        this.restoreUsername().trim(),
        this.restorePassword(),
        this.filePassword(),
      );
    } catch (e) {
      console.error('failed to restore backup', e);
      this.restorePassword.set('');
      this.error.set(errorMessage(e, translate('Échec de l\'importation.')));
      return;
    }
    this.resetRestore();
    await Promise.all([initDateTimeSettings(), this.organization.load(), this.modeStore.load()]);
    await this.launch();
  }
  private async submitLanguage(): Promise<void> {
    try {
      await setLocale(localeSelection());
    } catch (e) {
      console.error('failed to save language', e);
      this.error.set(errorMessage(e, translate('Échec de l\'enregistrement. Réessayez.')));
      return;
    }
    this.go('key');
  }
  private async submitKey(): Promise<void> {
    if (!this.keyValidated()) {
      try {
        if (!(await activate(this.productKey()))) {
          this.error.set(translate('Clé de produit invalide'));
          return;
        }
      } catch (e) {
        console.error('activation failed', e);
        this.error.set(translate('Activation impossible. Veuillez réessayer.'));
        return;
      }
      this.keyValidated.set(true);
    }
    this.clearContactTimer();
    this.showContact.set(false);
    this.go('organization');
  }
  private async submitOrganization(): Promise<void> {
    const problem = this.organizationProblem();
    if (problem) {
      this.error.set(problem);
      return;
    }
    try {
      await this.organization.save({
        name: this.orgName().trim(),
        email: this.orgEmail().trim(),
        phone: formatPhone(this.phonePrefix(), this.phoneNumber()),
      });
    } catch (e) {
      console.error('failed to save organization', e);
      this.error.set(errorMessage(e, translate('Impossible d\'enregistrer l\'organisation. Veuillez réessayer.')));
      return;
    }
    if (await this.modeStore.load()) {
      await this.launch();
      return;
    }
    this.go('admin');
  }
  private async submitAdmin(): Promise<void> {
    const problem = this.adminProblem();
    if (problem) {
      this.error.set(problem);
      return;
    }
    try {
      await createInitialAdmin({
        username: this.adminUsername().trim(),
        password: this.adminPassword(),
        display_name: this.adminDisplayName().trim(),
      });
    } catch (e) {
      console.error('failed to create initial admin', e);
      this.error.set(errorMessage(e, translate('Impossible de créer l\'administrateur. Veuillez réessayer.')));
      return;
    }
    this.go('mode');
  }
  private async submitMode(): Promise<void> {
    const value = this.selectedMode();
    if (!value) return;
    try {
      await this.modeStore.choose(value);
    } catch (e) {
      console.error('failed to set app mode', e);
      this.error.set(errorMessage(e, translate('Impossible d\'enregistrer le mode. Veuillez réessayer.')));
      return;
    }
    await this.launch();
  }
  private go(id: SetupStep): void {
    this.stepIndex.set(this.steps().findIndex((s) => s.id === id));
  }
  private async launch(): Promise<void> {
    this.launching.set(true);
    await new Promise<void>((resolve) => setTimeout(resolve, LAUNCH_MIN_DELAY_MS));
    try {
      await ipcEndSetup();
    } catch (e) {
      console.error('failed to leave setup window', e);
    }
    await this.router.navigate(['/login'], { replaceUrl: true });
  }
  private summaryOf(backup: DataSummary): SummaryGroup[] {
    const groups = summaryGroups(backup);
    const mode = backup.application?.mode;
    if (mode) {
      groups.splice(backup.source ? 1 : 0, 0, {
        title: 'Installation',
        rows: [{ label: 'Type de poste', value: translate(mode === 'caisse' ? 'Caisse' : 'Comptoir') }],
      });
    }
    return groups;
  }
  /** A backup can be restored only when it holds the users, the application setup and the business data. */
  private missingOf(backup: DataSummary): string[] {
    const { users, application, business } = backup;
    const missing: string[] = [];
    if (!users) missing.push(translate('Données utilisateurs'));
    if (!application?.activated || !application.has_product_key || !application.mode || !application.organization) {
      missing.push(translate('Données de l\'application'));
    }
    if (!business) missing.push(translate('Données commerciales'));
    return missing;
  }
  private resetRestore(): void {
    this.importPath.set('');
    this.filePassword.set('');
    this.showFilePassword.set(false);
    this.summary.set([]);
    this.missingSections.set([]);
    this.restoreUsername.set('');
    this.restorePassword.set('');
    this.showRestorePassword.set(false);
  }
  private organizationProblem(): string {
    if (!this.orgName().trim()) return translate('Veuillez saisir le nom de l\'organisation.');
    if (!isValidEmail(this.orgEmail())) return translate('Adresse e-mail invalide.');
    if (!isValidPhone(this.phonePrefix(), this.phoneNumber())) return translate('Numéro de téléphone invalide.');
    return '';
  }
  private adminProblem(): string {
    const displayName = this.adminDisplayName().trim();
    if (!displayName) return translate('Veuillez saisir le nom affiché.');
    if (displayName.length > MAX_DISPLAY_NAME_LEN) {
      return translate('Le nom affiché ne peut pas dépasser {MAX_DISPLAY_NAME_LEN} caractères.', { MAX_DISPLAY_NAME_LEN: MAX_DISPLAY_NAME_LEN });
    }
    const rule = credentialsRuleError(this.adminUsername().trim(), this.adminPassword());
    if (rule) return rule;
    return this.adminPassword() === this.adminPasswordConfirm() ? '' : translate('Les mots de passe ne correspondent pas.');
  }
  private fillOrganization(saved: Organization): void {
    this.orgName.set(saved.name);
    this.orgEmail.set(saved.email);
    const [prefix = '', ...number] = saved.phone.split(' ');
    if (PHONE_REGIONS.some((region) => region.prefix === prefix)) {
      this.prefixChoice.set(prefix);
    } else {
      this.prefixChoice.set(OTHER_PREFIX);
      this.customPrefix.set(prefix || '+');
    }
    this.phoneNumber.set(number.join(''));
  }
  private detectPrefix(): string {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const code = new Intl.Locale(navigator.language).region;
    const region =
      PHONE_REGIONS.find((r) => r.zones.includes(zone)) ?? PHONE_REGIONS.find((r) => !!code && r.codes.includes(code));
    return region?.prefix ?? OTHER_PREFIX;
  }
  private focusSegment(index: number): void {
    document.getElementById(`key-seg-${index}`)?.focus();
  }
  private startContactTimer(): void {
    this.clearContactTimer();
    this.contactTimer = setTimeout(() => {
      this.showContact.set(false);
      this.contactTimer = null;
    }, CONTACT_CLOSE_DELAY_MS);
  }
  private clearContactTimer(): void {
    if (this.contactTimer) clearTimeout(this.contactTimer);
    this.contactTimer = null;
  }
}
