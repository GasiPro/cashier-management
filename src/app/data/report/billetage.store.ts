import { Injectable, signal } from '@angular/core';
export interface BilletageTarget {
  day: string;
  theoretical: number;
}
@Injectable({ providedIn: 'root' })
export class BilletageStore {
  readonly verified = signal(false);
  /** Jour d'archive à compter (null = billetage du jour). */
  readonly target = signal<BilletageTarget | null>(null);
  /** Incrémenté après chaque billetage enregistré. */
  readonly submitted = signal(0);
}
