use crate::models::pricing::ServiceItem;
use serde::{Deserialize, Serialize};
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum OrderStatus {
    EnAttente,
    Paye,
    Rejetee,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Order {
    pub id: i64,
    pub group_id: i64,
    pub service_type: String,
    pub unit_price: u32,
    #[serde(default)]
    pub original_unit_price: u32,
    pub quantity: u32,
    pub status: OrderStatus,
    pub time: String,
    #[serde(default)]
    pub counter_username: String,
    pub created_at: String,
    pub paid_at: Option<String>,
    #[serde(default)]
    pub observation: String,
    #[serde(default)]
    pub raison: Option<String>,
    #[serde(default)]
    pub handled_by: Option<String>,
    #[serde(default)]
    pub by_cashier: bool,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CartItem {
    pub service: ServiceItem,
    pub qty: u32,
    #[serde(rename = "unitPrice")]
    pub unit_price: u32,
    pub label: String,
    #[serde(default)]
    pub observation: String,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum OrderChangeKind {
    Created,
    Updated,
    Deleted,
    Paid,
    Rejected,
}
#[derive(Debug, Clone, Serialize)]
pub struct OrderChange {
    pub kind: OrderChangeKind,
    pub group_id: i64,
    pub counter_username: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}