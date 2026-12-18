import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AppMode } from '../../data/settings/settings.model';
import { WsRegistration } from './ws-registration';
import { ModeStore } from './mode.store';
export const modeGuard =
  (allowed: AppMode): CanActivateFn =>
  async () => {
    const store = inject(ModeStore);
    const router = inject(Router);
    const registration = inject(WsRegistration);
    const mode = await store.load();
    // Solo: a cashier machine may open the counter UI while its cashier socket is live.
    const solo = allowed === 'comptoir' && mode === 'caisse' && registration.isCashierRegistered();
    return mode === allowed || solo ? true : router.createUrlTree(['/login']);
  };
