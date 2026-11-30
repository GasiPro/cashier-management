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
  const { users, application, business } = summary;
  if (users) {
    groups.push({
      title: 'Données utilisateurs',
      rows: [
        { label: 'Comptes', value: users.accounts },
        { label: 'Historique des connexions', value: users.connection_history },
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
        { label: 'Historique des prix', value: business.price_entries },
        { label: 'Articles en stock', value: business.stock_items },
        { label: 'Historique du stock', value: business.stock_history },
        { label: 'Rapports', value: business.reports },
      ],
    });
  }
  return groups;
}
