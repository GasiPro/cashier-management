use crate::app::runtime;
use crate::config::clock;
use crate::config::rate_limit::AttemptTracker;
use crate::config::setting_config::{
    clamp_font_size, clamp_max_connected_devices, DATE_FORMATS, LANGUAGES, MAX_CLOCK_OFFSET_SECS,
    MAX_UTC_OFFSET_SECS, PRODUCT_KEY, REGIONS,
};
use crate::infrastructure::filesystem::load_binary_file;
use crate::models::account::{AccountStatus, UserType};
use crate::models::data_transfer::{
    ApplicationData, ApplicationSummary, BusinessData, BusinessSummary, DataCategory, DataSummary,
    ExportPackage, ExportPrepared, ImportApplied, ImportPicked, PricingData, UsersData,
    UsersSummary, EXPORT_FORMAT, EXPORT_VERSION,
};
use crate::models::setting::{AppMode, AppSettings};
use crate::repositories::order_repository::OrderApi;
use crate::repositories::{
    account_repository, connection_repository, pricing_repository, report_repository,
    setting_repository, stock_repository,
};
use crate::services::{auth_service, setting_service};
use aes_gcm::aead::{Aead, AeadCore, KeyInit, OsRng, Payload};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use argon2::Argon2;
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;
const INVALID_FILE: &str = "Ce fichier n'est pas une exportation valide.";
const NO_CATEGORY: &str = "Aucune catégorie sélectionnée.";
const NEWER_VERSION: &str = "Ce fichier a été créé par une version plus récente de l'application.";
const EMPTY_FILE: &str = "Le fichier ne contient aucune donnée à importer.";
const NO_ACTIVE_ADMIN: &str = "Le fichier ne contient aucun administrateur actif.";
const NOT_RESTORABLE: &str = "Cette sauvegarde est incomplète : elle doit contenir les utilisateurs et les paramètres de l'application.";
const ALREADY_INSTALLED: &str = "L'installation est déjà terminée.";
const ENCRYPT_FAILED: &str = "Échec du chiffrement.";
const BAD_FILE_PASSWORD: &str = "Mot de passe du fichier incorrect ou fichier corrompu.";
const EXPORT_MAGIC: &[u8] = b"GSPE";
const SALT_LEN: usize = 16;
const NONCE_LEN: usize = 12;
const KEY_LEN: usize = 32;
const MIN_FILE_PASSWORD_LEN: usize = 8;
fn derive_cipher(password: &str, salt: &[u8]) -> Result<Aes256Gcm, String> {
    let mut key = [0u8; KEY_LEN];
    Argon2::default()
        .hash_password_into(password.as_bytes(), salt, &mut key)
        .map_err(|_| ENCRYPT_FAILED.to_string())?;
    Ok(Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key)))
}
fn seal(plain: &[u8], password: &str) -> Result<Vec<u8>, String> {
    let random = Aes256Gcm::generate_key(OsRng);
    let salt = &random[..SALT_LEN];
    let cipher = derive_cipher(password, salt)?;
    let nonce = Aes256Gcm::generate_nonce(OsRng);
    let sealed = cipher
        .encrypt(
            &nonce,
            Payload {
                msg: plain,
                aad: EXPORT_MAGIC,
            },
        )
        .map_err(|_| ENCRYPT_FAILED.to_string())?;
    let mut out = Vec::with_capacity(EXPORT_MAGIC.len() + SALT_LEN + NONCE_LEN + sealed.len());
    out.extend_from_slice(EXPORT_MAGIC);
    out.extend_from_slice(salt);
    out.extend_from_slice(&nonce);
    out.extend_from_slice(&sealed);
    Ok(out)
}
fn open(bytes: &[u8], password: &str) -> Result<Vec<u8>, String> {
    if !bytes.starts_with(EXPORT_MAGIC) || bytes.len() <= EXPORT_MAGIC.len() + SALT_LEN + NONCE_LEN
    {
        return Err(INVALID_FILE.to_string());
    }
    let (salt, rest) = bytes[EXPORT_MAGIC.len()..].split_at(SALT_LEN);
    let (nonce, sealed) = rest.split_at(NONCE_LEN);
    derive_cipher(password, salt)?
        .decrypt(
            Nonce::from_slice(nonce),
            Payload {
                msg: sealed,
                aad: EXPORT_MAGIC,
            },
        )
        .map_err(|_| BAD_FILE_PASSWORD.to_string())
}
fn next_free(current: i64, used: impl Iterator<Item = i64>) -> i64 {
    used.map(|id| id.saturating_add(1)).fold(current, i64::max)
}
fn users_data(app: &AppHandle) -> UsersData {
    UsersData {
        accounts: account_repository::load(app),
        connection_history: connection_repository::load_history(app),
        connection_blacklist: connection_repository::load_blacklist(app),
    }
}
fn business_data(app: &AppHandle) -> BusinessData {
    let orders = OrderApi::load_orders(app);
    let next_order_id = next_free(OrderApi::load_next_id(app), orders.iter().map(|o| o.id));
    let next_group_id = next_free(
        OrderApi::load_next_group_id(app),
        orders.iter().map(|o| o.group_id),
    );
    let (currency, custom_currencies) = pricing_repository::load_currency(app);
    BusinessData {
        orders,
        next_order_id,
        next_group_id,
        pricing: PricingData {
            items: pricing_repository::load(app).unwrap_or_default(),
            currency,
            custom_currencies,
            denominations: pricing_repository::load_denominations(app),
            history: pricing_repository::load_history(app),
            log: pricing_repository::load_log(app),
        },
        stock: stock_repository::load(app),
        reports: report_repository::load(app),
    }
}
fn export_package(app: &AppHandle, categories: &[DataCategory]) -> Result<ExportPackage, String> {
    if categories.is_empty() {
        return Err(NO_CATEGORY.to_string());
    }
    let has = |category: DataCategory| categories.contains(&category);
    Ok(ExportPackage {
        format: EXPORT_FORMAT.to_string(),
        version: EXPORT_VERSION,
        exported_at: clock::now_utc().to_rfc3339(),
        users: has(DataCategory::Users).then(|| users_data(app)),
        application: has(DataCategory::Application).then(|| ApplicationData {
            settings: setting_repository::load(app),
        }),
        business: has(DataCategory::Business).then(|| business_data(app)),
    })
}
fn summarize(package: &ExportPackage) -> DataSummary {
    DataSummary {
        exported_at: package.exported_at.clone(),
        users: package.users.as_ref().map(|users| UsersSummary {
            accounts: users.accounts.len(),
            connection_history: users.connection_history.len(),
            blacklist: users.connection_blacklist.len(),
        }),
        application: package
            .application
            .as_ref()
            .map(|application| ApplicationSummary {
                display_profiles: application.settings.users.len(),
                organization: application
                    .settings
                    .organization
                    .as_ref()
                    .map(|organization| organization.name.clone()),
                mode: application.settings.mode,
            }),
        business: package.business.as_ref().map(|business| BusinessSummary {
            orders: business.orders.len(),
            pricing_items: business.pricing.items.len(),
            price_entries: business.pricing.history.len() + business.pricing.log.len(),
            stock_items: business.stock.quantities.len(),
            stock_history: business.stock.history.len(),
            reports: business.reports.len(),
        }),
    }
}
fn validate_settings(settings: &mut AppSettings) -> Result<(), String> {
    let datetime = &settings.datetime;
    let valid = LANGUAGES.contains(&settings.locale.language.as_str())
        && REGIONS.contains(&settings.locale.region.as_str())
        && DATE_FORMATS.contains(&datetime.date_format.as_str())
        && datetime.utc_offset_secs.unsigned_abs() <= MAX_UTC_OFFSET_SECS as u32
        && datetime.offset_secs.unsigned_abs() <= MAX_CLOCK_OFFSET_SECS as u64;
    if !valid {
        return Err(INVALID_FILE.to_string());
    }
    settings.max_connected_devices = clamp_max_connected_devices(settings.max_connected_devices);
    for prefs in settings.users.values_mut() {
        prefs.font_size = clamp_font_size(prefs.font_size);
    }
    Ok(())
}
fn parse_package(bytes: &[u8]) -> Result<ExportPackage, String> {
    let mut package: ExportPackage =
        serde_json::from_slice(bytes).map_err(|_| INVALID_FILE.to_string())?;
    if package.format != EXPORT_FORMAT {
        return Err(INVALID_FILE.to_string());
    }
    if package.version > EXPORT_VERSION {
        return Err(NEWER_VERSION.to_string());
    }
    if package.users.is_none() && package.application.is_none() && package.business.is_none() {
        return Err(EMPTY_FILE.to_string());
    }
    if let Some(users) = &package.users {
        let has_admin = users
            .accounts
            .iter()
            .any(|a| a.user_type == UserType::Admin && a.status == AccountStatus::Active);
        if !has_admin {
            return Err(NO_ACTIVE_ADMIN.to_string());
        }
    }
    if let Some(application) = package.application.as_mut() {
        validate_settings(&mut application.settings)?;
    }
    Ok(package)
}
fn apply_users(app: &AppHandle, users: &UsersData) -> Result<(), String> {
    account_repository::save(app, &users.accounts)?;
    connection_repository::save_blacklist(app, &users.connection_blacklist)?;
    connection_repository::save_history(app, &users.connection_history)
}
fn apply_business(app: &AppHandle, business: &BusinessData) -> Result<(), String> {
    let next_order_id = next_free(business.next_order_id, business.orders.iter().map(|o| o.id));
    let next_group_id = next_free(
        business.next_group_id,
        business.orders.iter().map(|o| o.group_id),
    );
    OrderApi::persist(app, &business.orders, next_order_id, next_group_id)?;
    let pricing = &business.pricing;
    pricing_repository::save(app, &pricing.items)?;
    pricing_repository::save_currency(
        app,
        pricing.currency.clone(),
        pricing.custom_currencies.clone(),
    )?;
    pricing_repository::save_denominations(app, pricing.denominations.clone())?;
    pricing_repository::update_history(app, |history| *history = pricing.history.clone())?;
    pricing_repository::update_log(app, |log| *log = pricing.log.clone())?;
    stock_repository::save(app, &business.stock)?;
    report_repository::save(app, &business.reports)
}
fn apply_package(app: &AppHandle, package: &ExportPackage) -> Result<bool, String> {
    let previous_mode = setting_service::load_mode(app);
    if let Some(users) = &package.users {
        apply_users(app, users)?;
    }
    if let Some(application) = &package.application {
        setting_repository::save(app, &application.settings)?;
    }
    if let Some(business) = &package.business {
        apply_business(app, business)?;
    }
    Ok(match (previous_mode, setting_service::load_mode(app)) {
        (Some(AppMode::Caisse), Some(AppMode::Caisse)) => {
            runtime::reload_state(app);
            false
        }
        (_, Some(AppMode::Caisse)) => {
            runtime::start_caisse(app);
            false
        }
        (Some(AppMode::Caisse), _) => true,
        _ => false,
    })
}
async fn pick_file(app: &AppHandle) -> Result<Option<String>, String> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .add_filter("BACKUP", &["backup"])
        .pick_file(move |picked| {
            let _ = sender.send(picked);
        });
    let picked = receiver.await.map_err(|e| e.to_string())?;
    picked
        .map(|file| {
            file.into_path()
                .map(|path| path.to_string_lossy().into_owned())
                .map_err(|e| e.to_string())
        })
        .transpose()
}
pub fn prepare_export(
    app: &AppHandle,
    categories: &[DataCategory],
    file_password: &str,
) -> Result<ExportPrepared, String> {
    if file_password.chars().count() < MIN_FILE_PASSWORD_LEN {
        return Err(format!(
            "Le mot de passe doit contenir au moins {MIN_FILE_PASSWORD_LEN} caractères."
        ));
    }
    let package = export_package(app, categories)?;
    let plain = serde_json::to_vec(&package).map_err(|e| e.to_string())?;
    Ok(ExportPrepared {
        summary: summarize(&package),
        data: seal(&plain, file_password)?,
    })
}
pub async fn pick_import(app: &AppHandle) -> Result<Option<ImportPicked>, String> {
    let Some(path) = pick_file(app).await? else {
        return Ok(None);
    };
    if !load_binary_file(path.clone())?.starts_with(EXPORT_MAGIC) {
        return Err(INVALID_FILE.to_string());
    }
    Ok(Some(ImportPicked { path }))
}
fn read_package(path: String, file_password: &str) -> Result<ExportPackage, String> {
    parse_package(&open(&load_binary_file(path)?, file_password)?)
}
fn ensure_restorable(package: &ExportPackage) -> Result<&UsersData, String> {
    let (Some(users), Some(application)) = (&package.users, &package.application) else {
        return Err(NOT_RESTORABLE.to_string());
    };
    let settings = &application.settings;
    let complete = settings.activated
        && settings.product_key == PRODUCT_KEY
        && settings.mode.is_some()
        && settings.organization.is_some();
    if complete {
        Ok(users)
    } else {
        Err(NOT_RESTORABLE.to_string())
    }
}
pub fn inspect_import(path: String, file_password: &str) -> Result<DataSummary, String> {
    Ok(summarize(&read_package(path, file_password)?))
}
pub fn apply_import(
    app: &AppHandle,
    path: String,
    file_password: &str,
) -> Result<ImportApplied, String> {
    let package = read_package(path, file_password)?;
    let restart_required = apply_package(app, &package)?;
    Ok(ImportApplied {
        summary: summarize(&package),
        restart_required,
    })
}
pub fn inspect_restore(path: String, file_password: &str) -> Result<DataSummary, String> {
    let package = read_package(path, file_password)?;
    ensure_restorable(&package)?;
    Ok(summarize(&package))
}
pub(crate) fn restore_import(
    app: &AppHandle,
    auth_attempts: &AttemptTracker,
    path: String,
    username: &str,
    password: &str,
    file_password: &str,
) -> Result<ImportApplied, String> {
    if setting_service::is_setup_complete(app) {
        return Err(ALREADY_INSTALLED.to_string());
    }
    let package = read_package(path, file_password)?;
    let users = ensure_restorable(&package)?;
    auth_service::verify_backup_admin(&users.accounts, auth_attempts, username, password)?;
    let restart_required = apply_package(app, &package)?;
    Ok(ImportApplied {
        summary: summarize(&package),
        restart_required,
    })
}
