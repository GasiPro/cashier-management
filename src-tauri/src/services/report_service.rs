use crate::app::sync::LockExt;
use crate::config::clock;
use crate::models::report::Report;
use crate::repositories::report_repository;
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
    if payload.get("period").and_then(|p| p.as_str()) == Some("jour") {
        let day = payload.get("day").and_then(|d| d.as_str()).unwrap_or_default();
        if !billetage_service::is_day_verified(&billetages.lock_safe(), &orders.get_paid(), day) {
            return Err("Ce jour doit être vérifié par un billetage avant l'export.".to_string());
        }
    }
    let mut guard = reports.lock_safe();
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
    Ok(())
}
