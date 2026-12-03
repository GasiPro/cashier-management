use crate::models::data_transfer::{
    ExportPackage, RemovedItem, RemovedLinks, RemovedSummary, RemovedUser,
};
use crate::repositories::{account_repository, pricing_repository, removed_repository};
use std::collections::HashSet;
use tauri::AppHandle;
use uuid::Uuid;
fn item_key(id: &str) -> String {
    if Uuid::parse_str(id).is_ok() {
        id.to_string()
    } else {
        Uuid::new_v5(&Uuid::NAMESPACE_OID, id.as_bytes()).to_string()
    }
}
fn same_user(a: &RemovedUser, b: &RemovedUser) -> bool {
    (!a.id.is_empty() && a.id == b.id) || a.username.eq_ignore_ascii_case(&b.username)
}
fn snapshot(app: &AppHandle) -> RemovedLinks {
    RemovedLinks {
        users: account_repository::load(app)
            .into_iter()
            .map(|a| RemovedUser {
                id: a.id,
                username: a.username,
            })
            .collect(),
        items: pricing_repository::load(app)
            .unwrap_or_default()
            .into_iter()
            .map(|i| RemovedItem {
                id: item_key(&i.id),
                label: i.label,
            })
            .collect(),
    }
}
pub fn current(app: &AppHandle) -> RemovedLinks {
    let mut links = removed_repository::load(app);
    if links.users.is_empty() && links.items.is_empty() {
        return links;
    }
    let now = snapshot(app);
    links
        .users
        .retain(|u| !now.users.iter().any(|a| same_user(a, u)));
    links.items.retain(|i| !now.items.iter().any(|a| a.id == i.id));
    links
}
pub fn forget_replaced(
    app: &AppHandle,
    package: &ExportPackage,
) -> Result<RemovedSummary, String> {
    let local = snapshot(app);
    let mut links = removed_repository::load(app);
    let mut summary = RemovedSummary::default();
    if let Some(users) = &package.users {
        let kept: Vec<RemovedUser> = users
            .accounts
            .iter()
            .map(|a| RemovedUser {
                id: a.id.clone(),
                username: a.username.clone(),
            })
            .collect();
        for gone in local
            .users
            .into_iter()
            .filter(|u| !kept.iter().any(|k| same_user(k, u)))
        {
            summary.accounts += 1;
            if !links.users.iter().any(|k| same_user(k, &gone)) {
                links.users.push(gone);
            }
        }
    }
    if let Some(business) = &package.business {
        let kept: HashSet<String> = business
            .pricing
            .items
            .iter()
            .map(|i| item_key(&i.id))
            .collect();
        for gone in local.items.into_iter().filter(|i| !kept.contains(&i.id)) {
            summary.items += 1;
            if !links.items.iter().any(|k| k.id == gone.id) {
                links.items.push(gone);
            }
        }
    }
    if summary.accounts + summary.items > 0 {
        removed_repository::save(app, &links)?;
    }
    Ok(summary)
}