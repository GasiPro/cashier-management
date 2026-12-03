import { translate } from '../../core/i18n/translate';
import type { DataSummary } from './transfer.model';
export interface SummaryRow {
  label: string;
  value: string | number;
}
export interface SummaryGroup {
  title: string;
  rows: SummaryRow[];
}
const LANGUAGE_NAMES: Record<string, string> = { fr: 'Français', en: 'English' };
const DATE_FORMATS: Record<string, string> = {
  long: 'Long',
  dmy: 'JJ/MM/AAAA',
  mdy: 'MM/JJ/AAAA',
  ymd: 'AAAA/MM/JJ',
};
function yesNo(value: boolean): string {
  return translate(value ? 'Oui' : 'Non');
}
function utcOffset(secs: number): string {
  const abs = Math.abs(secs);
  const hours = String(Math.floor(abs / 3600)).padStart(2, '0');
  const minutes = String(Math.floor((abs % 3600) / 60)).padStart(2, '0');
  return `UTC${secs < 0 ? '-' : '+'}${hours}:${minutes}`;
}
export function summaryGroups(summary: DataSummary): SummaryGroup[] {
  const groups: SummaryGroup[] = [];
  const { users, application, business, source } = summary;
  if (source) {
    const rows: SummaryRow[] = [{ label: 'Utilisateur', value: source.username }];
    if (source.display_name) rows.push({ label: 'Nom', value: source.display_name });
    if (source.device) rows.unshift({ label: 'Appareil', value: source.device });
    groups.push({ title: 'Provenance', rows });
  }
  if (users) {
    groups.push({
      title: 'Données utilisateurs',
      rows: [
        { label: 'Comptes', value: users.accounts },
        { label: "Profils d'affichage", value: users.display_profiles },
        { label: 'Liste noire', value: users.blacklist },
      ],
    });
  }
  if (application) {
    const { organization, locale, datetime } = application;
    const rows: SummaryRow[] = [];
    if (organization) {
      rows.push(
        { label: 'Organisation', value: organization.name },
        { label: 'E-mail', value: organization.email },
        { label: 'Téléphone', value: organization.phone },
      );
    }
    rows.push(
      { label: 'Mode', value: application.mode ? translate(application.mode === 'caisse' ? 'Caisse' : 'Comptoir') : '-' },
      { label: 'Activation', value: yesNo(application.activated) },
      { label: 'Clé de produit', value: yesNo(application.has_product_key) },
      { label: 'Appareils connectés maximum', value: application.max_connected_devices },
      { label: 'Port personnalisé', value: application.custom_port ?? translate('Par défaut') },
      { label: 'Accès Internet', value: yesNo(application.internet_enabled) },
      { label: 'Langue', value: LANGUAGE_NAMES[locale.language] ?? locale.language },
      { label: 'Région', value: locale.region === 'OTHER' ? translate('Autre') : locale.region },
      { label: 'Fuseau horaire', value: datetime.auto ? translate('Automatique') : datetime.timezone },
      { label: "Format de l'heure", value: translate(datetime.hour12 ? '12 heures' : '24 heures') },
      { label: 'Format de la date', value: translate(DATE_FORMATS[datetime.dateFormat] ?? datetime.dateFormat) },
      { label: "Décalage de l'horloge", value: `${datetime.offsetSecs} s` },
      { label: 'Décalage UTC', value: utcOffset(datetime.utcOffsetSecs) },
      { label: 'Liste noire IP', value: application.blacklist },
    );
    groups.push({ title: "Données de l'application", rows });
  }
  if (business) {
    groups.push({
      title: 'Données commerciales',
      rows: [
        { label: 'Commandes', value: business.orders },
        { label: 'Commandes en attente', value: business.orders_pending },
        { label: 'Commandes payées', value: business.orders_paid },
        { label: 'Commandes rejetées', value: business.orders_rejected },
        { label: 'Prochain numéro de commande', value: business.next_order_id },
        { label: 'Prochain numéro de groupe', value: business.next_group_id },
        { label: 'Tarifs existants', value: business.pricing_items },
        { label: 'Catégories de tarifs', value: business.pricing_categories },
        { label: 'Tarifs disponibles', value: business.pricing_available },
        { label: 'Prix modifiables', value: business.pricing_editable },
        { label: 'Majorations et réductions', value: business.pricing_rules },
        { label: 'Devise', value: business.currency },
        { label: 'Devises personnalisées', value: business.custom_currencies },
        { label: 'Coupures', value: business.denominations },
        { label: 'Articles en stock', value: business.stock_items },
        { label: 'Rapports', value: business.reports },
      ],
    });
  }
  return groups;
}
