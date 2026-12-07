import { Pipe, PipeTransform, inject } from '@angular/core';
import { RemovedStore, markRemoved } from '../../data/removed/removed.store';
@Pipe({ name: 'removedUser', standalone: true, pure: false })
export class RemovedUserPipe implements PipeTransform {
  private readonly removed = inject(RemovedStore);
  transform(name: string | null | undefined, id = ''): string {
    const value = name ?? '';
    return value && this.removed.isUser(value, id) ? markRemoved(value) : value;
  }
}
@Pipe({ name: 'removedItem', standalone: true, pure: false })
export class RemovedItemPipe implements PipeTransform {
  private readonly removed = inject(RemovedStore);
  transform(label: string | null | undefined, id = ''): string {
    const value = label ?? '';
    return value && this.removed.isItem(id) ? markRemoved(value) : value;
  }
}
@Pipe({ name: 'removedOrder', standalone: true, pure: false })
export class RemovedOrderPipe implements PipeTransform {
  private readonly removed = inject(RemovedStore);
  transform(text: string | number | null | undefined, id: number | null | undefined, group = false): string {
    const value = text === null || text === undefined ? '' : String(text);
    if (!value || id === null || id === undefined) return value;
    return (group ? this.removed.isOrderGroup(id) : this.removed.isOrder(id)) ? markRemoved(value) : value;
  }
}
