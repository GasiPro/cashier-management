import { Injectable, inject, signal } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs/operators';
import { translate } from '../../core/i18n/translate';
import { getRemovedLinks } from './removed.api';
import type { RemovedLinks } from './removed.model';
const NONE: RemovedLinks = { users: [], items: [], orders: [] };
export function markRemoved(text: string): string {
  return `${text} (${translate('supprimé')})`;
}
@Injectable({ providedIn: 'root' })
export class RemovedStore {
  private readonly links = signal<RemovedLinks>(NONE);
  constructor() {
    inject(Router)
      .events.pipe(filter((event) => event instanceof NavigationEnd))
      .subscribe(() => void this.refresh());
    void this.refresh();
  }
  async refresh(): Promise<void> {
    try {
      const next = await getRemovedLinks();
      if (JSON.stringify(next) !== JSON.stringify(this.links())) this.links.set(next);
    } catch (e) {
      console.error('failed to load removed names', e);
    }
  }
  isUser(username: string, id = ''): boolean {
    return this.links().users.some(
      (user) => (id !== '' && user.id === id) || user.username.toLowerCase() === username.toLowerCase(),
    );
  }
  isItem(id: string): boolean {
    return id !== '' && this.links().items.some((item) => item.id === id);
  }
  isOrder(id: number): boolean {
    return this.links().orders.some((order) => order.id === id);
  }
  isOrderGroup(groupId: number): boolean {
    return this.links().orders.some((order) => order.group_id === groupId);
  }
  markUser(username: string, id = ''): string {
    return username && this.isUser(username, id) ? markRemoved(username) : username;
  }
}
