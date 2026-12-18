import { Injectable, signal } from '@angular/core';
import {
  getStoredDisplayName,
  getStoredUsername,
  setStoredDisplayName,
  setStoredUsername,
} from '../storage/local-storage';
export type UserRole = 'admin' | 'caissier' | 'comptoir';
export interface StoredIdentity {
  username: string;
  displayName: string;
}
@Injectable({ providedIn: 'root' })
export class SessionStore {
  readonly role = signal<UserRole | null>(null);
  private counterCredentials: { username: string; password: string } | null = null;
  private sessionToken: string | null = null;
  setCounterCredentials(username: string, password: string): void {
    this.counterCredentials = { username, password };
  }
  getCounterCredentials(): { username: string; password: string } | null {
    return this.counterCredentials;
  }
  clearCounterCredentials(): void {
    this.counterCredentials = null;
  }
  setSessionToken(token: string): void {
    this.sessionToken = token;
  }
  consumeSessionToken(): string | null {
    const token = this.sessionToken;
    this.sessionToken = null;
    return token;
  }
  setRole(role: UserRole | null): void {
    this.role.set(role);
  }
  private switching = false;
  /** Cashier identity kept aside while an admin identity is active (admin opened from the cashier). */
  private stashedIdentity: StoredIdentity | null = null;
  private saveIdentity(identity: StoredIdentity): void {
    setStoredUsername(identity.username);
    setStoredDisplayName(identity.displayName);
  }
  /** Puts the cashier identity back after an admin session opened from the cashier. */
  restoreIdentity(): void {
    if (!this.stashedIdentity) return;
    this.saveIdentity(this.stashedIdentity);
    this.stashedIdentity = null;
  }
  /**
   * Switches role then navigates. Role and identity are rolled back if the navigation does
   * not complete, so the active screen, the role and the acting user can never disagree.
   * identity: undefined = unchanged, an identity = act as that user, null = back to the cashier.
   */
  async switchRole(
    role: UserRole,
    navigate: () => Promise<boolean>,
    identity?: StoredIdentity | null,
  ): Promise<boolean> {
    if (this.switching) return false;
    this.switching = true;
    const previousRole = this.role();
    const previousIdentity: StoredIdentity = {
      username: getStoredUsername() ?? '',
      displayName: getStoredDisplayName() ?? '',
    };
    const previousStash = this.stashedIdentity;
    if (identity) {
      this.stashedIdentity ??= previousIdentity;
      this.saveIdentity(identity);
    } else if (identity === null) {
      this.restoreIdentity();
    }
    this.role.set(role);
    let done = false;
    try {
      done = await navigate();
    } catch (e) {
      console.error('role switch failed', e);
    } finally {
      this.switching = false;
    }
    if (!done) {
      if (this.role() === role) this.role.set(previousRole);
      if (identity !== undefined) {
        this.saveIdentity(previousIdentity);
        this.stashedIdentity = previousStash;
      }
    }
    return done;
  }
  isAuthenticated(): boolean {
    return this.role() !== null;
  }
}