use crate::app::sync::LockExt;
use crate::config::internet_config::{INTERNET_PROBE_ADDRESSES, INTERNET_PROBE_TIMEOUT_SECS};
use crate::models::internet::InternetStatus;
use crate::services::setting_service;
use std::sync::{Arc, Mutex as SyncMutex};
use std::time::Duration;
use tauri::AppHandle;
use tokio::net::TcpStream;
use tokio::time::timeout;
pub type InternetState = Arc<SyncMutex<InternetStatus>>;
pub fn new_state() -> InternetState {
    Arc::new(SyncMutex::new(InternetStatus::default()))
}
pub fn snapshot(state: &InternetState) -> InternetStatus {
    *state.lock_safe()
}
fn apply_enabled(state: &InternetState, enabled: bool) {
    let mut status = state.lock_safe();
    status.enabled = enabled;
    status.online = status.online && enabled;
}
pub fn load(app: &AppHandle, state: &InternetState) {
    apply_enabled(state, setting_service::get_internet_enabled(app));
}
pub fn set_enabled(app: &AppHandle, state: &InternetState, value: bool) -> Result<(), String> {
    setting_service::set_internet_enabled(app, value)?;
    apply_enabled(state, value);
    Ok(())
}
async fn reachable() -> bool {
    let limit = Duration::from_secs(INTERNET_PROBE_TIMEOUT_SECS);
    for address in INTERNET_PROBE_ADDRESSES {
        if matches!(timeout(limit, TcpStream::connect(address)).await, Ok(Ok(_))) {
            return true;
        }
    }
    false
}
pub async fn refresh(state: &InternetState) -> InternetStatus {
    let reached = snapshot(state).enabled && reachable().await;
    let mut status = state.lock_safe();
    status.online = reached && status.enabled;
    *status
}
