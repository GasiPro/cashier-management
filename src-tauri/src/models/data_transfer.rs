use crate::models::account::StoredAccount;
use crate::models::connection::{BlacklistEntry, ConnectionHistoryEntry};
use crate::models::order::Order;
use crate::models::pricing::{Currency, PriceHistoryEntry, PriceLogEntry, ServiceItem};
use crate::models::report::Report;
use crate::models::setting::{AppMode, AppSettings};
use crate::models::stock::StockData;
use serde::{Deserialize, Serialize};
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
    pub connection_history: Vec<ConnectionHistoryEntry>,
    pub connection_blacklist: Vec<BlacklistEntry>,
}
#[derive(Debug, Serialize, Deserialize)]
pub struct ApplicationData {
    pub settings: AppSettings,
}
#[derive(Debug, Serialize, Deserialize)]
pub struct PricingData {
    pub items: Vec<ServiceItem>,
    pub currency: String,
    pub custom_currencies: Vec<Currency>,
    pub denominations: Vec<u32>,
    pub history: Vec<PriceHistoryEntry>,
    pub log: Vec<PriceLogEntry>,
}
#[derive(Debug, Serialize, Deserialize)]
pub struct BusinessData {
    pub orders: Vec<Order>,
    pub next_order_id: i64,
    pub next_group_id: i64,
    pub pricing: PricingData,
    pub stock: StockData,
    pub reports: Vec<Report>,
}
#[derive(Debug, Serialize, Deserialize)]
pub struct ExportPackage {
    pub format: String,
    pub version: u32,
    pub exported_at: String,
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
    pub connection_history: usize,
    pub blacklist: usize,
}
#[derive(Debug, Clone, Serialize)]
pub struct ApplicationSummary {
    pub display_profiles: usize,
    pub organization: Option<String>,
    pub mode: Option<AppMode>,
}
#[derive(Debug, Clone, Serialize)]
pub struct BusinessSummary {
    pub orders: usize,
    pub pricing_items: usize,
    pub price_entries: usize,
    pub stock_items: usize,
    pub stock_history: usize,
    pub reports: usize,
}
#[derive(Debug, Clone, Serialize)]
pub struct DataSummary {
    pub exported_at: String,
    pub users: Option<UsersSummary>,
    pub application: Option<ApplicationSummary>,
    pub business: Option<BusinessSummary>,
}
#[derive(Debug, Serialize)]
pub struct ExportPrepared {
    pub summary: DataSummary,
    pub data: Vec<u8>,
}
#[derive(Debug, Serialize)]
pub struct ImportPicked {
    pub path: String,
}
#[derive(Debug, Serialize)]
pub struct ImportApplied {
    pub summary: DataSummary,
    pub restart_required: bool,
}
