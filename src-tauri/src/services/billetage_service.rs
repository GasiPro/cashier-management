use crate::app::sync::LockExt;
use crate::config::clock;
use crate::models::billetage::{
    Billetage, BilletageEntry, BilletageKind, BilletageLine, DayClose, OrderRef,
};
use crate::models::order::{Order, OrderStatus};
use crate::models::report::Report;
use crate::repositories::billetage_repository;
use crate::services::order_service::OrderService;
use crate::services::report_service::ReportStore;
use std::collections::BTreeSet;
use std::sync::{Arc, Mutex as SyncMutex};
use tauri::AppHandle;
pub type BilletageStore = Arc<SyncMutex<Vec<Billetage>>>;
type OrderKey = (i64, String);
const MAX_REASON_CHARS: usize = 300;
const DAY_FORMAT: &str = "%Y-%m-%d";
struct AfterClose<'a> {
    all: Vec<&'a Order>,
    pending: Vec<&'a Order>,
}
pub fn load(app: &AppHandle) -> Vec<Billetage> {
    billetage_repository::load(app)
}
pub fn list_billetages(billetages: &BilletageStore) -> Vec<BilletageEntry> {
    let guard = billetages.lock_safe();
    guard
        .iter()
        .rev()
        .map(|b| BilletageEntry {
            record: b.clone(),
            superseded: is_superseded(&guard, b),
        })
        .collect()
}
fn local_day(value: &str) -> Option<String> {
    chrono::DateTime::parse_from_rfc3339(value).ok().map(|at| {
        at.with_timezone(clock::now_local().offset())
            .format(DAY_FORMAT)
            .to_string()
    })
}
pub fn counted_day(billetage: &Billetage) -> Option<String> {
    billetage
        .day
        .clone()
        .or_else(|| local_day(&billetage.created_at))
}
fn on_day(billetage: &Billetage, day: &str) -> bool {
    counted_day(billetage).as_deref() == Some(day)
}
fn amount(order: &Order) -> i64 {
    i64::from(order.quantity) * i64::from(order.unit_price)
}
fn total(orders: &[&Order]) -> i64 {
    orders.iter().map(|o| amount(o)).sum()
}
fn order_key(order: &Order) -> OrderKey {
    (order.id, order.paid_at.clone().unwrap_or_default())
}
fn keys_of(orders: &[&Order]) -> BTreeSet<OrderKey> {
    orders.iter().map(|o| order_key(o)).collect()
}
fn payload_keys(payload: &serde_json::Value) -> BTreeSet<OrderKey> {
    payload
        .get("orders")
        .and_then(|o| o.as_array())
        .into_iter()
        .flatten()
        .filter_map(|o| Some((o.get("id")?.as_i64()?, o.get("paid_at")?.as_str()?.to_string())))
        .collect()
}
fn reported_keys(reports: &[Report], ids: &[i64]) -> BTreeSet<OrderKey> {
    reports
        .iter()
        .filter(|r| ids.contains(&r.id))
        .flat_map(|r| payload_keys(&r.payload))
        .collect()
}
fn day_orders<'a>(orders: &'a [Order], day: &str) -> Vec<&'a Order> {
    orders
        .iter()
        .filter(|o| o.status == OrderStatus::Paye)
        .filter(|o| o.paid_at.as_deref().and_then(local_day).as_deref() == Some(day))
        .collect()
}
pub fn day_total(orders: &[Order], day: &str) -> i64 {
    total(&day_orders(orders, day))
}
fn latest_index(
    billetages: &[Billetage],
    day: &str,
    keep: impl Fn(&Billetage) -> bool,
) -> Option<usize> {
    billetages
        .iter()
        .enumerate()
        .filter(|(_, b)| on_day(b, day) && keep(b))
        .max_by_key(|(_, b)| (b.created_at.as_str(), b.id))
        .map(|(index, _)| index)
}
fn closing_count<'a>(billetages: &'a [Billetage], day: &str) -> Option<&'a Billetage> {
    billetages.iter().find(|b| {
        b.kind != BilletageKind::AfterClose && b.closed_at.is_some() && on_day(b, day)
    })
}
fn after_close<'a>(
    billetages: &[Billetage],
    reports: &[Report],
    orders: &'a [Order],
    day: &str,
) -> Option<AfterClose<'a>> {
    let closing = closing_count(billetages, day)?;
    let closing_ids: Vec<i64> = closing.report_id.into_iter().collect();
    let day_ids: Vec<i64> = billetages
        .iter()
        .filter(|b| on_day(b, day))
        .filter_map(|b| b.report_id)
        .collect();
    let closed = reported_keys(reports, &closing_ids);
    let reported = reported_keys(reports, &day_ids);
    let all: Vec<&Order> = day_orders(orders, day)
        .into_iter()
        .filter(|o| !closed.contains(&order_key(o)))
        .collect();
    let pending = all
        .iter()
        .copied()
        .filter(|o| !reported.contains(&order_key(o)))
        .collect();
    Some(AfterClose { all, pending })
}
pub fn is_superseded(billetages: &[Billetage], record: &Billetage) -> bool {
    let after = record.kind == BilletageKind::AfterClose;
    if after && record.report_id.is_some() {
        return false;
    }
    let day = counted_day(record);
    billetages.iter().any(|b| {
        (b.kind == BilletageKind::AfterClose) == after
            && counted_day(b) == day
            && (b.created_at.as_str(), b.id) > (record.created_at.as_str(), record.id)
    })
}
pub fn is_day_verified(billetages: &[Billetage], orders: &[Order], day: &str) -> bool {
    closing_count(billetages, day).is_some()
        || latest_index(billetages, day, |b| b.kind != BilletageKind::AfterClose)
            .is_some_and(|index| billetages[index].theoretical == day_total(orders, day))
}
pub fn verified_days(billetages: &BilletageStore, orders: &[Order]) -> Vec<String> {
    let guard = billetages.lock_safe();
    let days: BTreeSet<String> = guard.iter().filter_map(counted_day).collect();
    days.into_iter()
        .filter(|day| is_day_verified(&guard, orders, day))
        .collect()
}
pub fn closes(
    billetages: &BilletageStore,
    reports: &ReportStore,
    orders: &[Order],
) -> Vec<DayClose> {
    let billetages = billetages.lock_safe();
    let reports = reports.lock_safe();
    let days: BTreeSet<String> = billetages.iter().filter_map(counted_day).collect();
    days.into_iter()
        .filter_map(|day| {
            let closing = closing_count(&billetages, &day)?;
            let after = after_close(&billetages, &reports, orders, &day)?;
            Some(DayClose {
                closed_at: closing.closed_at.clone().unwrap_or_default(),
                report_id: closing.report_id,
                theoretical: closing.theoretical,
                after_close_total: total(&after.all),
                pending_total: total(&after.pending),
                after_close: after
                    .all
                    .iter()
                    .map(|o| OrderRef {
                        id: o.id,
                        paid_at: o.paid_at.clone().unwrap_or_default(),
                    })
                    .collect(),
                day,
            })
        })
        .collect()
}
pub fn close_target(
    billetages: &[Billetage],
    reports: &[Report],
    orders: &[Order],
    payload: &serde_json::Value,
) -> Result<usize, String> {
    let day = payload
        .get("day")
        .and_then(|d| d.as_str())
        .unwrap_or_default();
    let submitted = payload_keys(payload);
    if closing_count(billetages, day).is_some() {
        let pending = after_close(billetages, reports, orders, day)
            .map(|a| a.pending)
            .unwrap_or_default();
        let index = latest_index(billetages, day, |b| {
            b.kind == BilletageKind::AfterClose && b.report_id.is_none()
        })
        .ok_or_else(|| "Les ventes après clôture doivent être comptées avant l'export.".to_string())?;
        if billetages[index].theoretical != total(&pending) || keys_of(&pending) != submitted {
            return Err("Les ventes ont changé, recomptez la caisse.".to_string());
        }
        return Ok(index);
    }
    let unverified = || "Ce jour doit être vérifié par un billetage avant l'export.".to_string();
    let index = latest_index(billetages, day, |b| b.kind != BilletageKind::AfterClose)
        .ok_or_else(unverified)?;
    let of_day = day_orders(orders, day);
    if billetages[index].theoretical != total(&of_day) {
        return Err(unverified());
    }
    if keys_of(&of_day) != submitted {
        return Err("Le rapport de clôture doit contenir toutes les ventes payées du jour.".to_string());
    }
    Ok(index)
}
#[allow(clippy::too_many_arguments)]
pub fn submit_billetage(
    app: &AppHandle,
    billetages: &BilletageStore,
    reports: &ReportStore,
    orders: &OrderService,
    cashier_username: String,
    theoretical: i64,
    reason: Option<String>,
    recount_reason: Option<String>,
    kind: Option<BilletageKind>,
    lines: Vec<BilletageLine>,
    day: Option<String>,
) -> Result<(), String> {
    let cashier_username = cashier_username.trim().to_string();
    if cashier_username.is_empty() {
        return Err("Le caissier à l'origine du billetage est inconnu.".to_string());
    }
    let invalid_day = || "Jour du billetage invalide.".to_string();
    let day = day
        .as_deref()
        .and_then(|d| chrono::NaiveDate::parse_from_str(d.trim(), DAY_FORMAT).ok())
        .ok_or_else(invalid_day)?
        .format(DAY_FORMAT)
        .to_string();
    if day > clock::now_local().format(DAY_FORMAT).to_string() {
        return Err(invalid_day());
    }
    let physical: i64 = lines
        .iter()
        .map(|line| i64::from(line.value) * i64::from(line.count))
        .sum();
    let gap = physical - theoretical;
    let clean = |value: Option<String>| {
        value
            .map(|r| r.trim().chars().take(MAX_REASON_CHARS).collect::<String>())
            .filter(|r| !r.is_empty())
    };
    let reason = clean(reason);
    let recount_reason = clean(recount_reason);
    if gap != 0 && reason.is_none() {
        return Err("Le motif de l'écart est obligatoire.".to_string());
    }
    let paid = orders.get_paid();
    let mut guard = billetages.lock_safe();
    let reports = reports.lock_safe();
    let counted = guard.iter().any(|b| on_day(b, &day));
    if counted && recount_reason.is_none() {
        return Err("Le motif du recomptage est obligatoire.".to_string());
    }
    let (kind, expected) = match (closing_count(&guard, &day), kind) {
        (None, None | Some(BilletageKind::Count | BilletageKind::Recount)) => {
            let kind = if counted {
                BilletageKind::Recount
            } else {
                BilletageKind::Count
            };
            (kind, day_total(&paid, &day))
        }
        (Some(closing), Some(BilletageKind::Recount)) => {
            (BilletageKind::Recount, closing.theoretical)
        }
        (Some(_), Some(BilletageKind::AfterClose)) => {
            let pending = after_close(&guard, &reports, &paid, &day)
                .map(|a| a.pending)
                .unwrap_or_default();
            if pending.is_empty() {
                return Err("Aucune vente après clôture à compter.".to_string());
            }
            (BilletageKind::AfterClose, total(&pending))
        }
        _ => return Err("Type de billetage invalide pour ce jour.".to_string()),
    };
    if expected != theoretical {
        return Err("Les ventes ont changé, recomptez la caisse.".to_string());
    }
    let id = guard.iter().map(|b| b.id).max().unwrap_or(0) + 1;
    guard.push(Billetage {
        id,
        cashier_username,
        created_at: clock::now_utc().to_rfc3339(),
        theoretical,
        physical,
        gap,
        reason,
        lines,
        day: Some(day),
        closed_at: None,
        report_id: None,
        recount_reason,
        kind,
    });
    if let Err(err) = billetage_repository::save(app, &guard) {
        guard.pop();
        return Err(format!("Échec de l'enregistrement du billetage : {err}"));
    }
    Ok(())
}
