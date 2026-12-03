import { Pipe, PipeTransform, inject } from '@angular/core';
import { translate } from '../../core/i18n/translate';
import { RemovedStore } from '../../data/removed/removed.store';
function marked(name: string): string {
  return `${name} (${translate('supprimé')})`;
}
@Pipe({ name: 'removedUser', standalone: true, pure: false })
export class RemovedUserPipe implements PipeTransform {
  private readonly removed = inject(RemovedStore);
  transform(name: string | null | undefined, id = ''): string {
    const value = name ?? '';
    return value && this.removed.isUser(value, id) ? marked(value) : value;
  }
}
@Pipe({ name: 'removedItem', standalone: true, pure: false })
export class RemovedItemPipe implements PipeTransform {
  private readonly removed = inject(RemovedStore);
  transform(label: string | null | undefined, id = ''): string {
    const value = label ?? '';
    return value && this.removed.isItem(id) ? marked(value) : value;
  }
}