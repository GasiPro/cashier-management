import { Component, HostListener, computed, inject, signal } from '@angular/core';
import { SessionStore } from '../../../core/auth/session.store';
import { InternetStore } from '../../../data/internet/internet.store';
import { TranslatePipe } from '../../pipes/translate.pipe';
type InternetTone = 'online' | 'unreachable' | 'offline';
const PILL = 'inline-flex items-center gap-1.5 text-xs font-medium border rounded-full px-2.5 py-1';
const TONES: Record<InternetTone, { pill: string; dot: string }> = {
  online: { pill: 'text-emerald-700 bg-emerald-50 border-emerald-200', dot: 'bg-emerald-500' },
  unreachable: { pill: 'text-amber-700 bg-amber-50 border-amber-200', dot: 'bg-amber-500' },
  offline: { pill: 'text-gray-600 bg-gray-50 border-gray-200', dot: 'bg-gray-400' },
};
@Component({
  imports: [TranslatePipe],
  selector: 'app-internet-status',
  standalone: true,
  templateUrl: './internet-status.html',
  host: { class: 'inline-flex flex-shrink-0' },
})
export class InternetIndicator {
  readonly store = inject(InternetStore);
  private readonly session = inject(SessionStore);
  readonly isAdmin = computed(() => this.session.role() === 'admin');
  readonly open = signal(false);
  readonly tone = computed<InternetTone>(() => {
    const status = this.store.status();
    if (status?.online) return 'online';
    return status?.enabled ? 'unreachable' : 'offline';
  });
  readonly pillClass = computed(() => `${PILL} ${TONES[this.tone()].pill}`);
  readonly dotClass = computed(
    () => `w-1.5 h-1.5 rounded-full ${TONES[this.tone()].dot}${this.store.busy() ? ' animate-pulse' : ''}`,
  );
  toggleMenu(): void {
    this.open.update((v) => !v);
  }
  @HostListener('document:keydown.escape')
  closeMenu(): void {
    this.open.set(false);
  }
}
