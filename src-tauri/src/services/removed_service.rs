use crate::models::account::StoredAccount;
use crate::models::data_transfer::{
    ExportPackage, RemovedItem, RemovedLinks, RemovedOrder, RemovedSummary, RemovedUser,
};
use crate::models::order::Order;
use crate::models::pricing::ServiceItem;
use crate::repositories::order_repository::OrderApi;
use crate::repositories::{
    account_repository, pricing_repository, removed_repository, stock_repository,
};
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
        orders: OrderApi::load_orders(app)
            .into_iter()
            .map(|o| RemovedOrder {
                id: o.id,
                group_id: Some(o.group_id),
            })
            .collect(),
    }
}
pub fn current(app: &AppHandle) -> RemovedLinks {
    let mut links = removed_repository::load(app);
    if links.users.is_empty() && links.items.is_empty() && links.orders.is_empty() {
        return links;
    }
    let now = snapshot(app);
    links
        .users
        .retain(|u| !now.users.iter().any(|a| same_user(a, u)));
    links
        .items
        .retain(|i| !now.items.iter().any(|a| a.id == item_key(&i.id)));
    links.orders.retain(|o| !now.orders.iter().any(|a| a.id == o.id));
    for removed in &mut links.orders {
        if now.orders.iter().any(|a| a.group_id == removed.group_id) {
            removed.group_id = None;
        }
    }
    links
}
pub fn highest_order_ids(app: &AppHandle) -> (i64, i64) {
    let links = removed_repository::load(app);
    let line = links
        .orders
        .iter()
        .map(|o| o.id)
        .chain(pricing_repository::load_history(app).iter().map(|e| e.order_id))
        .max()
        .unwrap_or(0);
    let group = links
        .orders
        .iter()
        .filter_map(|o| o.group_id)
        .chain(
            stock_repository::load(app)
                .history
                .iter()
                .filter_map(|e| e.order_group_id),
        )
        .max()
        .unwrap_or(0);
    (line, group)
}
pub fn forget_user(app: &AppHandle, account: &StoredAccount) -> Result<(), String> {
    let mut links = removed_repository::load(app);
    let gone = RemovedUser {
        id: account.id.clone(),
        username: account.username.clone(),
    };
    if links.users.iter().any(|k| same_user(k, &gone)) {
        return Ok(());
    }
    links.users.push(gone);
    removed_repository::save(app, &links)
}
pub fn forget_item(app: &AppHandle, item: &ServiceItem) -> Result<(), String> {
    let mut links = removed_repository::load(app);
    if links.items.iter().any(|k| k.id == item.id) {
        return Ok(());
    }
    links.items.push(RemovedItem {
        id: item.id.clone(),
        label: item.label.clone(),
    });
    removed_repository::save(app, &links)
}
pub fn forget_orders(app: &AppHandle, orders: &[Order]) -> Result<(), String> {
    let mut links = removed_repository::load(app);
    let before = links.orders.len();
    for order in orders {
        if !links.orders.iter().any(|k| k.id == order.id) {
            links.orders.push(RemovedOrder {
                id: order.id,
                group_id: Some(order.group_id),
            });
        }
    }
    if links.orders.len() == before {
        return Ok(());
    }
    removed_repository::save(app, &links)
}
pub fn forget_replaced(
    app: &AppHandle,
    package: &ExportPackage,
) -> Result<RemovedSummary, String> {
    let local = snapshot(app);
    let mut links = removed_repository::load(app);
    let mut summary = RemovedSummary::default();
    let mut orders_added = 0;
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
        let kept: HashSet<i64> = business.orders.iter().map(|o| o.id).collect();
        for gone in local.orders.into_iter().filter(|o| !kept.contains(&o.id)) {
            if !links.orders.iter().any(|k| k.id == gone.id) {
                orders_added += 1;
                links.orders.push(gone);
            }
        }
    }
    if summary.accounts + summary.items + orders_added > 0 {
        removed_repository::save(app, &links)?;
    }
    Ok(summary)
}
