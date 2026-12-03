import { Injectable, inject, signal } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs/operators';
import { getRemovedLinks } from './removed.api';
import type { RemovedLinks } from './removed.model';
const NONE: RemovedLinks = { users: [], items: [] };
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
}