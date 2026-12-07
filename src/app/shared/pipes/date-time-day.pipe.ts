import { Pipe, PipeTransform } from '@angular/core';
import { formatDateTimeDay } from '../utils/date';
@Pipe({ name: 'dateTimeDay', standalone: true })
export class DateTimeDayPipe implements PipeTransform {
  transform(iso: string | null | undefined): string {
    return iso ? formatDateTimeDay(iso) : '';
  }
}
