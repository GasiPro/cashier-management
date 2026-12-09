use crate::app::runtime;
use crate::config::clock;
use crate::config::pricing_config::{MAX_CUSTOM_CURRENCIES, MAX_DENOMINATIONS};
use crate::config::rate_limit::AttemptTracker;
use crate::config::setting_config::{
    clamp_font_size, clamp_max_connected_devices, is_valid_custom_port, DATE_FORMATS, LANGUAGES,
    MAX_CLOCK_OFFSET_SECS, MAX_UTC_OFFSET_SECS, PRODUCT_KEY, REGIONS,
};
use crate::infrastructure::filesystem::{
    config_file_path, load_binary_file, machine_id, machine_name, read_json, write_json,
};
use crate::models::account::{AccountStatus, StoredAccount, UserType};
use crate::models::connection::{next_blacklist_id, BlacklistEntry, BlacklistType};
use crate::models::data_transfer::{
    ApplicationData, ApplicationSummary, BusinessData, BusinessSummary, DataCategory, DataSummary,
    DeviceBlueprint, ExportPackage, ExportPrepared, ImportApplied, ImportMode, ImportPicked,
    ImportWarning, PricingData, RemovedSummary, SourceBlueprint, SourceSummary, StockBackup, UserBlueprint, UsersData,
    UsersSummary, EXPORT_FORMAT, EXPORT_VERSION,
};
use crate::models::billetage::Billetage;
use crate::models::order::{Order, OrderStatus};
use crate::models::report::Report;
use crate::models::setting::{AppMode, AppSettings};
use crate::repositories::order_repository::OrderApi;
use crate::repositories::{
    account_repository, billetage_repository, connection_repository, pricing_repository,
    report_repository, setting_repository, stock_repository,
};
use crate::services::{auth_service, removed_service, setting_service};
use aes_gcm::aead::{Aead, AeadCore, KeyInit, OsRng, Payload};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use argon2::Argon2;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;
use uuid::Uuid;
const INVALID_FILE: &str = "Ce fichier n'est pas une exportation valide.";
const NO_CATEGORY: &str = "Aucune catégorie sélectionnée.";
const NEWER_VERSION: &str = "Ce fichier a été créé par une version plus récente de l'application.";
const EMPTY_FILE: &str = "Le fichier ne contient aucune donnée à importer.";
const NO_ACTIVE_ADMIN: &str = "Le fichier ne contient aucun administrateur actif.";
const NOT_RESTORABLE: &str = "Cette sauvegarde est incomplète : seule une sauvegarde complète peut être restaurée lors de l'installation.";
const ALREADY_INSTALLED: &str = "L'installation est déjà terminée.";
const ENCRYPT_FAILED: &str = "Échec du chiffrement.";
const BAD_FILE_PASSWORD: &str = "Mot de passe du fichier incorrect ou fichier corrompu.";
const IMPORTS_FILE: &str = "imports.bin";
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
fn split_blacklist(entries: Vec<BlacklistEntry>) -> (Vec<BlacklistEntry>, Vec<BlacklistEntry>) {
    entries
        .into_iter()
        .partition(|entry| entry.entry_type == BlacklistType::Ip)
}
fn users_data(app: &AppHandle) -> UsersData {
    UsersData {
        accounts: account_repository::load(app)
            .into_iter()
            .map(|mut account| {
                account.history.clear();
                account
            })
            .collect(),
        connection_blacklist: split_blacklist(connection_repository::load_blacklist(app)).1,
        display_prefs: setting_repository::load(app).users,
    }
}
fn application_data(app: &AppHandle) -> ApplicationData {
    let mut settings = setting_repository::load(app);
    settings.users.clear();
    ApplicationData {
        settings,
        ip_blacklist: split_blacklist(connection_repository::load_blacklist(app)).0,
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
        },
        stock: StockBackup {
            quantities: stock_repository::load(app).quantities,
        },
        reports: report_repository::load(app),
        billetages: Some(billetage_repository::load(app)),
    }
}
fn source_blueprint(app: &AppHandle, username: &str) -> Option<SourceBlueprint> {
    let username = username.trim();
    let account = account_repository::load(app)
        .into_iter()
        .find(|a| a.username.eq_ignore_ascii_case(username))?;
    Some(SourceBlueprint {
        device: DeviceBlueprint {
            id: machine_id().map(|id| id.to_string()).unwrap_or_default(),
            name: machine_name(),
        },
        user: UserBlueprint {
            id: account.id,
            username: account.username,
            display_name: account.display_name,
        },
    })
}
fn export_package(
    app: &AppHandle,
    categories: &[DataCategory],
    username: &str,
) -> Result<ExportPackage, String> {
    if categories.is_empty() {
        return Err(NO_CATEGORY.to_string());
    }
    let has = |category: DataCategory| categories.contains(&category);
    Ok(ExportPackage {
        format: EXPORT_FORMAT.to_string(),
        version: EXPORT_VERSION,
        exported_at: clock::now_utc().to_rfc3339(),
        source: source_blueprint(app, username),
        users: has(DataCategory::Users).then(|| users_data(app)),
        application: has(DataCategory::Application).then(|| application_data(app)),
        business: has(DataCategory::Business).then(|| business_data(app)),
    })
}
fn summarize(package: &ExportPackage) -> DataSummary {
    DataSummary {
        exported_at: package.exported_at.clone(),
        warning: None,
        source: package.source.as_ref().map(|source| SourceSummary {
            device: source.device.name.clone(),
            username: source.user.username.clone(),
            display_name: source.user.display_name.clone(),
        }),
        users: package.users.as_ref().map(|users| UsersSummary {
            accounts: users.accounts.len(),
            blacklist: users.connection_blacklist.len(),
            display_profiles: users.display_prefs.len(),
        }),
        application: package
            .application
            .as_ref()
            .map(|application| ApplicationSummary {
                blacklist: application.ip_blacklist.len(),
                organization: application.settings.organization.clone(),
                mode: application.settings.mode,
                activated: application.settings.activated,
                has_product_key: !application.settings.product_key.is_empty(),
                max_connected_devices: application.settings.max_connected_devices,
                custom_port: application.settings.custom_port,
                internet_enabled: application.settings.internet_enabled,
                locale: application.settings.locale.clone(),
                datetime: application.settings.datetime.clone(),
            }),
        business: package.business.as_ref().map(|business| {
            let count = |status: OrderStatus| {
                business
                    .orders
                    .iter()
                    .filter(|order| order.status == status)
                    .count()
            };
            let items = &business.pricing.items;
            BusinessSummary {
                orders: business.orders.len(),
                orders_pending: count(OrderStatus::EnAttente),
                orders_paid: count(OrderStatus::Paye),
                orders_rejected: count(OrderStatus::Rejetee),
                next_order_id: business.next_order_id,
                next_group_id: business.next_group_id,
                pricing_items: items.len(),
                pricing_categories: items
                    .iter()
                    .map(|item| item.category.as_str())
                    .collect::<HashSet<_>>()
                    .len(),
                pricing_available: items.iter().filter(|item| item.available).count(),
                pricing_editable: items.iter().filter(|item| item.price_editable).count(),
                pricing_rules: items
                    .iter()
                    .filter(|item| item.majoration.is_some() || item.reduction.is_some())
                    .count(),
                currency: business.pricing.currency.clone(),
                custom_currencies: business.pricing.custom_currencies.len(),
                denominations: business.pricing.denominations.len(),
                stock_items: business.stock.quantities.len(),
                reports: business.reports.len(),
            }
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
    settings.custom_port = settings.custom_port.filter(|port| is_valid_custom_port(*port));
    Ok(())
}
fn normalize_package(package: &mut ExportPackage) {
    let legacy_prefs = package
        .application
        .as_mut()
        .map(|application| std::mem::take(&mut application.settings.users))
        .unwrap_or_default();
    let Some(users) = package.users.as_mut() else {
        return;
    };
    for (key, prefs) in legacy_prefs {
        users.display_prefs.entry(key).or_insert(prefs);
    }
    for prefs in users.display_prefs.values_mut() {
        prefs.font_size = clamp_font_size(prefs.font_size);
    }
    for account in users.accounts.iter_mut() {
        account.history.clear();
    }
    let (ip, other) = split_blacklist(std::mem::take(&mut users.connection_blacklist));
    users.connection_blacklist = other;
    if let Some(application) = package.application.as_mut() {
        for entry in ip {
            let known = application
                .ip_blacklist
                .iter()
                .any(|e| e.value.eq_ignore_ascii_case(&entry.value));
            if !known {
                application.ip_blacklist.push(entry);
            }
        }
    }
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
    normalize_package(&mut package);
    Ok(package)
}
fn replace_blacklist(app: &AppHandle, list: &[BlacklistEntry], ip: bool) -> Result<(), String> {
    let mut entries: Vec<BlacklistEntry> = connection_repository::load_blacklist(app)
        .into_iter()
        .filter(|entry| (entry.entry_type == BlacklistType::Ip) != ip)
        .collect();
    for incoming in list {
        let mut entry = incoming.clone();
        entry.id = next_blacklist_id();
        entries.push(entry);
    }
    connection_repository::save_blacklist(app, &entries)
}
fn apply_users(app: &AppHandle, users: &UsersData) -> Result<(), String> {
    let known = account_repository::load(app);
    let accounts: Vec<StoredAccount> = users
        .accounts
        .iter()
        .cloned()
        .map(|mut account| {
            if let Some(local) = known
                .iter()
                .find(|a| !account.id.is_empty() && a.id == account.id)
            {
                account.history = local.history.clone();
            }
            account
        })
        .collect();
    account_repository::save(app, &accounts)?;
    replace_blacklist(app, &users.connection_blacklist, false)?;
    let mut settings = setting_repository::load(app);
    settings.users = users.display_prefs.clone();
    setting_repository::save(app, &settings)
}
fn apply_application(app: &AppHandle, application: &ApplicationData) -> Result<(), String> {
    let mut settings = application.settings.clone();
    settings.users = setting_repository::load(app).users;
    setting_repository::save(app, &settings)?;
    replace_blacklist(app, &application.ip_blacklist, true)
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
    let mut stock = stock_repository::load(app);
    stock.quantities = business.stock.quantities.clone();
    stock_repository::save(app, &stock)?;
    report_repository::save(app, &business.reports)?;
    match &business.billetages {
        Some(billetages) => billetage_repository::save(app, billetages),
        None => Ok(()),
    }
}
fn merge_users(app: &AppHandle, users: &UsersData) -> Result<(), String> {
    let mut accounts = account_repository::load(app);
    for incoming in &users.accounts {
        let known = accounts.iter().any(|a| {
            (!incoming.id.is_empty() && a.id == incoming.id)
                || a.username.eq_ignore_ascii_case(&incoming.username)
        });
        if !known {
            accounts.push(incoming.clone());
        }
    }
    account_repository::save(app, &accounts)?;
    merge_blacklist(app, &users.connection_blacklist)?;
    let mut settings = setting_repository::load(app);
    for (key, prefs) in &users.display_prefs {
        settings
            .users
            .entry(key.clone())
            .or_insert_with(|| prefs.clone());
    }
    setting_repository::save(app, &settings)
}
fn merge_blacklist(app: &AppHandle, list: &[BlacklistEntry]) -> Result<(), String> {
    let mut blacklist = connection_repository::load_blacklist(app);
    for incoming in list {
        let known = blacklist.iter().any(|e| {
            e.entry_type == incoming.entry_type && e.value.eq_ignore_ascii_case(&incoming.value)
        });
        if !known {
            let mut entry = incoming.clone();
            entry.id = next_blacklist_id();
            blacklist.push(entry);
        }
    }
    connection_repository::save_blacklist(app, &blacklist)
}
fn merge_application(app: &AppHandle, application: &ApplicationData) -> Result<(), String> {
    merge_blacklist(app, &application.ip_blacklist)
}
fn merge_orders(
    orders: &mut Vec<Order>,
    incoming: &[Order],
    next_id: &mut i64,
    next_group_id: &mut i64,
) {
    let known = orders.len();
    let same = |a: &Order, b: &Order| a.id == b.id && a.created_at == b.created_at;
    let mut groups: HashMap<i64, i64> = incoming
        .iter()
        .filter_map(|o| {
            orders[..known]
                .iter()
                .find(|c| same(c, o))
                .map(|c| (o.group_id, c.group_id))
        })
        .collect();
    for order in incoming {
        if orders[..known].iter().any(|c| same(c, order)) {
            continue;
        }
        let mut added = order.clone();
        if orders[..known].iter().any(|c| c.id == order.id) {
            added.id = *next_id;
            *next_id += 1;
        }
        added.group_id = *groups.entry(order.group_id).or_insert_with(|| {
            if orders[..known].iter().any(|c| c.group_id == order.group_id) {
                *next_group_id += 1;
                *next_group_id - 1
            } else {
                order.group_id
            }
        });
        orders.push(added);
    }
}
fn merge_pricing(app: &AppHandle, pricing: &PricingData) -> Result<Vec<String>, String> {
    let mut items = pricing_repository::load(app).unwrap_or_default();
    let mut added = Vec::new();
    for item in &pricing.items {
        let known = items.iter().any(|i| {
            i.id == item.id
                || (i.item_type == item.item_type
                    && i.category.eq_ignore_ascii_case(&item.category)
                    && i.label.eq_ignore_ascii_case(&item.label))
        });
        if !known {
            added.push(item.id.clone());
            items.push(item.clone());
        }
    }
    pricing_repository::save(app, &items)?;
    let (selected, mut custom) = pricing_repository::load_currency(app);
    for currency in &pricing.custom_currencies {
        let known = custom
            .iter()
            .any(|c| c.code.eq_ignore_ascii_case(&currency.code));
        if !known && custom.len() < MAX_CUSTOM_CURRENCIES {
            custom.push(currency.clone());
        }
    }
    pricing_repository::save_currency(app, selected, custom)?;
    let mut denominations = pricing_repository::load_denominations(app);
    for value in &pricing.denominations {
        if !denominations.contains(value) && denominations.len() < MAX_DENOMINATIONS {
            denominations.push(*value);
        }
    }
    denominations.sort_unstable_by(|a, b| b.cmp(a));
    pricing_repository::save_denominations(app, denominations)?;
    Ok(added)
}
fn merge_reports(app: &AppHandle, incoming: &[Report]) -> Result<(), String> {
    let mut reports = report_repository::load(app);
    let known = reports.len();
    let mut next_id = next_free(1, reports.iter().chain(incoming).map(|r| r.id));
    for report in incoming {
        let current = &reports[..known];
        let same = |r: &Report| {
            r.id == report.id
                && r.created_at == report.created_at
                && r.cashier_username == report.cashier_username
        };
        if current.iter().any(|r| same(r)) {
            continue;
        }
        let mut added = report.clone();
        if current.iter().any(|r| r.id == report.id) {
            added.id = next_id;
            next_id += 1;
        }
        reports.push(added);
    }
    report_repository::save(app, &reports)
}
fn merge_billetages(app: &AppHandle, incoming: &[Billetage]) -> Result<(), String> {
    let mut billetages = billetage_repository::load(app);
    let known = billetages.len();
    let mut next_id = next_free(1, billetages.iter().chain(incoming).map(|b| b.id));
    for billetage in incoming {
        let current = &billetages[..known];
        let same = |b: &Billetage| {
            b.id == billetage.id
                && b.created_at == billetage.created_at
                && b.cashier_username == billetage.cashier_username
        };
        if current.iter().any(|b| same(b)) {
            continue;
        }
        let mut added = billetage.clone();
        if current.iter().any(|b| b.id == billetage.id) {
            added.id = next_id;
            next_id += 1;
        }
        billetages.push(added);
    }
    billetage_repository::save(app, &billetages)
}
fn merge_business(app: &AppHandle, business: &BusinessData) -> Result<(), String> {
    let mut orders = OrderApi::load_orders(app);
    let mut next_order_id = next_free(
        OrderApi::load_next_id(app).max(business.next_order_id),
        orders.iter().chain(&business.orders).map(|o| o.id),
    );
    let mut next_group_id = next_free(
        OrderApi::load_next_group_id(app).max(business.next_group_id),
        orders.iter().chain(&business.orders).map(|o| o.group_id),
    );
    merge_orders(
        &mut orders,
        &business.orders,
        &mut next_order_id,
        &mut next_group_id,
    );
    OrderApi::persist(app, &orders, next_order_id, next_group_id)?;
    let added_items = merge_pricing(app, &business.pricing)?;
    let mut stock = stock_repository::load(app);
    for id in added_items {
        if let Some(quantity) = business.stock.quantities.get(&id) {
            stock.quantities.entry(id).or_insert(*quantity);
        }
    }
    stock_repository::save(app, &stock)?;
    merge_reports(app, &business.reports)?;
    match &business.billetages {
        Some(billetages) => merge_billetages(app, billetages),
        None => Ok(()),
    }
}
fn apply_package(
    app: &AppHandle,
    package: &ExportPackage,
    mode: ImportMode,
) -> Result<(bool, RemovedSummary), String> {
    let previous_mode = setting_service::load_mode(app);
    let merge = mode == ImportMode::Merge;
    let removed = if merge {
        RemovedSummary::default()
    } else {
        removed_service::forget_replaced(app, package)?
    };
    if let Some(users) = &package.users {
        if merge {
            merge_users(app, users)?;
        } else {
            apply_users(app, users)?;
        }
    }
    if let Some(application) = &package.application {
        if merge {
            merge_application(app, application)?;
        } else {
            apply_application(app, application)?;
        }
    }
    if let Some(business) = &package.business {
        if merge {
            merge_business(app, business)?;
        } else {
            apply_business(app, business)?;
        }
    }
    let restart_required = match (previous_mode, setting_service::load_mode(app)) {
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
    };
    Ok((restart_required, removed))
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
    username: &str,
) -> Result<ExportPrepared, String> {
    if file_password.chars().count() < MIN_FILE_PASSWORD_LEN {
        return Err(format!(
            "Le mot de passe doit contenir au moins {MIN_FILE_PASSWORD_LEN} caractères."
        ));
    }
    let package = export_package(app, categories, username)?;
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
fn strip_ids(value: &mut Value) {
    match value {
        Value::Object(map) => {
            map.retain(|key, _| key != "id" && !key.ends_with("_id"));
            map.values_mut().for_each(strip_ids);
        }
        Value::Array(items) => items.iter_mut().for_each(strip_ids),
        _ => {}
    }
}
fn content_of(package: &ExportPackage) -> Result<Value, String> {
    let mut value = serde_json::to_value(package).map_err(|e| e.to_string())?;
    if let Value::Object(map) = &mut value {
        map.remove("source");
        map.remove("exported_at");
    }
    strip_ids(&mut value);
    Ok(value)
}
fn canonical(value: &Value, out: &mut String) {
    match value {
        Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort();
            out.push('{');
            for key in keys {
                out.push_str(&format!("{key:?}:"));
                canonical(&map[key.as_str()], out);
                out.push(',');
            }
            out.push('}');
        }
        Value::Array(items) => {
            out.push('[');
            for item in items {
                canonical(item, out);
                out.push(',');
            }
            out.push(']');
        }
        other => out.push_str(&other.to_string()),
    }
}
fn content_digest(content: &Value) -> String {
    let mut text = String::new();
    canonical(content, &mut text);
    Uuid::new_v5(&Uuid::NAMESPACE_OID, text.as_bytes()).to_string()
}
fn imported_digests(app: &AppHandle) -> Vec<String> {
    config_file_path(app, IMPORTS_FILE)
        .ok()
        .and_then(|path| read_json::<Vec<String>>(&path))
        .unwrap_or_default()
}
fn record_import(app: &AppHandle, content: &Value) {
    let result = config_file_path(app, IMPORTS_FILE).and_then(|path| {
        let mut digests = imported_digests(app);
        digests.push(content_digest(content));
        write_json(&path, &digests)
    });
    if let Err(err) = result {
        log::warn!("Enregistrement de l'importation impossible : {err}");
    }
}
fn import_warning(app: &AppHandle, package: &ExportPackage) -> Option<ImportWarning> {
    let content = content_of(package).ok()?;
    if imported_digests(app).contains(&content_digest(&content)) {
        return Some(ImportWarning::AlreadyImported);
    }
    let categories: Vec<DataCategory> = [
        (package.users.is_some(), DataCategory::Users),
        (package.application.is_some(), DataCategory::Application),
        (package.business.is_some(), DataCategory::Business),
    ]
    .into_iter()
    .filter(|(present, _)| *present)
    .map(|(_, category)| category)
    .collect();
    let current = content_of(&export_package(app, &categories, "").ok()?).ok()?;
    (current == content).then_some(ImportWarning::Identical)
}
fn finish_import(app: &AppHandle, package: &ExportPackage, path: &str) {
    if let Ok(content) = content_of(package) {
        record_import(app, &content);
    }
    destroy_file(path);
}
fn destroy_file(path: &str) {
    if let Err(err) = std::fs::remove_file(path) {
        log::warn!("Suppression de {path} impossible : {err}");
    }
}
fn read_package(path: String, file_password: &str) -> Result<ExportPackage, String> {
    parse_package(&open(&load_binary_file(path)?, file_password)?)
}
fn ensure_restorable(package: &ExportPackage) -> Result<&UsersData, String> {
    let (Some(users), Some(application), Some(_)) =
        (&package.users, &package.application, &package.business)
    else {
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
pub fn inspect_import(
    app: &AppHandle,
    path: String,
    file_password: &str,
) -> Result<DataSummary, String> {
    let package = read_package(path, file_password)?;
    let mut summary = summarize(&package);
    summary.warning = import_warning(app, &package);
    Ok(summary)
}
pub fn apply_import(
    app: &AppHandle,
    path: String,
    file_password: &str,
    mode: ImportMode,
) -> Result<ImportApplied, String> {
    let package = read_package(path.clone(), file_password)?;
    let (restart_required, removed) = apply_package(app, &package, mode)?;
    finish_import(app, &package, &path);
    Ok(ImportApplied {
        summary: summarize(&package),
        restart_required,
        removed,
    })
}
pub fn inspect_restore(path: String, file_password: &str) -> Result<DataSummary, String> {
    let package = read_package(path, file_password)?;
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
    let package = read_package(path.clone(), file_password)?;
    let users = ensure_restorable(&package)?;
    auth_service::verify_backup_admin(&users.accounts, auth_attempts, username, password)?;
    let (restart_required, removed) = apply_package(app, &package, ImportMode::Replace)?;
    finish_import(app, &package, &path);
    Ok(ImportApplied {
        summary: summarize(&package),
        restart_required,
        removed,
    })
}
