use crate::infrastructure::filesystem::{config_file_path, read_json, write_json};
use crate::models::data_transfer::RemovedLinks;
use tauri::AppHandle;
const REMOVED_FILE_NAME: &str = "removed.bin";
pub fn load(app: &AppHandle) -> RemovedLinks {
    config_file_path(app, REMOVED_FILE_NAME)
        .ok()
        .and_then(|path| read_json(&path))
        .unwrap_or_default()
}
pub fn save(app: &AppHandle, links: &RemovedLinks) -> Result<(), String> {
    write_json(&config_file_path(app, REMOVED_FILE_NAME)?, links)
}