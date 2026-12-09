use crate::app::sync::LockExt;
use crate::config::clock;
use crate::models::billetage::{Billetage, BilletageLine};
use crate::models::order::{Order, OrderStatus};
use crate::repositories::billetage_repository;
use crate::services::order_service::OrderService;
use std::collections::BTreeSet;
use std::sync::{Arc, Mutex as SyncMutex};
use tauri::AppHandle;
pub type BilletageStore = Arc<SyncMutex<Vec<Billetage>>>;
const MAX_REASON_CHARS: usize = 300;
const DAY_FORMAT: &str = "%Y-%m-%d";
pub fn load(app: &AppHandle) -> Vec<Billetage> {
    billetage_repository::load(app)
}
pub fn list_billetages(billetages: &BilletageStore) -> Vec<Billetage> {
    billetages.lock_safe().iter().rev().cloned().collect()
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
/// Théorique d'un jour : toutes les commandes payées ce jour-là.
pub fn day_total(orders: &[Order], day: &str) -> i64 {
    orders
        .iter()
        .filter(|o| o.status == OrderStatus::Paye)
        .filter(|o| o.paid_at.as_deref().and_then(local_day).as_deref() == Some(day))
        .map(|o| i64::from(o.quantity) * i64::from(o.unit_price))
        .sum()
}
/// Jour vérifié : le dernier billetage du jour porte le total actuel du jour.
pub fn is_day_verified(billetages: &[Billetage], orders: &[Order], day: &str) -> bool {
    billetages
        .iter()
        .filter(|b| counted_day(b).as_deref() == Some(day))
        .max_by_key(|b| b.created_at.as_str())
        .is_some_and(|b| b.theoretical == day_total(orders, day))
}
pub fn verified_days(billetages: &BilletageStore, orders: &[Order]) -> Vec<String> {
    let guard = billetages.lock_safe();
    let days: BTreeSet<String> = guard.iter().filter_map(counted_day).collect();
    days.into_iter()
        .filter(|day| is_day_verified(&guard, orders, day))
        .collect()
}
#[allow(clippy::too_many_arguments)]
pub fn submit_billetage(
    app: &AppHandle,
    billetages: &BilletageStore,
    orders: &OrderService,
    cashier_username: String,
    theoretical: i64,
    reason: Option<String>,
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
    let reason = reason
        .map(|r| r.trim().chars().take(MAX_REASON_CHARS).collect::<String>())
        .filter(|r| !r.is_empty());
    if gap != 0 && reason.is_none() {
        return Err("Le motif de l'écart est obligatoire.".to_string());
    }
    let paid = orders.get_paid();
    let mut guard = billetages.lock_safe();
    if day_total(&paid, &day) != theoretical {
        return Err("Les ventes ont changé, recomptez la caisse.".to_string());
    }
    if is_day_verified(&guard, &paid, &day) {
        return Err("Ce jour a déjà été vérifié par un billetage.".to_string());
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
    });
    if let Err(err) = billetage_repository::save(app, &guard) {
        guard.pop();
        return Err(format!("Échec de l'enregistrement du billetage : {err}"));
    }
    Ok(())
}
