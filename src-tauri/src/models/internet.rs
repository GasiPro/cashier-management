use serde::Serialize;
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct InternetStatus {
    pub enabled: bool,
    pub online: bool,
}
impl Default for InternetStatus {
    fn default() -> Self {
        Self {
            enabled: true,
            online: false,
        }
    }
}
