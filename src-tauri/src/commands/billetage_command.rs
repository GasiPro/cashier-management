use crate::app::AppState;
use crate::models::billetage::{BilletageKind, BilletageLine};
use crate::services::billetage_service;
use serde::Deserialize;
use tauri::State;
#[derive(Debug, Deserialize)]
#[serde(tag = "method", rename_all = "snake_case")]
pub enum BilletageCommand {
    List,
    Verified,
    Closes,
    Submit {
        cashier_username: String,
        theoretical: i64,
        reason: Option<String>,
        recount_reason: Option<String>,
        kind: Option<BilletageKind>,
        lines: Vec<BilletageLine>,
        day: Option<String>,
    },
}
#[tauri::command]
pub async fn billetage(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    command: BilletageCommand,
) -> Result<serde_json::Value, String> {
    match command {
        BilletageCommand::List => Ok(serde_json::json!(billetage_service::list_billetages(
            &state.billetages
        ))),
        BilletageCommand::Verified => Ok(serde_json::json!(billetage_service::verified_days(
            &state.billetages,
            &state.order_service.get_paid()
        ))),
        BilletageCommand::Closes => Ok(serde_json::json!(billetage_service::closes(
            &state.billetages,
            &state.reports,
            &state.order_service.get_paid()
        ))),
        BilletageCommand::Submit {
            cashier_username,
            theoretical,
            reason,
            recount_reason,
            kind,
            lines,
            day,
        } => {
            billetage_service::submit_billetage(
                &app,
                &state.billetages,
                &state.reports,
                &state.order_service,
                cashier_username,
                theoretical,
                reason,
                recount_reason,
                kind,
                lines,
                day,
            )?;
            Ok(serde_json::Value::Null)
        }
    }
}
