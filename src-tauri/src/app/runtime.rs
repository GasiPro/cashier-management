use crate::app::sync::LockExt;
use crate::app::AppState;
use crate::config::{clock, rate_limit};
use crate::infrastructure::websocket::{self, WsContext};
use crate::services::{
    account_service, billetage_service, connection_service, internet_service, pricing_service,
    report_service, setting_service, stock_service,
};
use std::sync::{Arc, Mutex as SyncMutex};
use tauri::{AppHandle, Manager};
pub fn reload_state(app: &AppHandle) {
    let state = app.state::<AppState>();
    let datetime = setting_service::get_datetime(app);
    clock::configure(datetime.auto, datetime.offset_secs, datetime.utc_offset_secs);
    *state.max_connected_devices.lock_safe() =
        setting_service::load_settings(app).max_connected_devices;
    *state.accounts.lock_safe() = account_service::load(app);
    *state.blacklist.lock_safe() = connection_service::load_blacklist(app);
    *state.connection_history.lock_safe() = connection_service::load_history(app);
    *state.pricing.lock_safe() = pricing_service::load_or_bootstrap(app);
    *state.reports.lock_safe() = report_service::load(app);
    *state.billetages.lock_safe() = billetage_service::load(app);
    stock_service::migrate_item_ids(app, &state.pricing);
    *state.stock.lock_safe() = stock_service::load(app);
    state.order_service.load(app);
    internet_service::load(app, &state.internet);
}
pub fn start_caisse(app: &AppHandle) {
    reload_state(app);
    let state = app.state::<AppState>();
    let ctx = WsContext {
        order_service: state.order_service.clone(),
        peers: state.peers.clone(),
        max_connected_devices: state.max_connected_devices.clone(),
        accounts: state.accounts.clone(),
        app_handle: Arc::new(SyncMutex::new(Some(app.clone()))),
        blacklist: state.blacklist.clone(),
        connection_history: state.connection_history.clone(),
        pricing: state.pricing.clone(),
        sessions: state.sessions.clone(),
        connection_attempts: rate_limit::new_tracker(),
        internet: state.internet.clone(),
    };
    websocket::start_clock(ctx.peers.clone());
    websocket::start_internet_monitor(ctx.peers.clone(), ctx.internet.clone());
    websocket::start_server(ctx);
}
