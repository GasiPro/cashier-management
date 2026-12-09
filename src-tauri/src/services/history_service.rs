use crate::config::clock;
use crate::models::account::{StoredAccount, UserType};
use crate::models::billetage::{Billetage, BilletageKind};
use crate::models::connection::{ConnectionEvent, ConnectionHistoryEntry};
use crate::models::data_transfer::{
    HistoryCategory, HistoryExportPrepared, HistorySummary, RemovedLinks,
};
use crate::models::pricing::{
    PriceAdjustmentKind, PriceHistoryEntry, PriceLogAction, PriceLogEntry, PricePeak,
    ServiceItemType,
};
use crate::models::stock::{StockAction, StockField, StockHistoryEntry, StockLogItem};
use crate::repositories::{
    account_repository, billetage_repository, connection_repository, pricing_repository,
    stock_repository,
};
use crate::services::{billetage_service, removed_service};
use chrono::{DateTime, FixedOffset};
use rust_xlsxwriter::{Format, Workbook, XlsxError};
use std::collections::HashMap;
use tauri::AppHandle;
const NO_CATEGORY: &str = "Aucune catégorie sélectionnée.";
const COLUMN_WIDTH: f64 = 22.0;
const REMOVED: &str = "supprimé";
const CONNECTION_HEADERS: [&str; 13] = [
    "ID",
    "Utilisateur",
    "Type",
    "Machine",
    "Identifiant appareil",
    "Identifiant compte",
    "Adresse",
    "Statut",
    "Demande",
    "Connexion",
    "Déconnexion",
    "En ligne",
    "Déconnexion automatique",
];
const ACCOUNT_HEADERS: [&str; 7] = [
    "Identifiant compte",
    "Utilisateur",
    "Nom",
    "Type",
    "Action",
    "Date",
    "Motif",
];
const PRICE_HISTORY_HEADERS: [&str; 11] = [
    "ID",
    "Date",
    "Comptoir",
    "Identifiant comptoir",
    "N° commande",
    "Identifiant tarif",
    "Service",
    "Ajustement",
    "Prix normal",
    "Prix appliqué",
    "Pic",
];
const PRICE_LOG_HEADERS: [&str; 11] = [
    "ID",
    "Date",
    "Administrateur",
    "Identifiant administrateur",
    "Identifiant tarif",
    "Service",
    "Action",
    "Ajustement",
    "Avant",
    "Après",
    "Devise",
];
const BILLETAGE_HEADERS: [&str; 14] = [
    "ID",
    "Date",
    "Caissier",
    "Jour",
    "Type",
    "Statut",
    "Théorique",
    "Physique",
    "Écart",
    "Motif",
    "Motif du recomptage",
    "Clôturé le",
    "N° rapport",
    "Détail",
];
const STOCK_HEADERS: [&str; 12] = [
    "ID",
    "Date",
    "Administrateur",
    "Identifiant administrateur",
    "Identifiant article",
    "Article",
    "Catégorie",
    "Type",
    "Action",
    "Avant",
    "Après",
    "N° commande",
];
struct Labels<'a>(&'a HashMap<String, String>);
impl Labels<'_> {
    fn t(&self, source: &str) -> String {
        self.0
            .get(source)
            .filter(|value| !value.is_empty())
            .cloned()
            .unwrap_or_else(|| source.to_string())
    }
}
enum Cell {
    Text(String),
    Number(f64),
}
fn text(value: impl Into<String>) -> Cell {
    Cell::Text(value.into())
}
fn named(value: &str, removed: bool, l: &Labels) -> Cell {
    if removed && !value.is_empty() {
        Cell::Text(format!("{value} ({})", l.t(REMOVED)))
    } else {
        text(value)
    }
}
fn number(value: i64) -> Cell {
    Cell::Number(value as f64)
}
fn linked_number(value: i64, removed: bool, l: &Labels) -> Cell {
    if removed {
        Cell::Text(format!("{value} ({})", l.t(REMOVED)))
    } else {
        number(value)
    }
}
fn optional_number(value: Option<i64>) -> Cell {
    value.map_or_else(|| Cell::Text(String::new()), number)
}
fn yes_no(value: bool) -> &'static str {
    if value {
        "Oui"
    } else {
        "Non"
    }
}
fn when(value: &str, zone: &FixedOffset) -> String {
    DateTime::parse_from_rfc3339(value)
        .map(|at| {
            at.with_timezone(zone)
                .format("%Y-%m-%d %H:%M:%S")
                .to_string()
        })
        .unwrap_or_else(|_| value.to_string())
}
fn when_optional(value: &Option<String>, zone: &FixedOffset) -> String {
    value.as_deref().map(|v| when(v, zone)).unwrap_or_default()
}
fn user_type_label(value: UserType) -> &'static str {
    match value {
        UserType::Admin => "Administrateur",
        UserType::Caissier => "Caissier",
        UserType::Comptoir => "Comptoir",
    }
}
fn connection_event_label(value: ConnectionEvent) -> &'static str {
    match value {
        ConnectionEvent::Requested => "Demandée",
        ConnectionEvent::Approved => "Approuvée",
        ConnectionEvent::Rejected => "Refusée",
        ConnectionEvent::Disconnected => "Déconnectée",
        ConnectionEvent::Blocked => "Bloquée",
    }
}
fn adjustment_label(value: PriceAdjustmentKind) -> &'static str {
    match value {
        PriceAdjustmentKind::Majoration => "Majoration",
        PriceAdjustmentKind::Reduction => "Réduction",
    }
}
fn peak_label(value: PricePeak) -> &'static str {
    match value {
        PricePeak::Highest => "Plus haut",
        PricePeak::Lowest => "Plus bas",
    }
}
fn price_action_label(value: PriceLogAction) -> &'static str {
    match value {
        PriceLogAction::MorAdded => "Majoration/réduction ajoutée",
        PriceLogAction::PriceChanged => "Prix modifié",
        PriceLogAction::CurrencyChanged => "Devise modifiée",
    }
}
fn item_type_label(value: ServiceItemType) -> &'static str {
    match value {
        ServiceItemType::Product => "Produit",
        ServiceItemType::Service => "Service",
    }
}
fn stock_action_label(value: StockAction) -> &'static str {
    match value {
        StockAction::Availability => "Disponibilité",
        StockAction::Quantity => "Quantité",
        StockAction::Empty => "Stock épuisé",
        StockAction::Created => "Ajout",
        StockAction::Updated => "Modification",
        StockAction::Deleted => "Suppression",
    }
}
fn stock_field_label(value: StockField) -> &'static str {
    match value {
        StockField::Label => "Nom",
        StockField::Category => "Catégorie",
        StockField::Type => "Type",
    }
}
fn stock_item_summary(item: &StockLogItem, l: &Labels) -> String {
    let quantity = match (item.quantity, item.item_type) {
        (Some(value), _) => value.to_string(),
        (None, ServiceItemType::Service) => l.t("Illimité"),
        (None, ServiceItemType::Product) => l.t("Non suivi"),
    };
    format!(
        "{} : {} ; {} : {quantity}",
        l.t("Prix"),
        item.price,
        l.t("Quantité")
    )
}
fn stock_changes(entry: &StockHistoryEntry, after: bool, l: &Labels) -> String {
    entry
        .changes
        .iter()
        .map(|c| {
            let value = if after { &c.after } else { &c.before };
            let value = match c.field {
                StockField::Type => l.t(value),
                _ => value.clone(),
            };
            format!("{} : {value}", l.t(stock_field_label(c.field)))
        })
        .collect::<Vec<_>>()
        .join(" ; ")
}
fn connection_rows(
    entries: &[ConnectionHistoryEntry],
    zone: &FixedOffset,
    l: &Labels,
    removed: &RemovedLinks,
) -> Vec<Vec<Cell>> {
    entries
        .iter()
        .map(|e| {
            vec![
                number(e.id),
                named(&e.username, removed.user(&e.username, &e.account_id), l),
                text(l.t(user_type_label(e.user_type))),
                text(e.machine.as_str()),
                text(e.device_id.as_str()),
                text(e.account_id.as_str()),
                text(e.addr.as_str()),
                text(l.t(connection_event_label(e.status))),
                text(when(&e.started_at, zone)),
                text(when_optional(&e.connected_at, zone)),
                text(when_optional(&e.disconnected_at, zone)),
                text(l.t(yes_no(e.online))),
                text(l.t(yes_no(e.auto_disconnected))),
            ]
        })
        .collect()
}
fn account_rows(accounts: &[StoredAccount], zone: &FixedOffset, l: &Labels) -> Vec<Vec<Cell>> {
    accounts
        .iter()
        .flat_map(|account| {
            account.history.iter().map(move |e| {
                vec![
                    text(account.id.as_str()),
                    text(account.username.as_str()),
                    text(account.display_name.as_str()),
                    text(l.t(user_type_label(account.user_type))),
                    text(l.t(e.kind.label())),
                    text(when(&e.timestamp, zone)),
                    text(e.reason.clone().unwrap_or_default()),
                ]
            })
        })
        .collect()
}
fn price_history_rows(
    entries: &[PriceHistoryEntry],
    zone: &FixedOffset,
    l: &Labels,
    removed: &RemovedLinks,
) -> Vec<Vec<Cell>> {
    entries
        .iter()
        .map(|e| {
            vec![
                text(e.id.as_str()),
                text(when(&e.at, zone)),
                named(
                    &e.counter_username,
                    removed.user(&e.counter_username, &e.counter_id),
                    l,
                ),
                text(e.counter_id.as_str()),
                linked_number(e.order_id, removed.order(e.order_id), l),
                text(e.item_id.as_str()),
                named(&e.service_type, removed.item(&e.item_id), l),
                text(l.t(adjustment_label(e.kind))),
                number(i64::from(e.normal_price)),
                number(i64::from(e.applied_price)),
                text(e.peak.map(|p| l.t(peak_label(p))).unwrap_or_default()),
            ]
        })
        .collect()
}
fn price_log_rows(
    entries: &[PriceLogEntry],
    zone: &FixedOffset,
    l: &Labels,
    removed: &RemovedLinks,
) -> Vec<Vec<Cell>> {
    entries
        .iter()
        .map(|e| {
            let currency = match (&e.before_code, &e.after_code) {
                (Some(before), Some(after)) => format!("{before} → {after}"),
                (None, Some(after)) => after.clone(),
                (Some(before), None) => before.clone(),
                (None, None) => String::new(),
            };
            vec![
                text(e.id.as_str()),
                text(when(&e.at, zone)),
                named(
                    &e.admin_username,
                    removed.user(&e.admin_username, &e.admin_id),
                    l,
                ),
                text(e.admin_id.as_str()),
                text(e.item_id.as_str()),
                named(&e.service_type, removed.item(&e.item_id), l),
                text(l.t(price_action_label(e.action))),
                text(e.kind.map(|k| l.t(adjustment_label(k))).unwrap_or_default()),
                optional_number(e.before.map(i64::from)),
                optional_number(e.after.map(i64::from)),
                text(currency),
            ]
        })
        .collect()
}
fn stock_rows(
    entries: &[StockHistoryEntry],
    zone: &FixedOffset,
    l: &Labels,
    removed: &RemovedLinks,
) -> Vec<Vec<Cell>> {
    let row = |e: &StockHistoryEntry, item: Option<&StockLogItem>| {
        let item_id = item.map_or(&e.item_id, |i| &i.id);
        let (before, after) = match (item, e.action) {
            (Some(i), StockAction::Created) => (String::new(), stock_item_summary(i, l)),
            (Some(i), StockAction::Deleted) => (stock_item_summary(i, l), String::new()),
            (Some(_), StockAction::Updated) => {
                (stock_changes(e, false, l), stock_changes(e, true, l))
            }
            _ => (e.before.clone(), e.after.clone()),
        };
        vec![
            number(e.id),
            text(when(&e.at, zone)),
            named(
                &e.admin_username,
                removed.user(&e.admin_username, &e.admin_id),
                l,
            ),
            text(e.admin_id.as_str()),
            text(item_id.as_str()),
            named(
                item.map_or(&e.item_label, |i| &i.label),
                removed.item(item_id),
                l,
            ),
            text(item.map_or(&e.item_category, |i| &i.category).as_str()),
            text(l.t(item_type_label(item.map_or(e.item_type, |i| i.item_type)))),
            text(l.t(stock_action_label(e.action))),
            text(before),
            text(after),
            e.order_group_id.map_or_else(
                || Cell::Text(String::new()),
                |group_id| linked_number(group_id, removed.order_group(group_id), l),
            ),
        ]
    };
    entries
        .iter()
        .flat_map(|e| {
            if e.items.is_empty() {
                vec![row(e, None)]
            } else {
                e.items.iter().map(|i| row(e, Some(i))).collect()
            }
        })
        .collect()
}
fn billetage_rows(entries: &[Billetage], zone: &FixedOffset, l: &Labels) -> Vec<Vec<Cell>> {
    entries
        .iter()
        .map(|b| {
            vec![
                number(b.id),
                text(when(&b.created_at, zone)),
                text(b.cashier_username.as_str()),
                text(billetage_service::counted_day(b).unwrap_or_default()),
                text(l.t(match b.kind {
                    BilletageKind::Count => "Comptage",
                    BilletageKind::Recount => "Recomptage",
                    BilletageKind::AfterClose => "Après clôture",
                })),
                text(l.t(if billetage_service::is_superseded(entries, b) {
                    "Remplacé"
                } else {
                    "Actuel"
                })),
                number(b.theoretical),
                number(b.physical),
                number(b.gap),
                text(b.reason.as_deref().unwrap_or_default()),
                text(b.recount_reason.as_deref().unwrap_or_default()),
                text(
                    b.closed_at
                        .as_deref()
                        .map(|at| when(at, zone))
                        .unwrap_or_default(),
                ),
                optional_number(b.report_id),
                text(
                    b.lines
                        .iter()
                        .map(|l| format!("{} × {}", l.value, l.count))
                        .collect::<Vec<_>>()
                        .join(", "),
                ),
            ]
        })
        .collect()
}
fn add_sheet(
    workbook: &mut Workbook,
    name: &str,
    headers: &[&str],
    rows: &[Vec<Cell>],
    l: &Labels,
) -> Result<(), XlsxError> {
    let bold = Format::new().set_bold();
    let sheet = workbook.add_worksheet();
    sheet.set_name(sheet_name(&l.t(name)))?;
    for (col, header) in headers.iter().enumerate() {
        let col = col as u16;
        sheet.write_string_with_format(0, col, l.t(header), &bold)?;
        sheet.set_column_width(col, COLUMN_WIDTH)?;
    }
    for (row, cells) in rows.iter().enumerate() {
        let row = row as u32 + 1;
        for (col, cell) in cells.iter().enumerate() {
            let col = col as u16;
            match cell {
                Cell::Text(value) if !value.is_empty() => {
                    sheet.write_string(row, col, value.as_str())?;
                }
                Cell::Number(value) => {
                    sheet.write_number(row, col, *value)?;
                }
                Cell::Text(_) => {}
            }
        }
    }
    sheet.set_freeze_panes(1, 0)?;
    sheet.autofilter(0, 0, rows.len() as u32, headers.len() as u16 - 1)?;
    Ok(())
}
fn sheet_name(value: &str) -> String {
    value
        .chars()
        .filter(|c| !matches!(*c, '[' | ']' | ':' | '*' | '?' | '/' | '\\'))
        .take(31)
        .collect()
}
fn failed(err: XlsxError) -> String {
    err.to_string()
}
pub fn overview(app: &AppHandle) -> HistorySummary {
    HistorySummary {
        connections: Some(connection_repository::load_history(app).len()),
        accounts: Some(
            account_repository::load(app)
                .iter()
                .map(|account| account.history.len())
                .sum(),
        ),
        price_history: Some(pricing_repository::load_history(app).len()),
        price_log: Some(pricing_repository::load_log(app).len()),
        stock: Some(stock_repository::load(app).history.len()),
        billetages: Some(billetage_repository::load(app).len()),
    }
}
pub fn prepare_export(
    app: &AppHandle,
    categories: &[HistoryCategory],
    labels: &HashMap<String, String>,
) -> Result<HistoryExportPrepared, String> {
    if categories.is_empty() {
        return Err(NO_CATEGORY.to_string());
    }
    let has = |category: HistoryCategory| categories.contains(&category);
    let zone = *clock::now_local().offset();
    let l = Labels(labels);
    let removed = removed_service::current(app);
    let mut workbook = Workbook::new();
    let mut summary = HistorySummary {
        connections: None,
        accounts: None,
        price_history: None,
        price_log: None,
        stock: None,
        billetages: None,
    };
    if has(HistoryCategory::Connections) {
        let entries = connection_repository::load_history(app);
        summary.connections = Some(entries.len());
        add_sheet(
            &mut workbook,
            "Historique des connexions",
            &CONNECTION_HEADERS,
            &connection_rows(&entries, &zone, &l, &removed),
            &l,
        )
        .map_err(failed)?;
    }
    if has(HistoryCategory::Accounts) {
        let accounts = account_repository::load(app);
        summary.accounts = Some(accounts.iter().map(|a| a.history.len()).sum());
        add_sheet(
            &mut workbook,
            "Historique des comptes",
            &ACCOUNT_HEADERS,
            &account_rows(&accounts, &zone, &l),
            &l,
        )
        .map_err(failed)?;
    }
    if has(HistoryCategory::Prices) {
        let history = pricing_repository::load_history(app);
        let log = pricing_repository::load_log(app);
        summary.price_history = Some(history.len());
        summary.price_log = Some(log.len());
        add_sheet(
            &mut workbook,
            "Historique des prix",
            &PRICE_HISTORY_HEADERS,
            &price_history_rows(&history, &zone, &l, &removed),
            &l,
        )
        .map_err(failed)?;
        add_sheet(
            &mut workbook,
            "Journal des prix",
            &PRICE_LOG_HEADERS,
            &price_log_rows(&log, &zone, &l, &removed),
            &l,
        )
        .map_err(failed)?;
    }
    if has(HistoryCategory::Stock) {
        let history = stock_repository::load(app).history;
        summary.stock = Some(history.len());
        add_sheet(
            &mut workbook,
            "Historique du stock",
            &STOCK_HEADERS,
            &stock_rows(&history, &zone, &l, &removed),
            &l,
        )
        .map_err(failed)?;
    }
    if has(HistoryCategory::Billetages) {
        let entries = billetage_repository::load(app);
        summary.billetages = Some(entries.len());
        add_sheet(
            &mut workbook,
            "Historique des billetages",
            &BILLETAGE_HEADERS,
            &billetage_rows(&entries, &zone, &l),
            &l,
        )
        .map_err(failed)?;
    }
    Ok(HistoryExportPrepared {
        summary,
        data: workbook.save_to_buffer().map_err(failed)?,
    })
}
