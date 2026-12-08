use crate::infrastructure::filesystem::{config_file_path, read_json, write_json};
use crate::models::billetage::Billetage;
use tauri::AppHandle;
const BILLETAGES_FILE_NAME: &str = "billetages.bin";
pub fn load(app: &AppHandle) -> Vec<Billetage> {
    config_file_path(app, BILLETAGES_FILE_NAME)
        .ok()
        .and_then(|path| read_json(&path))
        .unwrap_or_default()
}
pub fn save(app: &AppHandle, billetages: &[Billetage]) -> Result<(), String> {
    write_json(&config_file_path(app, BILLETAGES_FILE_NAME)?, billetages)
}
