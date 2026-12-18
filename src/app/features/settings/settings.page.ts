import { Component, OnInit, OnDestroy, signal } from '@angular/core';
import { clockNow, formatClockTime } from '../../core/display/datetime-settings';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { invoke } from '@tauri-apps/api/core';
import { SessionStore } from '../../core/auth/session.store';
import { errorMessage } from '../../core/error/error-messages';
import { getStoredDisplayName, getStoredUsername } from '../../core/storage/local-storage';
import { BottomBar } from '../../layouts/main-layout/bottom-bar/bottom-bar';
import { LeftSidebar } from '../../layouts/main-layout/sidebar/sidebar';
import { Navbar } from '../../layouts/main-layout/navbar/navbar';
import { AdminModal } from '../login/components/admin-modal/admin-modal';
import { TranslatePipe } from '../../shared/pipes/translate.pipe';
import { translate } from '../../core/i18n/translate';
interface AdminAuthResult {
  success: boolean;
  account?: { user_type: string; display_name?: string | null } | null;
  error?: string | null;
}
@Component({
  selector: 'app-settings',
  standalone: true,
  imports: [CommonModule, Navbar, LeftSidebar, BottomBar, TranslatePipe, AdminModal],
  templateUrl: './settings.page.html'
})
export class SettingsPage implements OnInit, OnDestroy {
  username = getStoredUsername() ?? translate('Caisse');
  private displayName = getStoredDisplayName() ?? '';
  /** Name shown in the navbar — the account display name when one exists, otherwise the username. */
  get displayLabel(): string {
    return this.displayName.trim() ? this.displayName : this.username;
  }
  currentTime = signal('');
  private clockInterval?: ReturnType<typeof setInterval>;
  showAdminModal = signal(false);
  adminUsername = signal('');
  adminPassword = signal('');
  showAdminPassword = signal(false);
  authenticatingAdmin = signal(false);
  adminError = signal('');
  constructor(
    private router: Router,
    private session: SessionStore,
  ) {}
  ngOnInit(): void {
    this.tick();
    this.clockInterval = setInterval(() => this.tick(), 1000);
  }
  ngOnDestroy(): void {
    if (this.clockInterval) {
      clearInterval(this.clockInterval);
    }
  }
  private tick(): void {
    this.currentTime.set(formatClockTime(clockNow()));
  }
  goBack(): void {
    this.router.navigate(['/caissier']);
  }
  goToDisplaySettings(): void {
    this.router.navigate(['/affichage']);
  }
  goToProfile(): void {
    this.router.navigate(['/profil']);
  }
  canOpenAdmin(): boolean {
    return this.session.role() === 'caissier';
  }
  openAdminModal(): void {
    this.adminUsername.set('');
    this.adminPassword.set('');
    this.showAdminPassword.set(false);
    this.adminError.set('');
    this.showAdminModal.set(true);
  }
  closeAdminModal(): void {
    if (this.authenticatingAdmin()) return;
    this.showAdminModal.set(false);
    this.adminUsername.set('');
    this.adminPassword.set('');
    this.adminError.set('');
  }
  /** Verifies admin credentials, then switches the role without touching the cashier socket. */
  async submitAdminLogin(): Promise<void> {
    if (this.authenticatingAdmin()) return;
    const username = this.adminUsername().trim();
    const password = this.adminPassword();
    if (!username || !password) {
      this.adminError.set(translate('Identifiant et mot de passe requis.'));
      return;
    }
    this.adminError.set('');
    this.authenticatingAdmin.set(true);
    try {
      const result = await invoke<AdminAuthResult>('auth', {
        command: { method: 'admin', username, password },
      });
      if (!result.success || !result.account) {
        this.adminError.set(result.error ?? translate('Identifiants invalides.'));
        return;
      }
      if (result.account.user_type !== 'admin') {
        this.adminError.set(translate('Ce compte n\'a pas les droits administrateur.'));
        return;
      }
      const opened = await this.session.switchRole('admin', () => this.router.navigate(['/admin']), {
        username,
        displayName: result.account.display_name ?? '',
      });
      if (!opened) {
        this.adminError.set(translate('Échec de la connexion. Réessayez.'));
        return;
      }
      this.showAdminModal.set(false);
      this.adminUsername.set('');
      this.adminPassword.set('');
    } catch (e) {
      console.error('auth failed', e);
      this.adminError.set(errorMessage(e, translate('Identifiants invalides.')));
    } finally {
      this.authenticatingAdmin.set(false);
    }
  }
}