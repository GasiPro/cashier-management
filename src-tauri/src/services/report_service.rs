use crate::app::sync::LockExt;
use crate::config::clock;
use crate::models::report::Report;
use crate::repositories::{billetage_repository, report_repository};
use crate::services::billetage_service::{self, BilletageStore};
use crate::services::order_service::OrderService;
use std::sync::{Arc, Mutex as SyncMutex};
use tauri::AppHandle;
pub type ReportStore = Arc<SyncMutex<Vec<Report>>>;
pub fn load(app: &AppHandle) -> Vec<Report> {
    report_repository::load(app)
}
pub fn list_reports(reports: &ReportStore) -> Vec<Report> {
    reports.lock_safe().iter().rev().cloned().collect()
}
pub fn submit_report(
    app: &AppHandle,
    reports: &ReportStore,
    billetages: &BilletageStore,
    orders: &OrderService,
    cashier_username: String,
    payload: serde_json::Value,
) -> Result<(), String> {
    let cashier_username = cashier_username.trim().to_string();
    if cashier_username.is_empty() {
        return Err("Le caissier à l'origine du rapport est inconnu.".to_string());
    }
    if !payload.is_object() {
        return Err("Contenu du rapport invalide.".to_string());
    }
    let is_day = payload.get("period").and_then(|p| p.as_str()) == Some("jour");
    let paid = orders.get_paid();
    let mut records = billetages.lock_safe();
    let mut guard = reports.lock_safe();
    let target = if is_day {
        Some(billetage_service::close_target(
            &records, &guard, &paid, &payload,
        )?)
    } else {
        None
    };
    let id = guard.iter().map(|report| report.id).max().unwrap_or(0) + 1;
    guard.push(Report {
        id,
        cashier_username,
        created_at: clock::now_utc().to_rfc3339(),
        payload,
    });
    if let Err(err) = report_repository::save(app, &guard) {
        guard.pop();
        return Err(format!("Échec de l'enregistrement du rapport : {err}"));
    }
    if let Some(index) = target {
        let record = &mut records[index];
        let previous = (
            record.closed_at.replace(clock::now_utc().to_rfc3339()),
            record.report_id.replace(id),
        );
        if let Err(err) = billetage_repository::save(app, &records) {
            (records[index].closed_at, records[index].report_id) = previous;
            guard.pop();
            let _ = report_repository::save(app, &guard);
            return Err(format!("Échec de la clôture du jour : {err}"));
        }
    }
    Ok(())
}
