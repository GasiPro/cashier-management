use crate::app::sync::LockExt;
use crate::config::clock;
use crate::models::billetage::{Billetage, BilletageLine};
use crate::repositories::billetage_repository;
use std::sync::{Arc, Mutex as SyncMutex};
use tauri::AppHandle;
pub type BilletageStore = Arc<SyncMutex<Vec<Billetage>>>;
const MAX_REASON_CHARS: usize = 300;
pub fn load(app: &AppHandle) -> Vec<Billetage> {
    billetage_repository::load(app)
}
pub fn list_billetages(billetages: &BilletageStore) -> Vec<Billetage> {
    billetages.lock_safe().iter().rev().cloned().collect()
}
pub fn submit_billetage(
    app: &AppHandle,
    billetages: &BilletageStore,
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
    let day = day.map(|d| d.trim().to_string()).filter(|d| !d.is_empty());
    if let Some(d) = &day {
        if chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").is_err() {
            return Err("Jour du billetage invalide.".to_string());
        }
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
    let mut guard = billetages.lock_safe();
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
        day,
    });
    if let Err(err) = billetage_repository::save(app, &guard) {
        guard.pop();
        return Err(format!("Échec de l'enregistrement du billetage : {err}"));
    }
    Ok(())
}
