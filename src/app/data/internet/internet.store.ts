import { Injectable, computed, signal } from '@angular/core';
import { errorMessage } from '../../core/error/error-messages';
import { WsClient } from '../../core/realtime/ws-client';
import { retryInternet, setInternet } from './internet.api';
import type { InternetStatus } from './internet.model';
const ACTION_ERROR = 'Action impossible. Veuillez réessayer.';
@Injectable({ providedIn: 'root' })
export class InternetStore {
  readonly status = signal<InternetStatus | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly online = computed(() => this.status()?.online === true);
  constructor(ws: WsClient) {
    ws.getMessages().subscribe((msg) => {
      if (msg.type === 'internet') {
        this.status.set(msg.data);
      }
    });
    ws.onClosed().subscribe(() => this.status.set(null));
  }
  setEnabled(value: boolean): Promise<void> {
    return this.run(() => setInternet(value));
  }
  retry(): Promise<void> {
    return this.run(() => retryInternet());
  }
  private async run(action: () => Promise<InternetStatus>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      this.status.set(await action());
    } catch (e) {
      this.error.set(errorMessage(e, ACTION_ERROR));
    } finally {
      this.busy.set(false);
    }
  }
}
