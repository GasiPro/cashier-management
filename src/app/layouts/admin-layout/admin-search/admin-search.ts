import { translate } from '../../../core/i18n/translate';
export interface SearchSegment {
  text: string;
  match: boolean;
}
export interface SearchResult {
  label: string;
  page: string;
  route: string;
  segments: SearchSegment[];
}
interface SearchPage {
  label: string;
  route: string;
  items: string[];
}
const PAGE_TAG = 'Page';
const SEARCH_PAGES: SearchPage[] = [
  {
    label: 'Accueil',
    route: 'dashboard',
    items: [
      'Total des ventes (cette année)',
      "Total des ventes (aujourd'hui)",
      "Total des transactions (aujourd'hui)",
      "Ventes : aujourd'hui vs hier",
      'Performance',
      'Historique des commandes',
    ],
  },
  {
    label: 'Comptes & Sécurité',
    route: 'comptes',
    items: [
      'Comptes',
      'Sécurité',
      'Liste des comptes',
      'Rechercher un compte',
      'Nouveau compte',
      "Nom d'utilisateur",
      'Nom affiché',
      'Mot de passe',
      'Dernière connexion',
      'Historique',
      'Activité des comptes',
      'Liste noire',
      'Entrées bloquées',
      'Ajouter une entrée',
      'Adresse IP',
      'Identifiant ou nom du compte',
      "Identifiant de l'appareil",
    ],
  },
  {
    label: 'Appareils & connexions',
    route: 'appareils',
    items: [
      "En attente d'approbation",
      'Appareils connectés',
      "Nombre maximum d'appareils connectés",
      'Port du serveur',
      'Historique des connexions',
      'Adresse à partager',
      'Approuver',
      'Refuser',
    ],
  },
  {
    label: 'Prix & Monnaie',
    route: 'grille-tarifaire',
    items: [
      'Tarifs existants',
      'Rechercher un tarif',
      'Nouveau tarif',
      'Libellé',
      'Catégorie',
      'Prix',
      'Services',
      'Produits',
    ],
  },
  {
    label: 'Stocks',
    route: 'stocks',
    items: [
      'Produit',
      'Service',
      'Journal',
      'Disponibilité',
      'Quantité en stock',
      'Limite',
      'Illimité',
      'Rupture de stock',
    ],
  },
  {
    label: 'Commandes',
    route: 'commandes',
    items: [
      'Rechercher une commande',
      'Trier par',
      'Payées',
      'En attente',
      'Refusées',
      'Chiffre encaissé',
      'Article',
      'Sous-total',
    ],
  },
  {
    label: 'Rapport',
    route: 'rapport',
    items: [
      'Jour',
      'Semaine',
      'Mois',
      'Année',
      'Choisir une date',
      'Filtrer par comptoir',
      'Transactions',
      'Panier moyen',
      'Articles vendus',
      'Plage horaire',
      'Par comptoir',
      'Top ventes',
      'Ajustements de prix',
      'Détail par comptoir',
    ],
  },
  {
    label: 'Gestion des données',
    route: 'donnees',
    items: [
      'Exportation des données',
      'Importation des données',
      'Données utilisateurs',
      "Données de l'application",
      'Données commerciales',
      'Exporter',
      'Choisir un fichier',
    ],
  },
  {
    label: 'Mise à jour',
    route: 'mise-a-jour',
    items: ['Version actuelle', 'Vérifier les mises à jour', 'Nouvelle version disponible', 'Mettre à jour'],
  },
  {
    label: 'Réglages',
    route: 'reglages',
    items: [],
  },
  {
    label: 'Affichage',
    route: 'affichage',
    items: ['Thème', 'Couleur de fond', 'Taille de police'],
  },
  {
    label: 'Date et heure',
    route: 'date-heure',
    items: ['Automatique', 'Manuel', 'Fuseau horaire', "Format de l'heure", 'Format de la date', '12 heures', '24 heures'],
  },
  {
    label: 'Langue et région',
    route: 'langue-region',
    items: ['Langue', 'Région', 'Français'],
  },
  {
    label: 'Profil',
    route: 'profil',
    items: ["Nom d'utilisateur", 'Nom affiché', 'Nouveau mot de passe', 'Confirmer le nouveau mot de passe'],
  },
];
const ENTRIES = SEARCH_PAGES.flatMap((page) => [
  { label: page.label, page: PAGE_TAG, route: page.route },
  ...page.items.map((label) => ({ label, page: page.label, route: page.route })),
]);
function fold(value: string): string {
  return value
    .split('')
    .map((c) => c.normalize('NFD').charAt(0).toLowerCase().charAt(0))
    .join('');
}
function highlight(label: string, needle: string): SearchSegment[] {
  const folded = fold(label);
  const segments: SearchSegment[] = [];
  let from = 0;
  for (let at = folded.indexOf(needle); at !== -1; at = folded.indexOf(needle, from)) {
    if (at > from) segments.push({ text: label.slice(from, at), match: false });
    segments.push({ text: label.slice(at, at + needle.length), match: true });
    from = at + needle.length;
  }
  if (from < label.length) segments.push({ text: label.slice(from), match: false });
  return segments;
}
export function searchAdmin(query: string): SearchResult[] {
  const needle = fold(query.trim());
  if (!needle) return [];
  return ENTRIES.map((entry) => ({ ...entry, label: translate(entry.label), page: translate(entry.page) }))
    .filter((entry) => fold(entry.label).includes(needle))
    .map((entry) => ({ ...entry, segments: highlight(entry.label, needle) }));
}
