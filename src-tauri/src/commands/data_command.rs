use crate::app::AppState;
use crate::models::data_transfer::{DataCategory, HistoryCategory, ImportMode};
use crate::services::{auth_service, data_service, history_service, removed_service};
use serde::Deserialize;
use std::collections::HashMap;
use tauri::State;
#[derive(Debug, Deserialize)]
#[serde(tag = "method", rename_all = "snake_case")]
pub enum DataCommand {
    ExportPrepare {
        categories: Vec<DataCategory>,
        username: String,
        password: String,
        file_password: String,
    },
    ImportPick,
    ImportInspect {
        path: String,
        file_password: String,
    },
    ImportApply {
        path: String,
        username: String,
        password: String,
        file_password: String,
        #[serde(default)]
        mode: ImportMode,
    },
    RestoreInspect {
        path: String,
        file_password: String,
    },
    RestoreApply {
        path: String,
        username: String,
        password: String,
        file_password: String,
    },
    HistoryOverview,
    RemovedLinks,
    HistoryExport {
        categories: Vec<HistoryCategory>,
        username: String,
        password: String,
        #[serde(default)]
        labels: HashMap<String, String>,
    },
}
#[tauri::command]
pub async fn data(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    command: DataCommand,
) -> Result<serde_json::Value, String> {
    match command {
        DataCommand::ExportPrepare {
            categories,
            username,
            password,
            file_password,
        } => {
            auth_service::verify_admin_password(
                &state.accounts,
                &state.auth_attempts,
                &username,
                &password,
            )?;
            Ok(serde_json::json!(data_service::prepare_export(
                &app,
                &categories,
                &file_password,
                &username
            )?))
        }
        DataCommand::ImportPick => Ok(serde_json::json!(data_service::pick_import(&app).await?)),
        DataCommand::ImportInspect {
            path,
            file_password,
        } => Ok(serde_json::json!(data_service::inspect_import(
            &app,
            path,
            &file_password
        )?)),
        DataCommand::ImportApply {
            path,
            username,
            password,
            file_password,
            mode,
        } => {
            auth_service::verify_admin_password(
                &state.accounts,
                &state.auth_attempts,
                &username,
                &password,
            )?;
            Ok(serde_json::json!(data_service::apply_import(
                &app,
                path,
                &file_password,
                mode
            )?))
        }
        DataCommand::RestoreInspect {
            path,
            file_password,
        } => Ok(serde_json::json!(data_service::inspect_restore(
            path,
            &file_password
        )?)),
        DataCommand::RestoreApply {
            path,
            username,
            password,
            file_password,
        } => Ok(serde_json::json!(data_service::restore_import(
            &app,
            &state.auth_attempts,
            path,
            &username,
            &password,
            &file_password
        )?)),
        DataCommand::HistoryOverview => {
            Ok(serde_json::json!(history_service::overview(&app)))
        }
        DataCommand::RemovedLinks => Ok(serde_json::json!(removed_service::current(&app))),
        DataCommand::HistoryExport {
            categories,
            username,
            password,
            labels,
        } => {
            auth_service::verify_admin_password(
                &state.accounts,
                &state.auth_attempts,
                &username,
                &password,
            )?;
            Ok(serde_json::json!(history_service::prepare_export(
                &app,
                &categories,
                &labels
            )?))
        }
    }
}