use crate::app::{runtime, AppState};
use crate::infrastructure::websocket::broadcast_to_approved;
use crate::models::connection::ServerMessage;
use crate::models::account::UserType;
use crate::models::internet::InternetStatus;
use crate::models::setting::{AppMode, DateTimeSettings, LocaleSettings};
use crate::services::{internet_service, setting_service};
use serde::Deserialize;
use tauri::Manager;
#[derive(Debug, Deserialize)]
#[serde(tag = "method", rename_all = "snake_case")]
pub enum SettingsCommand {
    ThemeGet { user_type: UserType, username: String },
    ThemeSet { user_type: UserType, username: String, value: String },
    BackgroundColorGet { user_type: UserType, username: String },
    BackgroundColorSet { user_type: UserType, username: String, value: String },
    FontSizeGet { user_type: UserType, username: String },
    FontSizeSet { user_type: UserType, username: String, value: u32 },
    DatetimeGet,
    DatetimeSet { value: DateTimeSettings },
    LocaleGet,
    LocaleSet { value: LocaleSettings },
    ActivationGet,
    ActivationSet { value: String },
    OrganizationGet,
    OrganizationSet { name: String, email: String, phone: String },
    ModeGet,
    ModeSet { value: String },
    InternetSet { value: bool },
    InternetRetry,
}
async fn broadcast_datetime(app: &tauri::AppHandle) {
    let state = app.state::<AppState>();
    broadcast_to_approved(
        &state.peers,
        &ServerMessage::DateTime {
            data: setting_service::datetime_sync(app),
        },
    )
    .await;
}
async fn refresh_internet(app: &tauri::AppHandle) -> InternetStatus {
    let state = app.state::<AppState>();
    let status = internet_service::refresh(&state.internet).await;
    broadcast_to_approved(&state.peers, &ServerMessage::Internet { data: status }).await;
    status
}
#[tauri::command]
pub async fn settings(
    app: tauri::AppHandle,
    command: SettingsCommand,
) -> Result<serde_json::Value, String> {
    match command {
        SettingsCommand::ThemeGet { user_type, username } => Ok(serde_json::json!(
            setting_service::get_theme(&app, user_type, &username)
        )),
        SettingsCommand::ThemeSet { user_type, username, value } => Ok(serde_json::json!(
            setting_service::set_theme(&app, user_type, &username, value).await?
        )),
        SettingsCommand::BackgroundColorGet { user_type, username } => Ok(serde_json::json!(
            setting_service::get_background_color(&app, user_type, &username)
        )),
        SettingsCommand::BackgroundColorSet { user_type, username, value } => Ok(serde_json::json!(
            setting_service::set_background_color(&app, user_type, &username, value).await?
        )),
        SettingsCommand::FontSizeGet { user_type, username } => Ok(serde_json::json!(
            setting_service::get_font_size(&app, user_type, &username)
        )),
        SettingsCommand::FontSizeSet { user_type, username, value } => Ok(serde_json::json!(
            setting_service::set_font_size(&app, user_type, &username, value).await?
        )),
        SettingsCommand::DatetimeGet => Ok(serde_json::json!(setting_service::get_datetime(&app))),
        SettingsCommand::DatetimeSet { value } => {
            let saved = setting_service::set_datetime(&app, value)?;
            broadcast_datetime(&app).await;
            Ok(serde_json::json!(saved))
        }
        SettingsCommand::LocaleGet => Ok(serde_json::json!(setting_service::get_locale(&app))),
        SettingsCommand::LocaleSet { value } => {
            let saved = setting_service::set_locale(&app, value)?;
            broadcast_datetime(&app).await;
            Ok(serde_json::json!(saved))
        }
        SettingsCommand::ActivationGet => Ok(serde_json::json!(setting_service::is_activated(&app))),
        SettingsCommand::ActivationSet { value } => Ok(serde_json::json!(
            setting_service::activate(&app, value).await?
        )),
        SettingsCommand::OrganizationGet => Ok(serde_json::json!(setting_service::load_organization(&app))),
        SettingsCommand::OrganizationSet { name, email, phone } => Ok(serde_json::json!(
            setting_service::set_organization(&app, &name, &email, &phone)?
        )),
        SettingsCommand::ModeGet => Ok(serde_json::json!(setting_service::load_mode(&app))),
        SettingsCommand::ModeSet { value } => {
            let mode = setting_service::set_mode(&app, &value)?;
            if mode == AppMode::Caisse {
                runtime::start_caisse(&app);
            }
            Ok(serde_json::json!(mode))
        }
        SettingsCommand::InternetSet { value } => {
            let state = app.state::<AppState>();
            internet_service::set_enabled(&app, &state.internet, value)?;
            Ok(serde_json::json!(refresh_internet(&app).await))
        }
        SettingsCommand::InternetRetry => Ok(serde_json::json!(refresh_internet(&app).await)),
    }
}
