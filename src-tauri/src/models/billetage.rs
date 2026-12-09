use serde::{Deserialize, Serialize};
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BilletageLine {
    pub value: u32,
    pub count: u32,
}
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BilletageKind {
    #[default]
    Count,
    Recount,
    AfterClose,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Billetage {
    pub id: i64,
    pub cashier_username: String,
    pub created_at: String,
    pub theoretical: i64,
    pub physical: i64,
    pub gap: i64,
    pub reason: Option<String>,
    pub lines: Vec<BilletageLine>,
    #[serde(default)]
    pub day: Option<String>,
    #[serde(default)]
    pub closed_at: Option<String>,
    #[serde(default)]
    pub report_id: Option<i64>,
    #[serde(default)]
    pub recount_reason: Option<String>,
    #[serde(default)]
    pub kind: BilletageKind,
}
#[derive(Debug, Clone, Serialize)]
pub struct BilletageEntry {
    #[serde(flatten)]
    pub record: Billetage,
    pub superseded: bool,
}
#[derive(Debug, Clone, Serialize)]
pub struct OrderRef {
    pub id: i64,
    pub paid_at: String,
}
#[derive(Debug, Clone, Serialize)]
pub struct DayClose {
    pub day: String,
    pub closed_at: String,
    pub report_id: Option<i64>,
    pub theoretical: i64,
    pub after_close_total: i64,
    pub pending_total: i64,
    pub after_close: Vec<OrderRef>,
}
