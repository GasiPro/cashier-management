use crate::app::AppState;
use crate::models::billetage::BilletageLine;
use crate::services::billetage_service;
use serde::Deserialize;
use tauri::State;
#[derive(Debug, Deserialize)]
#[serde(tag = "method", rename_all = "snake_case")]
pub enum BilletageCommand {
    List,
    Submit {
        cashier_username: String,
        theoretical: i64,
        reason: Option<String>,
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
        BilletageCommand::Submit {
            cashier_username,
            theoretical,
            reason,
            lines,
            day,
        } => {
            billetage_service::submit_billetage(
                &app,
                &state.billetages,
                cashier_username,
                theoretical,
                reason,
                lines,
                day,
            )?;
            Ok(serde_json::Value::Null)
        }
    }
}
