use serde::{Deserialize, Serialize};
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BilletageLine {
    pub value: u32,
    pub count: u32,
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
}
