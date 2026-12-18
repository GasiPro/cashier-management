use crate::app::sync::LockExt;
use crate::config::clock;
use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr, UdpSocket};
use std::panic::AssertUnwindSafe;
use std::sync::atomic::{AtomicI64, AtomicU16, Ordering};
use std::sync::{Arc, Mutex as SyncMutex};
use std::time::Duration;
use futures_util::future::{select, Either};
use futures_util::{FutureExt, SinkExt, StreamExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, Mutex};
use tokio_tungstenite::accept_hdr_async;
use tokio_tungstenite::tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tokio_tungstenite::tungstenite::Message;
use crate::config::connection_config::{
    WS_BIND_HOST, WS_FALLBACK_HOST, WS_HANDSHAKE_TIMEOUT_SECS, WS_IDLE_TIMEOUT_SECS,
    TRUSTED_COUNTER_TTL_HOURS, WS_MAX_MESSAGE_BYTES, WS_MAX_PEERS, WS_PING_INTERVAL_SECS,
    WS_PORT, WS_PORT_ATTEMPTS, WS_PROBE_ADDRESS, WS_WRITE_TIMEOUT_SECS,
};
use crate::config::internet_config::INTERNET_CHECK_INTERVAL_SECS;
use crate::config::rate_limit::{self, AttemptTracker};
use crate::domain::account;
use crate::domain::connection::{self, optional_username, peer_label};
use crate::models::account::{SessionRole, Sessions, UserType};
use crate::models::connection::{
    ClientMessage, ConnectedDevice, ConnectionEvent, PendingConnection, ServerMessage,
};
use crate::models::order::{Order, OrderChange, OrderChangeKind};
use crate::services::account_service::{self, Accounts};
use crate::services::connection_service::{self, Blacklist, ConnectionHistory};
use crate::services::internet_service::{self, InternetState};
use crate::services::order_service::OrderService;
use crate::services::pricing_service::{self, PricingStore};
use crate::services::setting_service::{self, MaxConnectedDevices};
const INVALID_TOKEN: &str = "Jeton de session invalide ou expiré.";
const SERVER_NOT_READY: &str = "Serveur non prêt. Réessayez.";
pub(crate) type Tx = mpsc::UnboundedSender<Message>;
pub(crate) type PeerMap = Arc<Mutex<HashMap<SocketAddr, PeerState>>>;
pub(crate) type AppHandleSlot = Arc<SyncMutex<Option<tauri::AppHandle>>>;
static NEXT_PEER_ID: AtomicI64 = AtomicI64::new(1);
static ACTIVE_PORT: AtomicU16 = AtomicU16::new(WS_PORT);
static SERVER_CONTEXT: SyncMutex<Option<WsContext>> = SyncMutex::new(None);
static SERVER_TASK: SyncMutex<Option<tauri::async_runtime::JoinHandle<()>>> =
    SyncMutex::new(None);
pub(crate) struct TrustedCounter {
    ip: IpAddr,
    username: String,
    expires_at: chrono::DateTime<chrono::FixedOffset>,
}
pub struct PeerState {
    pub(crate) id: i64,
    pub(crate) tx: Tx,
    pub(crate) username: String,
    pub(crate) approved: bool,
    pub(crate) is_cashier: bool,
    pub(crate) is_admin: bool,
    pub(crate) machine: String,
    pub(crate) device_id: String,
    pub(crate) account_id: String,
    pub(crate) requested_at: Option<String>,
    pub(crate) connected_at: Option<String>,
    trusted: Vec<TrustedCounter>,
}
impl PeerState {
    fn new(tx: Tx, machine: String, device_id: String) -> Self {
        Self {
            id: NEXT_PEER_ID.fetch_add(1, Ordering::Relaxed),
            tx,
            username: String::new(),
            approved: false,
            is_cashier: false,
            is_admin: false,
            machine,
            device_id,
            account_id: String::new(),
            requested_at: None,
            connected_at: None,
            trusted: Vec::new(),
        }
    }
    pub(crate) fn send_text(&self, json: String) {
        let _ = self.tx.send(Message::Text(json.into()));
    }
    pub(crate) fn send(&self, msg: &ServerMessage) {
        if let Ok(json) = serde_json::to_string(msg) {
            self.send_text(json);
        }
    }
    fn is_staff(&self) -> bool {
        self.is_cashier || self.is_admin
    }
}
#[derive(Clone)]
pub(crate) struct WsContext {
    pub order_service: Arc<OrderService>,
    pub peers: PeerMap,
    pub max_connected_devices: MaxConnectedDevices,
    pub accounts: Accounts,
    pub app_handle: AppHandleSlot,
    pub blacklist: Blacklist,
    pub connection_history: ConnectionHistory,
    pub pricing: PricingStore,
    pub sessions: Sessions,
    pub connection_attempts: AttemptTracker,
    pub internet: InternetState,
}
fn bind_port(port: u16) -> std::io::Result<std::net::TcpListener> {
    let listener = std::net::TcpListener::bind((WS_BIND_HOST, port))?;
    listener.set_nonblocking(true)?;
    Ok(listener)
}
fn bind_listener(preferred: Option<u16>) -> Option<std::net::TcpListener> {
    let wanted = preferred.unwrap_or(WS_PORT);
    let fallback = WS_PORT..WS_PORT.saturating_add(WS_PORT_ATTEMPTS);
    for port in preferred.into_iter().chain(fallback) {
        match bind_port(port) {
            Ok(listener) => {
                ACTIVE_PORT.store(port, Ordering::Relaxed);
                if port != wanted {
                    log::warn!(
                        "Port {wanted} occupé, serveur WebSocket démarré sur le port {port}."
                    );
                }
                return Some(listener);
            }
            Err(err) => log::warn!("Port {port} indisponible pour le serveur WebSocket : {err}"),
        }
    }
    None
}
fn spawn_accept_loop(ctx: WsContext, std_listener: std::net::TcpListener) {
    let task = tauri::async_runtime::spawn(async move {
        let listener = match TcpListener::from_std(std_listener) {
            Ok(listener) => listener,
            Err(err) => {
                log::error!("Impossible de démarrer le serveur WebSocket : {err}");
                return;
            }
        };
        loop {
            match listener.accept().await {
                Ok((stream, addr)) => {
                    tauri::async_runtime::spawn(serve_peer(ctx.clone(), stream, addr));
                }
                Err(err) => {
                    log::warn!("Connexion entrante impossible : {err}");
                    tokio::time::sleep(Duration::from_millis(100)).await;
                }
            }
        }
    });
    if let Some(previous) = SERVER_TASK.lock_safe().replace(task) {
        previous.abort();
    }
}
pub(crate) fn start_server(ctx: WsContext) {
    let preferred = app_handle(&ctx).and_then(|app| setting_service::get_custom_port(&app));
    let Some(std_listener) = bind_listener(preferred) else {
        log::error!(
            "Impossible d'ouvrir le serveur WebSocket : aucun port libre à partir de {WS_PORT}."
        );
        return;
    };
    *SERVER_CONTEXT.lock_safe() = Some(ctx.clone());
    spawn_accept_loop(ctx, std_listener);
}
pub(crate) fn rebind_server(port: Option<u16>) -> Result<u16, String> {
    let ctx = SERVER_CONTEXT
        .lock_safe()
        .clone()
        .ok_or_else(|| SERVER_NOT_READY.to_string())?;
    let target = port.unwrap_or(WS_PORT);
    if target == ACTIVE_PORT.load(Ordering::Relaxed) {
        return Ok(target);
    }
    let listener = bind_port(target).map_err(|_| format!("Port {target} indisponible."))?;
    ACTIVE_PORT.store(target, Ordering::Relaxed);
    spawn_accept_loop(ctx, listener);
    Ok(target)
}
pub(crate) fn active_port() -> u16 {
    ACTIVE_PORT.load(Ordering::Relaxed)
}
pub(crate) fn start_clock(peers: PeerMap) {
    tauri::async_runtime::spawn(async move {
        let mut tick: u64 = 0;
        loop {
            tokio::time::sleep(Duration::from_secs(1)).await;
            tick = tick.wrapping_add(1);
            let current_time = clock::now_local().format("%H:%M:%S").to_string();
            broadcast_to_approved(&peers, &ServerMessage::Time { data: current_time }).await;
            if tick % WS_PING_INTERVAL_SECS == 0 {
                ping_all(&peers).await;
            }
        }
    });
}
pub(crate) fn start_internet_monitor(peers: PeerMap, internet: InternetState) {
    tauri::async_runtime::spawn(async move {
        loop {
            let before = internet_service::snapshot(&internet);
            let after = internet_service::refresh(&internet).await;
            if after != before {
                broadcast_to_approved(&peers, &ServerMessage::Internet { data: after }).await;
            }
            tokio::time::sleep(Duration::from_secs(INTERNET_CHECK_INTERVAL_SECS)).await;
        }
    });
}
async fn ping_all(peers: &PeerMap) {
    let guard = peers.lock().await;
    for peer in guard.values() {
        let _ = peer.tx.send(Message::Ping(Vec::<u8>::new().into()));
    }
}
async fn serve_peer(ctx: WsContext, stream: TcpStream, addr: SocketAddr) {
    let outcome = AssertUnwindSafe(handle_connection(&ctx, stream, addr))
        .catch_unwind()
        .await;
    if outcome.is_err() {
        log::error!("Erreur interne dans la connexion WebSocket de {addr}.");
    }
    drop_peer(&ctx, addr).await;
}
async fn drop_peer(ctx: &WsContext, addr: SocketAddr) {
    let departed = ctx.peers.lock().await.remove(&addr);
    let Some(peer) = departed.filter(|p| !p.username.is_empty()) else {
        return;
    };
    if peer.approved {
        go_offline(ctx, addr);
    } else {
        end_session(ctx, addr);
    }
    notify_pending_requests(&ctx.peers).await;
    notify_connected_devices(&ctx.peers).await;
}
async fn handle_connection(ctx: &WsContext, stream: TcpStream, addr: SocketAddr) {
    let blacklisted = {
        let guard = ctx.blacklist.lock_safe();
        connection::is_blacklisted(&guard, &addr.to_string())
    };
    if blacklisted {
        return;
    }
    if ctx.peers.lock().await.len() >= WS_MAX_PEERS {
        log::warn!("Trop de connexions simultanées, {addr} refusé.");
        return;
    }
    let user_agent = Arc::new(SyncMutex::new(String::new()));
    let captured_agent = user_agent.clone();
    let query = Arc::new(SyncMutex::new(String::new()));
    let captured_query = query.clone();
    let handshake = tokio::time::timeout(
        Duration::from_secs(WS_HANDSHAKE_TIMEOUT_SECS),
        accept_hdr_async(
            stream,
            move |request: &Request, response: Response| -> Result<Response, ErrorResponse> {
                if let Some(raw_query) = request.uri().query() {
                    *captured_query.lock_safe() = raw_query.to_string();
                }
                if let Some(agent) = request
                    .headers()
                    .get("user-agent")
                    .and_then(|value| value.to_str().ok())
                {
                    *captured_agent.lock_safe() = agent.to_string();
                }
                Ok(response)
            },
        ),
    )
    .await;
    let Ok(Ok(ws_stream)) = handshake else {
        return;
    };
    let (machine_name, device_id) = connection::machine_identity(&query.lock_safe());
    let device_blocked = {
        let guard = ctx.blacklist.lock_safe();
        connection::is_device_blacklisted(&guard, &device_id)
    };
    if device_blocked {
        return;
    }
    let machine = machine_name
        .unwrap_or_else(|| connection::describe_machine(&user_agent.lock_safe()));
    let (mut ws_sender, mut ws_receiver) = ws_stream.split();
    let (tx, mut rx) = mpsc::unbounded_channel();
    ctx.peers.lock().await.insert(addr, PeerState::new(tx, machine, device_id));
    let write_timeout = Duration::from_secs(WS_WRITE_TIMEOUT_SECS);
    let mut ws_writer = tauri::async_runtime::spawn(async move {
        while let Some(message) = rx.recv().await {
            match tokio::time::timeout(write_timeout, ws_sender.send(message)).await {
                Ok(Ok(())) => {}
                _ => return,
            }
        }
        let _ = ws_sender.close().await;
    });
    let idle_timeout = Duration::from_secs(WS_IDLE_TIMEOUT_SECS);
    loop {
        let incoming = Box::pin(tokio::time::timeout(idle_timeout, ws_receiver.next()));
        match select(incoming, &mut ws_writer).await {
            Either::Left((Ok(Some(Ok(Message::Text(text)))), _)) => {
                if text.len() > WS_MAX_MESSAGE_BYTES {
                    log::warn!("Message WebSocket trop volumineux reçu de {addr}.");
                    break;
                }
                handle_text(ctx, addr, &text).await;
            }
            Either::Left((Ok(Some(Ok(_))), _)) => {}
            _ => break,
        }
    }
    ws_writer.abort();
}
async fn handle_text(ctx: &WsContext, addr: SocketAddr, text: &str) {
    let message = match serde_json::from_str::<ClientMessage>(text) {
        Ok(message) => message,
        Err(err) => {
            log::warn!("Message WebSocket invalide reçu de {addr}: {err}");
            let reply = ServerMessage::ProtocolError {
                data: format!("Message invalide : {err}"),
            };
            send_to_addr(&ctx.peers, addr, &reply).await;
            return;
        }
    };
    match message {
        ClientMessage::CashierRegister { token, .. } => {
            register_staff(ctx, addr, &token, SessionRole::Cashier).await
        }
        ClientMessage::AdminRegister { token, .. } => {
            register_staff(ctx, addr, &token, SessionRole::Admin).await
        }
        ClientMessage::CounterRegister { token, .. } => register_counter(ctx, addr, &token).await,
        ClientMessage::RequestConnection { username, password } => {
            request_connection(ctx, addr, &username, &password).await
        }
        ClientMessage::Logout => logout_peer(ctx, addr).await,
        ClientMessage::CreateOrder { cart, group_id } => {
            let Some(caller) = approved_caller(&ctx.peers, addr).await else {
                return;
            };
            let result = ctx
                .order_service
                .create_order(&cart, &caller.username, group_id, caller.is_cashier);
            let kind = if group_id.is_some() {
                OrderChangeKind::Updated
            } else {
                OrderChangeKind::Created
            };
            finish_order_change(
                ctx,
                addr,
                "create_order",
                &caller,
                kind,
                result,
            )
            .await;
        }
        ClientMessage::UpdateOrder {
            id,
            quantity,
            unit_price,
        } => {
            let Some(caller) = approved_caller(&ctx.peers, addr).await else {
                return;
            };
            let result = ctx
                .order_service
                .update_order(id, quantity, unit_price, caller.owner());
            finish_order_change(
                ctx,
                addr,
                "update_order",
                &caller,
                OrderChangeKind::Updated,
                result,
            )
            .await;
        }
        ClientMessage::DeleteOrder { id } => {
            let Some(caller) = approved_caller(&ctx.peers, addr).await else {
                return;
            };
            let result = ctx.order_service.delete_order(id, caller.owner());
            finish_order_change(
                ctx,
                addr,
                "delete_order",
                &caller,
                OrderChangeKind::Deleted,
                result,
            )
            .await;
        }
        ClientMessage::DeleteOrderGroup { group_id } => {
            let Some(caller) = approved_caller(&ctx.peers, addr).await else {
                return;
            };
            let result = ctx
                .order_service
                .delete_order_group(group_id, caller.owner());
            finish_order_change(
                ctx,
                addr,
                "delete_order_group",
                &caller,
                OrderChangeKind::Deleted,
                result,
            )
            .await;
        }
        ClientMessage::RequestOrders => {
            let orders = ctx.order_service.get_orders();
            let guard = ctx.peers.lock().await;
            if let Some(peer) = guard.get(&addr).filter(|p| p.approved) {
                peer.send(&ServerMessage::Orders {
                    data: scope_orders_for_peer(&orders, peer),
                });
            }
        }
        ClientMessage::RequestPricing => {
            if approved_caller(&ctx.peers, addr).await.is_some() {
                let items = ctx.pricing.lock_safe().clone();
                send_to_addr(&ctx.peers, addr, &ServerMessage::Pricing { data: items }).await;
            }
        }
        ClientMessage::GetAccount => {
            let Some(username) = account_username(&ctx.peers, addr).await else {
                return;
            };
            if let Some(view) = account_service::find_account_view(&ctx.accounts, &username) {
                send_to_addr(&ctx.peers, addr, &ServerMessage::Account { data: view }).await;
            }
        }
        ClientMessage::UpdateAccount {
            display_name,
            password,
        } => update_own_account(ctx, addr, display_name, password).await,
    }
}
async fn logout_peer(ctx: &WsContext, addr: SocketAddr) {
    {
        let mut guard = ctx.peers.lock().await;
        let Some((username, is_staff)) = guard
            .get(&addr)
            .filter(|p| p.approved)
            .map(|p| (p.username.clone(), p.is_staff()))
        else {
            return;
        };
        if !is_staff {
            revoke_trust(&mut guard, addr.ip(), &username);
        }
    }
    end_session(ctx, addr);
}
async fn is_unapproved(peers: &PeerMap, addr: SocketAddr) -> bool {
    peers
        .lock()
        .await
        .get(&addr)
        .is_some_and(|peer| !peer.approved)
}
async fn register_staff(ctx: &WsContext, addr: SocketAddr, token: &str, role: SessionRole) {
    if !is_unapproved(&ctx.peers, addr).await {
        return;
    }
    let Some(username) = consume_token(ctx, addr, token, role).await else {
        return;
    };
    let (machine, device_id, account_id) = {
        let mut guard = ctx.peers.lock().await;
        let Some(peer) = guard.get_mut(&addr) else {
            return;
        };
        peer.username = username.clone();
        peer.account_id = account_service::find_account_id(&ctx.accounts, &username);
        peer.approved = true;
        peer.is_cashier = role == SessionRole::Cashier;
        peer.is_admin = role == SessionRole::Admin;
        peer.connected_at = Some(clock::now_local().to_rfc3339());
        (peer.machine.clone(), peer.device_id.clone(), peer.account_id.clone())
    };
    let user_type = if role == SessionRole::Admin {
        UserType::Admin
    } else {
        UserType::Caissier
    };
    start_session(
        ctx,
        addr,
        &username,
        user_type,
        &machine,
        &device_id,
        &account_id,
        true,
    );
    let orders = ServerMessage::Orders {
        data: ctx.order_service.get_orders(),
    };
    send_to_addr(&ctx.peers, addr, &orders).await;
    send_currency(ctx, addr).await;
    send_datetime(ctx, addr).await;
    send_internet(ctx, addr).await;
    if role == SessionRole::Cashier {
        let pending = ServerMessage::ConnectionRequests {
            data: get_pending_requests_list(&ctx.peers).await,
        };
        let connected = ServerMessage::ConnectedDevices {
            data: get_connected_devices_list(&ctx.peers).await,
        };
        send_to_addr(&ctx.peers, addr, &pending).await;
        send_to_addr(&ctx.peers, addr, &connected).await;
    }
    notify_connected_devices(&ctx.peers).await;
}
async fn register_counter(ctx: &WsContext, addr: SocketAddr, token: &str) {
    if !is_unapproved(&ctx.peers, addr).await {
        return;
    }
    let Some(username) = consume_token(ctx, addr, token, SessionRole::Counter).await else {
        return;
    };
    let max = *ctx.max_connected_devices.lock_safe();
    let admitted = {
        let mut guard = ctx.peers.lock().await;
        if at_capacity(max, connected_device_count(&guard)) {
            None
        } else {
            let Some(peer) = guard.get_mut(&addr) else {
                return;
            };
            peer.username = username.clone();
            peer.account_id = account_service::find_account_id(&ctx.accounts, &username);
            peer.approved = true;
            peer.connected_at = Some(clock::now_local().to_rfc3339());
            Some((
                scope_orders_for_peer(&ctx.order_service.get_orders(), peer),
                peer.machine.clone(),
                peer.device_id.clone(),
                peer.account_id.clone(),
            ))
        }
    };
    let Some((scoped, machine, device_id, account_id)) = admitted else {
        send_to_addr(&ctx.peers, addr, &ServerMessage::ConnectionRejected).await;
        return;
    };
    start_session(
        ctx,
        addr,
        &username,
        UserType::Comptoir,
        &machine,
        &device_id,
        &account_id,
        true,
    );
    send_to_addr(&ctx.peers, addr, &ServerMessage::Orders { data: scoped }).await;
    send_currency(ctx, addr).await;
    send_datetime(ctx, addr).await;
    send_internet(ctx, addr).await;
    notify_connected_devices(&ctx.peers).await;
}
async fn request_connection(ctx: &WsContext, addr: SocketAddr, username: &str, password: &str) {
    let state = ctx
        .peers
        .lock()
        .await
        .get(&addr)
        .map(|peer| (peer.approved, peer.requested_at.is_some()));
    match state {
        Some((false, false)) => {}
        Some((false, true)) => {
            send_to_addr(&ctx.peers, addr, &ServerMessage::ConnectionPending).await;
            return;
        }
        _ => return,
    }
    let attempt_key = addr.ip().to_string();
    if let Some(remaining) =
        rate_limit::seconds_until_unlocked(&ctx.connection_attempts, &attempt_key)
    {
        let reply = ServerMessage::ProtocolError {
            data: format!("Trop de tentatives échouées. Réessayez dans {remaining} seconde(s)."),
        };
        send_to_addr(&ctx.peers, addr, &reply).await;
        return;
    }
    let account_id = account_service::find_account_id(&ctx.accounts, username);
    let account_blocked = {
        let guard = ctx.blacklist.lock_safe();
        connection::is_account_blacklisted(&guard, username, &account_id)
    };
    if account_blocked {
        send_to_addr(&ctx.peers, addr, &ServerMessage::ConnectionBlocked).await;
        return;
    }
    let Some(account_username) = account_service::verify_active_credentials(
        &ctx.accounts,
        username,
        password,
        UserType::Comptoir,
    ) else {
        rate_limit::record_failure(&ctx.connection_attempts, &attempt_key);
        send_to_addr(&ctx.peers, addr, &ServerMessage::ConnectionRejected).await;
        return;
    };
    let mut replaced = Vec::new();
    let trusted = {
        let mut guard = ctx.peers.lock().await;
        let trusted = is_trusted_counter(&guard, addr.ip(), &account_username);
        if trusted {
            guard.retain(|other, peer| {
                let keep = *other == addr
                    || peer.is_staff()
                    || peer.username != account_username
                    || other.ip() != addr.ip();
                if !keep {
                    replaced.push(*other);
                }
                keep
            });
        }
        trusted
    };
    for old_addr in replaced {
        end_session(ctx, old_addr);
    }
    if is_at_connected_devices_capacity(&ctx.peers, &ctx.max_connected_devices).await {
        send_to_addr(&ctx.peers, addr, &ServerMessage::ConnectionRejected).await;
        return;
    }
    rate_limit::record_success(&ctx.connection_attempts, &attempt_key);
    if trusted {
        approve_trusted_counter(ctx, addr, &account_username).await;
        return;
    }
    let (machine, device_id, account_id) = {
        let mut guard = ctx.peers.lock().await;
        let Some(peer) = guard.get_mut(&addr) else {
            return;
        };
        peer.username = account_username.clone();
        peer.account_id = account_service::find_account_id(&ctx.accounts, &account_username);
        peer.requested_at = Some(clock::now_local().to_rfc3339());
        (peer.machine.clone(), peer.device_id.clone(), peer.account_id.clone())
    };
    start_session(
        ctx,
        addr,
        &account_username,
        UserType::Comptoir,
        &machine,
        &device_id,
        &account_id,
        false,
    );
    send_to_addr(&ctx.peers, addr, &ServerMessage::ConnectionPending).await;
    notify_pending_requests(&ctx.peers).await;
}
async fn approve_trusted_counter(ctx: &WsContext, addr: SocketAddr, username: &str) {
    let (scoped, machine, device_id, account_id) = {
        let mut guard = ctx.peers.lock().await;
        let Some(peer) = guard.get_mut(&addr) else {
            return;
        };
        peer.username = username.to_string();
        peer.account_id = account_service::find_account_id(&ctx.accounts, username);
        peer.approved = true;
        peer.connected_at = Some(clock::now_local().to_rfc3339());
        (
            scope_orders_for_peer(&ctx.order_service.get_orders(), peer),
            peer.machine.clone(),
            peer.device_id.clone(),
            peer.account_id.clone(),
        )
    };
    start_session(
        ctx,
        addr,
        username,
        UserType::Comptoir,
        &machine,
        &device_id,
        &account_id,
        true,
    );
    send_to_addr(&ctx.peers, addr, &ServerMessage::ConnectionApproved).await;
    send_to_addr(&ctx.peers, addr, &ServerMessage::Orders { data: scoped }).await;
    send_currency(ctx, addr).await;
    send_datetime(ctx, addr).await;
    send_internet(ctx, addr).await;
    notify_pending_requests(&ctx.peers).await;
    notify_connected_devices(&ctx.peers).await;
}
fn is_trusted_counter(
    peers: &HashMap<SocketAddr, PeerState>,
    ip: IpAddr,
    username: &str,
) -> bool {
    let now = clock::now_local();
    peers.values().filter(|p| p.is_cashier).any(|p| {
        p.trusted
            .iter()
            .any(|t| t.ip == ip && t.username == username && t.expires_at > now)
    })
}
pub(crate) fn trust_counter(
    peers: &mut HashMap<SocketAddr, PeerState>,
    ip: IpAddr,
    username: &str,
) {
    let now = clock::now_local();
    let expires_at = now + chrono::Duration::hours(TRUSTED_COUNTER_TTL_HOURS);
    for peer in peers.values_mut().filter(|p| p.is_cashier) {
        peer.trusted
            .retain(|t| t.expires_at > now && !(t.ip == ip && t.username == username));
        peer.trusted.push(TrustedCounter {
            ip,
            username: username.to_string(),
            expires_at,
        });
    }
}
fn revoke_trust(peers: &mut HashMap<SocketAddr, PeerState>, ip: IpAddr, username: &str) {
    for peer in peers.values_mut().filter(|p| p.is_cashier) {
        peer.trusted
            .retain(|t| !(t.ip == ip && t.username == username));
    }
}
async fn update_own_account(
    ctx: &WsContext,
    addr: SocketAddr,
    display_name: String,
    password: Option<String>,
) {
    let Some(username) = account_username(&ctx.peers, addr).await else {
        return;
    };
    let Some(app) = app_handle(ctx) else {
        let reply = ServerMessage::AccountUpdateError {
            data: SERVER_NOT_READY.to_string(),
        };
        send_to_addr(&ctx.peers, addr, &reply).await;
        return;
    };
    let result = account_service::update_account(
        &app,
        &ctx.accounts,
        username,
        Some(display_name),
        None,
        password,
    )
    .await;
    let reply = match result {
        Ok(updated) => ServerMessage::AccountUpdated { data: updated },
        Err(err) => ServerMessage::AccountUpdateError { data: err },
    };
    send_to_addr(&ctx.peers, addr, &reply).await;
}
async fn consume_token(
    ctx: &WsContext,
    addr: SocketAddr,
    token: &str,
    role: SessionRole,
) -> Option<String> {
    let username = account::consume_session(&ctx.sessions, token, role);
    if username.is_none() {
        let reply = ServerMessage::ProtocolError {
            data: INVALID_TOKEN.to_string(),
        };
        send_to_addr(&ctx.peers, addr, &reply).await;
    }
    username
}
async fn finish_order_change(
    ctx: &WsContext,
    addr: SocketAddr,
    action: &str,
    caller: &Caller,
    kind: OrderChangeKind,
    result: Result<i64, String>,
) {
    match result {
        Ok(group_id) => {
            let orders = ctx.order_service.get_orders();
            broadcast_orders_to_approved(&ctx.peers, &orders).await;
            if !caller.is_staff {
                let kind = if kind == OrderChangeKind::Deleted
                    && orders.iter().any(|o| o.group_id == group_id)
                {
                    OrderChangeKind::Updated
                } else {
                    kind
                };
                let change = OrderChange {
                    kind,
                    group_id,
                    counter_username: caller.username.clone(),
                    reason: None,
                };
                notify_cashier(
                    &ctx.peers,
                    &ServerMessage::OrderNotification { data: change },
                )
                .await;
            }
        }
        Err(err) => {
            log::error!("{action} failed ({addr}): {err}");
            send_to_addr(&ctx.peers, addr, &ServerMessage::OrderError { data: err }).await;
        }
    }
}
struct Caller {
    username: String,
    is_staff: bool,
    is_cashier: bool,
}
impl Caller {
    fn owner(&self) -> Option<&str> {
        (!self.is_staff || self.is_cashier).then_some(self.username.as_str())
    }
}
async fn approved_caller(peers: &PeerMap, addr: SocketAddr) -> Option<Caller> {
    let guard = peers.lock().await;
    guard.get(&addr).filter(|p| p.approved).map(|p| Caller {
        username: p.username.clone(),
        is_staff: p.is_staff(),
        is_cashier: p.is_cashier,
    })
}
async fn account_username(peers: &PeerMap, addr: SocketAddr) -> Option<String> {
    let guard = peers.lock().await;
    guard
        .get(&addr)
        .filter(|p| p.approved && !p.is_cashier)
        .map(|p| p.username.clone())
}
fn app_handle(ctx: &WsContext) -> Option<tauri::AppHandle> {
    ctx.app_handle.lock_safe().clone()
}
async fn send_currency(ctx: &WsContext, addr: SocketAddr) {
    let Some(app) = app_handle(ctx) else {
        return;
    };
    let code = pricing_service::get_currency_code(&app);
    send_to_addr(&ctx.peers, addr, &ServerMessage::Currency { data: code }).await;
}
async fn send_datetime(ctx: &WsContext, addr: SocketAddr) {
    let Some(app) = app_handle(ctx) else {
        return;
    };
    let data = setting_service::datetime_sync(&app);
    send_to_addr(&ctx.peers, addr, &ServerMessage::DateTime { data }).await;
}
async fn send_internet(ctx: &WsContext, addr: SocketAddr) {
    let data = internet_service::snapshot(&ctx.internet);
    send_to_addr(&ctx.peers, addr, &ServerMessage::Internet { data }).await;
}
fn start_session(
    ctx: &WsContext,
    addr: SocketAddr,
    username: &str,
    user_type: UserType,
    machine: &str,
    device_id: &str,
    account_id: &str,
    approved: bool,
) {
    let app = app_handle(ctx);
    connection_service::start_connection_session(
        &ctx.connection_history,
        app.as_ref(),
        &addr.to_string(),
        username,
        user_type,
        machine,
        device_id,
        account_id,
        approved,
    );
}
fn go_offline(ctx: &WsContext, addr: SocketAddr) {
    let app = app_handle(ctx);
    connection_service::mark_connection_offline(
        &ctx.connection_history,
        app.as_ref(),
        &addr.to_string(),
    );
}
fn end_session(ctx: &WsContext, addr: SocketAddr) {
    let app = app_handle(ctx);
    connection_service::update_connection_session(
        &ctx.connection_history,
        app.as_ref(),
        &addr.to_string(),
        ConnectionEvent::Disconnected,
    );
}
pub(crate) async fn send_to_addr(peers: &PeerMap, addr: SocketAddr, msg: &ServerMessage) {
    if let Some(peer) = peers.lock().await.get(&addr) {
        peer.send(msg);
    }
}
pub(crate) async fn broadcast_to_approved(peers: &PeerMap, msg: &ServerMessage) {
    let Ok(json) = serde_json::to_string(msg) else {
        return;
    };
    let guard = peers.lock().await;
    for peer in guard.values().filter(|p| p.approved) {
        peer.send_text(json.clone());
    }
}
pub(crate) async fn broadcast_orders_to_approved(peers: &PeerMap, orders: &[Order]) {
    let guard = peers.lock().await;
    for peer in guard.values().filter(|p| p.approved) {
        peer.send(&ServerMessage::Orders {
            data: scope_orders_for_peer(orders, peer),
        });
    }
}
pub(crate) fn scope_orders_for_peer(orders: &[Order], peer: &PeerState) -> Vec<Order> {
    if peer.is_staff() {
        orders.to_vec()
    } else {
        orders
            .iter()
            .filter(|o| o.counter_username == peer.username)
            .cloned()
            .collect()
    }
}
pub(crate) async fn notify_cashier(peers: &PeerMap, msg: &ServerMessage) {
    let Ok(json) = serde_json::to_string(msg) else {
        return;
    };
    let guard = peers.lock().await;
    for peer in guard.values().filter(|p| p.is_cashier) {
        peer.send_text(json.clone());
    }
}
pub(crate) async fn notify_counter(peers: &PeerMap, username: &str, msg: &ServerMessage) {
    let Ok(json) = serde_json::to_string(msg) else {
        return;
    };
    let guard = peers.lock().await;
    for peer in guard
        .values()
        .filter(|p| p.approved && !p.is_staff() && p.username == username)
    {
        peer.send_text(json.clone());
    }
}
async fn notify_staff(peers: &PeerMap, msg: &ServerMessage) {
    let Ok(json) = serde_json::to_string(msg) else {
        return;
    };
    let guard = peers.lock().await;
    for peer in guard.values().filter(|p| p.is_staff()) {
        peer.send_text(json.clone());
    }
}
pub(crate) async fn notify_pending_requests(peers: &PeerMap) {
    let pending = get_pending_requests_list(peers).await;
    notify_staff(peers, &ServerMessage::ConnectionRequests { data: pending }).await;
}
pub(crate) async fn notify_connected_devices(peers: &PeerMap) {
    let connected = get_connected_devices_list(peers).await;
    notify_staff(peers, &ServerMessage::ConnectedDevices { data: connected }).await;
}
pub(crate) async fn remove_peer(peers: &PeerMap, addr: SocketAddr, farewell: &ServerMessage) {
    let mut guard = peers.lock().await;
    if let Some(peer) = guard.remove(&addr) {
        peer.send(farewell);
        revoke_trust(&mut guard, addr.ip(), &peer.username);
    }
}
pub(crate) async fn get_pending_requests_list(peers: &PeerMap) -> Vec<PendingConnection> {
    let guard = peers.lock().await;
    let mut list: Vec<PendingConnection> = guard
        .iter()
        .filter(|(_, s)| !s.approved && !s.username.is_empty())
        .map(|(addr, s)| PendingConnection {
            id: s.id,
            label: peer_label(&s.username, &addr.to_string()),
            username: optional_username(&s.username),
            user_type: UserType::Comptoir,
            machine: s.machine.clone(),
            device_id: s.device_id.clone(),
            account_id: s.account_id.clone(),
            ip_address: addr.ip().to_string(),
            port: addr.port(),
            requested_at: s
                .requested_at
                .clone()
                .unwrap_or_else(|| clock::now_local().to_rfc3339()),
        })
        .collect();
    list.sort_by_key(|entry| entry.id);
    list
}
pub(crate) async fn get_connected_devices_list(peers: &PeerMap) -> Vec<ConnectedDevice> {
    let guard = peers.lock().await;
    let mut list: Vec<ConnectedDevice> = guard
        .iter()
        .filter(|(_, s)| s.approved && !s.is_staff())
        .map(|(addr, s)| ConnectedDevice {
            id: s.id,
            label: peer_label(&s.username, &addr.to_string()),
            username: optional_username(&s.username),
            device_id: s.device_id.clone(),
            ip_address: addr.ip().to_string(),
            port: addr.port(),
            connected_at: s
                .connected_at
                .clone()
                .unwrap_or_else(|| clock::now_local().to_rfc3339()),
        })
        .collect();
    list.sort_by_key(|entry| entry.id);
    list
}
pub(crate) async fn resolve_peer_addr(
    peers: &PeerMap,
    id: Option<i64>,
    addr: Option<String>,
) -> Result<SocketAddr, String> {
    let guard = peers.lock().await;
    let found = match (id, addr) {
        (Some(id), _) => guard
            .iter()
            .find(|(_, s)| s.id == id)
            .map(|(addr, _)| *addr),
        (None, Some(addr)) => {
            let parsed = addr.parse::<SocketAddr>().map_err(|e| e.to_string())?;
            guard.contains_key(&parsed).then_some(parsed)
        }
        (None, None) => return Err("Identifiant d'appareil manquant.".to_string()),
    };
    found.ok_or_else(|| "Appareil introuvable ou déjà déconnecté.".to_string())
}
fn connected_device_count(peers: &HashMap<SocketAddr, PeerState>) -> usize {
    peers
        .values()
        .filter(|s| s.approved && !s.is_staff())
        .count()
}
fn at_capacity(max: u32, connected: usize) -> bool {
    max > 0 && connected >= max as usize
}
pub(crate) async fn is_at_connected_devices_capacity(
    peers: &PeerMap,
    max_connected_devices: &MaxConnectedDevices,
) -> bool {
    let max = *max_connected_devices.lock_safe();
    let guard = peers.lock().await;
    at_capacity(max, connected_device_count(&guard))
}
pub(crate) fn get_server_address() -> String {
    let local_addr = UdpSocket::bind("0.0.0.0:0").ok().and_then(|socket| {
        socket.connect(WS_PROBE_ADDRESS).ok()?;
        socket.local_addr().ok()
    });
    match local_addr {
        Some(addr) => format!("{}:{}", addr.ip(), ACTIVE_PORT.load(Ordering::Relaxed)),
        None => format!(
            "{}:{}",
            WS_FALLBACK_HOST,
            ACTIVE_PORT.load(Ordering::Relaxed)
        ),
    }
}