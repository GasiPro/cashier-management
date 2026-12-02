import type { DataSummary } from './transfer.model';
export interface SummaryRow {
  label: string;
  value: string | number;
}
export interface SummaryGroup {
  title: string;
  rows: SummaryRow[];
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
        { label: 'Liste noire', value: users.blacklist },
      ],
    });
  }
  if (application) {
    const rows: SummaryRow[] = [{ label: "Profils d'affichage", value: application.display_profiles }];
    if (application.organization) rows.unshift({ label: 'Organisation', value: application.organization });
    groups.push({ title: "Données de l'application", rows });
  }
  if (business) {
    groups.push({
      title: 'Données commerciales',
      rows: [
        { label: 'Commandes', value: business.orders },
        { label: 'Tarifs existants', value: business.pricing_items },
        { label: 'Articles en stock', value: business.stock_items },
        { label: 'Rapports', value: business.reports },
      ],
    });
  }
  return groups;
}
