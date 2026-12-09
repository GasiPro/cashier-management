use crate::models::account::StoredAccount;
use crate::models::billetage::Billetage;
use crate::models::connection::BlacklistEntry;
use crate::models::order::Order;
use crate::models::pricing::{Currency, ServiceItem};
use crate::models::report::Report;
use crate::models::setting::{
    AppMode, AppSettings, DateTimeSettings, DisplayPrefs, LocaleSettings, Organization,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
pub const EXPORT_FORMAT: &str = "gasipro-data-export";
pub const EXPORT_VERSION: u32 = 1;
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DataCategory {
    Users,
    Application,
    Business,
}
#[derive(Debug, Serialize, Deserialize)]
pub struct UsersData {
    pub accounts: Vec<StoredAccount>,
    pub connection_blacklist: Vec<BlacklistEntry>,
    #[serde(default)]
    pub display_prefs: HashMap<String, DisplayPrefs>,
}
#[derive(Debug, Serialize, Deserialize)]
pub struct ApplicationData {
    pub settings: AppSettings,
    #[serde(default)]
    pub ip_blacklist: Vec<BlacklistEntry>,
}
#[derive(Debug, Serialize, Deserialize)]
pub struct PricingData {
    pub items: Vec<ServiceItem>,
    pub currency: String,
    pub custom_currencies: Vec<Currency>,
    pub denominations: Vec<u32>,
}
#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct StockBackup {
    pub quantities: HashMap<String, u32>,
}
#[derive(Debug, Serialize, Deserialize)]
pub struct BusinessData {
    pub orders: Vec<Order>,
    pub next_order_id: i64,
    pub next_group_id: i64,
    pub pricing: PricingData,
    pub stock: StockBackup,
    pub reports: Vec<Report>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub billetages: Option<Vec<Billetage>>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeviceBlueprint {
    pub id: String,
    pub name: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserBlueprint {
    pub id: String,
    pub username: String,
    pub display_name: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SourceBlueprint {
    pub device: DeviceBlueprint,
    pub user: UserBlueprint,
}
#[derive(Debug, Serialize, Deserialize)]
pub struct ExportPackage {
    pub format: String,
    pub version: u32,
    pub exported_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<SourceBlueprint>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub users: Option<UsersData>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub application: Option<ApplicationData>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub business: Option<BusinessData>,
}
#[derive(Debug, Clone, Serialize)]
pub struct UsersSummary {
    pub accounts: usize,
    pub blacklist: usize,
    pub display_profiles: usize,
}
#[derive(Debug, Clone, Serialize)]
pub struct ApplicationSummary {
    pub blacklist: usize,
    pub organization: Option<Organization>,
    pub mode: Option<AppMode>,
    pub activated: bool,
    pub has_product_key: bool,
    pub max_connected_devices: u32,
    pub custom_port: Option<u16>,
    pub internet_enabled: bool,
    pub locale: LocaleSettings,
    pub datetime: DateTimeSettings,
}
#[derive(Debug, Clone, Serialize)]
pub struct BusinessSummary {
    pub orders: usize,
    pub orders_pending: usize,
    pub orders_paid: usize,
    pub orders_rejected: usize,
    pub next_order_id: i64,
    pub next_group_id: i64,
    pub pricing_items: usize,
    pub pricing_categories: usize,
    pub pricing_available: usize,
    pub pricing_editable: usize,
    pub pricing_rules: usize,
    pub currency: String,
    pub custom_currencies: usize,
    pub denominations: usize,
    pub stock_items: usize,
    pub reports: usize,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ImportWarning {
    AlreadyImported,
    Identical,
}
#[derive(Debug, Clone, Serialize)]
pub struct SourceSummary {
    pub device: String,
    pub username: String,
    pub display_name: String,
}
#[derive(Debug, Clone, Serialize)]
pub struct DataSummary {
    pub exported_at: String,
    pub source: Option<SourceSummary>,
    pub warning: Option<ImportWarning>,
    pub users: Option<UsersSummary>,
    pub application: Option<ApplicationSummary>,
    pub business: Option<BusinessSummary>,
}
#[derive(Debug, Serialize)]
pub struct ExportPrepared {
    pub summary: DataSummary,
    pub data: Vec<u8>,
}
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ImportMode {
    Merge,
    #[default]
    Replace,
}
#[derive(Debug, Serialize)]
pub struct ImportPicked {
    pub path: String,
}
#[derive(Debug, Serialize)]
pub struct ImportApplied {
    pub summary: DataSummary,
    pub restart_required: bool,
    pub removed: RemovedSummary,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HistoryCategory {
    Connections,
    Accounts,
    Prices,
    Stock,
    Billetages,
}
#[derive(Debug, Clone, Serialize)]
pub struct HistorySummary {
    pub connections: Option<usize>,
    pub accounts: Option<usize>,
    pub price_history: Option<usize>,
    pub price_log: Option<usize>,
    pub stock: Option<usize>,
    pub billetages: Option<usize>,
}
#[derive(Debug, Serialize)]
pub struct HistoryExportPrepared {
    pub summary: HistorySummary,
    pub data: Vec<u8>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemovedUser {
    pub id: String,
    pub username: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemovedItem {
    pub id: String,
    pub label: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemovedOrder {
    pub id: i64,
    pub group_id: Option<i64>,
}
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct RemovedLinks {
    pub users: Vec<RemovedUser>,
    pub items: Vec<RemovedItem>,
    pub orders: Vec<RemovedOrder>,
}
impl RemovedLinks {
    pub fn user(&self, username: &str, id: &str) -> bool {
        self.users.iter().any(|u| {
            (!id.is_empty() && u.id == id)
                || (!username.is_empty() && u.username.eq_ignore_ascii_case(username))
        })
    }
    pub fn item(&self, id: &str) -> bool {
        !id.is_empty() && self.items.iter().any(|i| i.id == id)
    }
    pub fn order(&self, id: i64) -> bool {
        self.orders.iter().any(|o| o.id == id)
    }
    pub fn order_group(&self, group_id: i64) -> bool {
        self.orders.iter().any(|o| o.group_id == Some(group_id))
    }
}
#[derive(Debug, Clone, Copy, Default, Serialize)]
pub struct RemovedSummary {
    pub accounts: usize,
    pub items: usize,
}
