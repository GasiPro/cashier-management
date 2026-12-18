import { Component, OnInit, OnDestroy, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { DEFAULT_WS } from '../../core/config/app.constants';
import { SessionStore } from '../../core/auth/session.store';
import { WsRegistration } from '../../core/auth/ws-registration';
import { clockNow, formatClockTime } from '../../core/display/datetime-settings';
import { errorMessage } from '../../core/error/error-messages';
import { WsClient } from '../../core/realtime/ws-client';
import { OrderChange, WsMessage } from '../../core/realtime/ws-protocol';
import { getStoredDisplayName, getStoredUsername } from '../../core/storage/local-storage';
import {
  approveConnection,
  blockDevice,
  disconnectDevice,
  getLocalWsUrl,
  getServerAddress,
  rejectConnection,
} from '../../data/device/device.api';
import { PeerId, PendingConnection } from '../../data/device/device.model';
import { DeviceStore } from '../../data/device/device.store';
import { markGroupPaid, rejectGroup } from '../../data/order/order.api';
import { OrderStore } from '../../data/order/order.store';
import { formatGroupId } from '../../data/order/order.utils';
import { stockShortfallMessage } from '../../data/stock/stock.model';
import { BottomBar } from '../../layouts/main-layout/bottom-bar/bottom-bar';
import { BilletageResult } from '../../layouts/main-layout/sidebar/billetage/billetage';
import { LeftSidebar } from '../../layouts/main-layout/sidebar/sidebar';
import { Navbar } from '../../layouts/main-layout/navbar/navbar';
import { CashierStore, PAYMENT_METHOD_LABELS } from './cashier.store';
import { DaySummary } from './components/day-summary/day-summary';
import { DevicesPanel, deviceDisplayName } from './components/devices-panel/devices-panel';
import { HistoryPanel } from './components/history-panel/history-panel';
import { OrderDetailModal } from './components/order-detail-modal/order-detail-modal';
import { PaidTable } from './components/paid-table/paid-table';
import { PaymentDialog } from './components/payment-dialog/payment-dialog';
import { PendingList } from './components/pending-list/pending-list';
import { RejectDialog } from './components/reject-dialog/reject-dialog';
import { ReportPanel } from './components/report-panel/report-panel';
import { TranslatePipe } from '../../shared/pipes/translate.pipe';
import { translate } from '../../core/i18n/translate';
import { activeLocale } from '../../core/i18n/locale';
const ORDER_UPDATE_COALESCE_MS = 1500;
@Component({
  selector: 'app-cashier',
  standalone: true,
  imports: [
    CommonModule,
    Navbar,
    LeftSidebar,
    BottomBar,
    DaySummary,
    PendingList,
    PaidTable,
    OrderDetailModal,
    RejectDialog,
    PaymentDialog,
    HistoryPanel,
    ReportPanel,
    DevicesPanel, TranslatePipe],
  providers: [CashierStore],
  templateUrl: './cashier.page.html',
})
export class CashierPage implements OnInit, OnDestroy {
  username = getStoredUsername() ?? translate('Caisse');
  private accountDisplayName = getStoredDisplayName() ?? '';
  /** Name shown in the navbar — the account display name when one exists, otherwise the username. */
  get displayLabel(): string {
    return this.accountDisplayName.trim() ? this.accountDisplayName : this.username;
  }
  currentTime = signal('');
  wsConnected = signal(false);
  wsAddress = signal('');
  private wsSubscription?: Subscription;
  private openSubscription?: Subscription;
  private closeSubscription?: Subscription;
  private approved = false;
  private destroyed = false;
  private readonly updateTimers = new Map<number, ReturnType<typeof setTimeout>>();
  private knownRequestIds: Set<PeerId> | null = null;
  constructor(
    private router: Router,
    private ws: WsClient,
    private registration: WsRegistration,
    private session: SessionStore,
    public orders: OrderStore,
    public devices: DeviceStore,
    public store: CashierStore,
  ) {}
  ngOnInit(): void {
    // Coming back from settings: the socket is still registered, the token is already spent.
    this.approved = this.registration.isCashierRegistered();
    this.wsConnected.set(this.approved);
    getServerAddress()
      .then((addr) => this.wsAddress.set(addr))
      .catch(() => this.wsAddress.set(DEFAULT_WS));
    void this.devices.loadMaxDevices().catch(() => {});
    this.orders.start();
    this.devices.startLive();
    void this.devices.loadPending(true);
    void this.devices.loadConnected(true);
    this.wsSubscription = this.ws.getMessages().subscribe((msg: WsMessage) => {
      if (msg.type === 'error_protocol') {
        if (!this.approved) {
          this.logout();
        }
        return;
      }
      this.approved = true;
      this.wsConnected.set(true);
      if (msg.type === 'time') {
        this.currentTime.set(formatClockTime(clockNow()));
      } else if (msg.type === 'order_notification') {
        this.notifyOrderChange(msg.data);
      } else if (msg.type === 'connection_requests') {
        this.notifyNewRequests(msg.data);
      }
    });
    this.openSubscription = this.ws.onOpened().subscribe(() => this.registerOnOpen());
    this.closeSubscription = this.ws.onClosed().subscribe(() => this.wsConnected.set(false));
    void this.connectToLocalServer();
  }
  private async connectToLocalServer(): Promise<void> {
    const url = await getLocalWsUrl();
    if (this.destroyed) return;
    this.ws.connect(url);
    if (this.ws.isOpen() && !this.approved) {
      this.registerOnOpen();
    }
  }
  private registerOnOpen(): void {
    if (this.approved) {
      this.logout();
      return;
    }
    if (!this.registration.registerCashier(this.username)) {
      this.logout();
    }
  }
  private notifyOrderChange(change: OrderChange): void {
    const groupId = change.group_id;
    const label = formatGroupId(groupId);
    const from = change.counter_username ? ` (${change.counter_username})` : '';
    const previous = this.updateTimers.get(groupId);
    if (previous) {
      clearTimeout(previous);
      this.updateTimers.delete(groupId);
    }
    if (change.kind === 'created') {
      this.store.notify(translate('Nouvelle commande {label}{from}.', { label: label, from: from }), 'sound');
    } else if (change.kind === 'deleted') {
      this.store.notify(translate('Commande {label} supprimée{from}.', { label: label, from: from }));
    } else if (change.kind === 'updated') {
      this.updateTimers.set(
        groupId,
        setTimeout(() => {
          this.updateTimers.delete(groupId);
          this.store.notify(translate('Commande {label} modifiée{from}.', { label: label, from: from }));
        }, ORDER_UPDATE_COALESCE_MS),
      );
    }
  }
  private notifyNewRequests(requests: PendingConnection[]): void {
    const known = this.knownRequestIds;
    this.knownRequestIds = new Set(requests.map((r) => r.id));
    if (!known) return;
    const fresh = requests.filter((r) => !known.has(r.id));
    if (fresh.length === 0) return;
    const names = fresh.map((r) => deviceDisplayName(r)).join(', ');
    this.store.notify(translate('Nouvelle demande de connexion : « {names} ».', { names: names }), 'sound');
  }
  logout(): void {
    this.ws.send({ type: 'logout' });
    this.wsSubscription?.unsubscribe();
    this.openSubscription?.unsubscribe();
    this.closeSubscription?.unsubscribe();
    this.ws.disconnect();
    this.router.navigate(['/login'], { replaceUrl: true });
  }
  ngOnDestroy(): void {
    this.destroyed = true;
    this.updateTimers.forEach((timer) => clearTimeout(timer));
    this.updateTimers.clear();
    this.orders.stop();
    this.devices.stopLive();
    this.wsSubscription?.unsubscribe();
    this.openSubscription?.unsubscribe();
    this.closeSubscription?.unsubscribe();
  }
  get totalPendingRequests(): number {
    return this.devices.pendingConnections().length;
  }
  async approveDevice(id: PeerId): Promise<void> {
    if (this.store.busyDeviceId() !== null) return;
    this.store.busyDeviceId.set(id);
    const req = this.devices.pendingConnections().find((r) => r.id === id);
    try {
      await approveConnection(id);
      this.store.notify(translate('« {deviceDisplayName} » approuvé.', { deviceDisplayName: req ? deviceDisplayName(req) : translate('Appareil') }));
    } catch (e) {
      console.error('connection_approve failed', e);
      this.store.notify(errorMessage(e, translate('Impossible d\'approuver cet appareil.')));
    } finally {
      this.store.busyDeviceId.set(null);
    }
  }
  async rejectDevice(id: PeerId): Promise<void> {
    if (this.store.busyDeviceId() !== null) return;
    this.store.busyDeviceId.set(id);
    const req = this.devices.pendingConnections().find((r) => r.id === id);
    try {
      await rejectConnection(id);
      this.store.notify(translate('« {deviceDisplayName} » refusé.', { deviceDisplayName: req ? deviceDisplayName(req) : translate('Appareil') }));
    } catch (e) {
      console.error('connection_reject failed', e);
      this.store.notify(errorMessage(e, translate('Impossible de refuser cet appareil.')));
    } finally {
      this.store.busyDeviceId.set(null);
    }
  }
  async disconnectDevice(id: PeerId): Promise<void> {
    if (this.store.busyDeviceId() !== null) return;
    this.store.busyDeviceId.set(id);
    const dev = this.devices.connectedDevices().find((d) => d.id === id);
    try {
      await disconnectDevice(id);
      this.store.notify(translate('« {deviceDisplayName} » déconnecté.', { deviceDisplayName: dev ? deviceDisplayName(dev) : translate('Appareil') }));
    } catch (e) {
      console.error('connection_disconnect failed', e);
      this.store.notify(errorMessage(e, translate('Impossible de déconnecter cet appareil.')));
    } finally {
      this.store.busyDeviceId.set(null);
    }
  }
  async blockDevice(id: PeerId): Promise<void> {
    if (this.store.busyDeviceId() !== null) return;
    this.store.busyDeviceId.set(id);
    const dev = this.devices.connectedDevices().find((d) => d.id === id);
    try {
      await blockDevice(id);
      this.store.confirmingBlockDeviceId.set(null);
      this.store.notify(translate('« {deviceDisplayName} » bloqué et déconnecté.', { deviceDisplayName: dev ? deviceDisplayName(dev) : translate('Appareil') }));
    } catch (e) {
      console.error('connection_block failed', e);
      this.store.notify(errorMessage(e, translate('Impossible de bloquer cet appareil.')));
    } finally {
      this.store.busyDeviceId.set(null);
    }
  }
  async markGroupAsPaid(groupId: number): Promise<void> {
    if (this.store.busyGroupId() !== null) return;
    this.store.busyGroupId.set(groupId);
    try {
      const shortfalls = await markGroupPaid(groupId);
      const method = translate(PAYMENT_METHOD_LABELS[this.store.paymentMethod()]);
      this.store.closePaymentDialog();
      this.store.notify(translate('Commande {formatGroupId} encaissée ({method}).', { formatGroupId: formatGroupId(groupId), method: method }));
      for (const shortfall of shortfalls) this.store.notify(stockShortfallMessage(shortfall), 'sound');
    } catch (e) {
      console.error('group_mark_paid failed', e);
      this.store.notify(errorMessage(e, translate('Impossible d\'encaisser cette commande.')));
    } finally {
      this.store.busyGroupId.set(null);
    }
  }
  async rejectGroup(groupId: number, raison?: string): Promise<void> {
    if (this.store.busyGroupId() !== null) return;
    this.store.busyGroupId.set(groupId);
    try {
      await rejectGroup(groupId, raison?.trim() ? raison.trim() : null);
      this.store.notify(translate('Commande {formatGroupId} refusée.', { formatGroupId: formatGroupId(groupId) }));
    } catch (e) {
      console.error('group_reject failed', e);
      this.store.notify(errorMessage(e, translate('Impossible de refuser cette commande.')));
    } finally {
      this.store.busyGroupId.set(null);
    }
  }
  async confirmRejectGroup(): Promise<void> {
    const group = this.store.rejectGroupTarget();
    if (!group) return;
    await this.rejectGroup(group.groupId, this.store.rejectReason());
    this.store.closeRejectDialog();
  }
  onBilletageValidated(result: BilletageResult): void {
    const gap = result.gap === 0 ? translate('caisse juste') : translate('écart {gap}{toLocaleString}', { gap: result.gap > 0 ? '+' : '', toLocaleString: result.gap.toLocaleString(activeLocale()) });
    this.store.notify(translate('Billetage validé ({gap}).', { gap: gap }));
  }
  switchToCounter(): void {
    if (!this.registration.isCashierRegistered()) {
      this.store.notify(translate('Caisse non connectée au serveur local.'));
      return;
    }
    void this.session.switchRole('comptoir', () => this.router.navigate(['/comptoir']));
  }
  copyWsAddress(): void {
    navigator.clipboard.writeText(this.wsAddress()).catch(() => {});
  }
}