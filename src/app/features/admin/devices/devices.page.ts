import { Component, OnInit, OnDestroy, signal, computed, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Subscription } from 'rxjs';
import { errorMessage } from '../../../core/error/error-messages';
import { WsClient } from '../../../core/realtime/ws-client';
import { WsMessage } from '../../../core/realtime/ws-protocol';
import * as deviceApi from '../../../data/device/device.api';
import { DeviceStore } from '../../../data/device/device.store';
import {
  ConnectedDevice,
  ConnectionHistoryEntry,
  DEFAULT_SERVER_PORT,
  MAX_ALLOWED_CONNECTED_DEVICES,
  MAX_CUSTOM_PORT,
  MIN_CUSTOM_PORT,
  PeerId,
  PendingConnection,
} from '../../../data/device/device.model';
import { PendingStore } from '../../../data/pending/pending.store';
import { PendingFab } from '../../../shared/ui/pending-fab/pending-fab';
import { DeviceCard } from './device-card/device-card';
import { TranslatePipe } from '../../../shared/pipes/translate.pipe';
import { translate } from '../../../core/i18n/translate';
const MAX_KEY = 'devices-max';
const PORT_KEY = 'devices-port';
export interface ConnectedRow {
  entry: ConnectionHistoryEntry;
  peerId: PeerId | null;
}
@Component({
  selector: 'app-admin-devices',
  standalone: true,
  imports: [CommonModule, DeviceCard, PendingFab, TranslatePipe],
  templateUrl: './devices.page.html'
})
export class DevicesPage implements OnInit, OnDestroy {
  private wsSubscription?: Subscription;
  private openSubscription?: Subscription;
  private readonly pending = inject(PendingStore);
  private readonly deviceStore = inject(DeviceStore);
  constructor(private ws: WsClient) {}
  ngOnInit(): void {
    void this.loadSettings();
    this.loadPending();
    this.loadConnected();
    this.loadHistory();
    this.wsSubscription = this.ws.getMessages().subscribe((msg: WsMessage) => {
      if (msg.type === 'connection_requests') {
        void this.loadPending(true);
        void this.loadHistory(true);
      } else if (msg.type === 'connection_devices') {
        void this.loadConnected(true);
        void this.loadHistory(true);
      } else if (msg.type === 'server_port') {
        this.activePort.set(msg.data);
      }
    });
    this.openSubscription = this.ws.onOpened().subscribe(() => {
      void this.loadPending(true);
      void this.loadConnected(true);
      void this.loadHistory(true);
    });
  }
  ngOnDestroy(): void {
    this.wsSubscription?.unsubscribe();
    this.openSubscription?.unsubscribe();
    this.pending.discard();
  }
  readonly maxAllowedDevices = MAX_ALLOWED_CONNECTED_DEVICES;
  readonly minPort = MIN_CUSTOM_PORT;
  readonly maxPort = MAX_CUSTOM_PORT;
  readonly defaultPort = DEFAULT_SERVER_PORT;
  loadingSettings = signal(true);
  settingsMessage = signal('');
  settingsIsError = signal(false);
  maxDevices = signal(0);
  maxDevicesDraft = signal(0);
  customPort = signal<number | null>(null);
  activePort = signal(DEFAULT_SERVER_PORT);
  portModeDraft = signal<'auto' | 'custom'>('auto');
  portDraft = signal('');
  readonly staged = computed(() => this.pending.has('devices-'));
  maxDirty = computed(() => this.maxDevicesDraft() !== this.maxDevices());
  portDirty = computed(() =>
    this.portModeDraft() === 'auto'
      ? this.customPort() !== null
      : this.portDraft().trim() !== String(this.customPort() ?? ''),
  );
  dirty = computed(() => this.maxDirty() || this.portDirty());
  atCapacity = computed(() => this.maxDevices() > 0 && this.connectedDevices().length >= this.maxDevices());
  portInvalid = computed(
    () => this.portModeDraft() === 'custom' && this.portDraft().trim() !== '' && this.portValue() === undefined,
  );
  private setSettingsStatus(message: string, isError: boolean): void {
    this.settingsMessage.set(message);
    this.settingsIsError.set(isError);
  }
  /** null = automatic port, undefined = invalid entry. */
  private portValue(): number | null | undefined {
    if (this.portModeDraft() === 'auto') return null;
    const raw = this.portDraft().trim();
    if (!/^\d{1,5}$/.test(raw)) return undefined;
    const port = Number(raw);
    return port >= MIN_CUSTOM_PORT && port <= MAX_CUSTOM_PORT ? port : undefined;
  }
  private applyPortDraft(): void {
    const port = this.customPort();
    this.portModeDraft.set(port === null ? 'auto' : 'custom');
    this.portDraft.set(port === null ? '' : String(port));
  }
  private async loadSettings(silent = false): Promise<void> {
    if (!silent) this.loadingSettings.set(true);
    try {
      const [max, port] = await Promise.all([deviceApi.getMaxDevices(), deviceApi.getServerPort()]);
      this.maxDevices.set(max);
      this.customPort.set(port.custom_port);
      this.activePort.set(port.active_port);
      if (!this.pending.get(MAX_KEY)) this.maxDevicesDraft.set(max);
      if (!this.pending.get(PORT_KEY)) this.applyPortDraft();
    } catch (e) {
      console.error('failed to load device settings', e);
      this.setSettingsStatus(errorMessage(e, translate('Impossible de charger les réglages des appareils.')), true);
    } finally {
      this.loadingSettings.set(false);
    }
  }
  decrementMaxDevices(): void {
    this.maxDevicesDraft.update((v) => Math.max(0, v - 1));
  }
  incrementMaxDevices(): void {
    this.maxDevicesDraft.update((v) => Math.min(this.maxAllowedDevices, v + 1));
  }
  onMaxDevicesInput(value: string): void {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return;
    this.maxDevicesDraft.set(Math.min(this.maxAllowedDevices, Math.max(0, Math.round(parsed))));
  }
  selectPortMode(mode: 'auto' | 'custom'): void {
    this.portModeDraft.set(mode);
    if (mode === 'custom' && !this.portDraft().trim()) {
      this.portDraft.set(String(this.customPort() ?? this.activePort()));
    }
  }
  onPortInput(value: string): void {
    this.portDraft.set(value.replace(/\D/g, '').slice(0, 5));
  }
  save(): void {
    const port = this.portValue();
    if (port === undefined) {
      this.setSettingsStatus(
        translate('Port invalide : saisissez un nombre entre {min} et {max}.', { min: MIN_CUSTOM_PORT, max: MAX_CUSTOM_PORT }),
        true,
      );
      return;
    }
    this.setSettingsStatus('', false);
    if (this.maxDirty()) {
      const value = this.maxDevicesDraft();
      this.pending.stage({
        key: MAX_KEY,
        payload: value,
        counter: [],
        cashier: [],
        summary: [
          translate('Nombre maximum d\'appareils : {value}', { value: value === 0 ? translate('Illimité') : value }),
        ],
        apply: async () => {
          await deviceApi.setMaxDevices(value);
        },
      });
    } else {
      this.pending.unstage(MAX_KEY);
    }
    if (this.portDirty()) {
      this.pending.stage({
        key: PORT_KEY,
        payload: port,
        counter: [],
        cashier: [],
        summary: [
          translate('Port du serveur : {port}', {
            port: port === null ? `${translate('Automatique')} (${DEFAULT_SERVER_PORT})` : port,
          }),
        ],
        apply: async () => {
          await deviceApi.setServerPort(port);
        },
      });
    } else {
      this.pending.unstage(PORT_KEY);
    }
  }
  resetDraft(): void {
    this.pending.unstage(MAX_KEY);
    this.pending.unstage(PORT_KEY);
    this.maxDevicesDraft.set(this.maxDevices());
    this.applyPortDraft();
    this.setSettingsStatus('', false);
  }
  onApplied(): void {
    void this.loadSettings(true);
    this.deviceStore.loadMaxDevices().catch(() => {});
    this.setSettingsStatus(translate('Modifications appliquées.'), false);
  }
  statusMessage = signal('');
  statusIsError = signal(false);
  private setStatus(message: string, isError: boolean): void {
    this.statusMessage.set(message);
    this.statusIsError.set(isError);
  }
  displayName(item: { username?: string | null; label: string }): string {
    return item.username?.trim() || item.label;
  }
  pendingConnections = signal<PendingConnection[]>([]);
  loadingPending = signal(true);
  respondingToId = signal<PeerId | null>(null);
  private async loadPending(silent = false): Promise<void> {
    if (!silent) this.loadingPending.set(true);
    try {
      const pending = await deviceApi.listPendingConnections();
      this.pendingConnections.set(pending);
    } catch (e) {
      console.error('failed to load pending connections', e);
      if (!silent) {
        this.setStatus(errorMessage(e, translate('Impossible de charger les demandes de connexion.')), true);
      }
    } finally {
      this.loadingPending.set(false);
    }
  }
  async approveConnection(connection: PendingConnection): Promise<void> {
    if (this.respondingToId()) return;
    this.respondingToId.set(connection.id);
    this.setStatus('', false);
    try {
      await deviceApi.approveConnection(connection.id);
      await Promise.all([this.loadPending(true), this.loadConnected(true), this.loadHistory(true)]);
      this.setStatus(translate('« {displayName} » approuvé.', { displayName: this.displayName(connection) }), false);
    } catch (e) {
      console.error('approve_connection failed', e);
      const message = errorMessage(e, translate('Échec de l\'approbation. Réessayez.'));
      this.setStatus(message, true);
    } finally {
      this.respondingToId.set(null);
    }
  }
  async rejectConnection(connection: PendingConnection): Promise<void> {
    if (this.respondingToId()) return;
    this.respondingToId.set(connection.id);
    this.setStatus('', false);
    try {
      await deviceApi.rejectConnection(connection.id);
      this.pendingConnections.update((list) => list.filter((c) => c.id !== connection.id));
      this.setStatus(translate('« {displayName} » refusé.', { displayName: this.displayName(connection) }), false);
      void this.loadHistory(true);
    } catch (e) {
      console.error('reject_connection failed', e);
      const message = errorMessage(e, translate('Échec du refus. Réessayez.'));
      this.setStatus(message, true);
    } finally {
      this.respondingToId.set(null);
    }
  }
  connectedDevices = signal<ConnectedDevice[]>([]);
  disconnectingId = signal<PeerId | null>(null);
  private async loadConnected(silent = false): Promise<void> {
    try {
      const devices = await deviceApi.listConnectedDevices();
      this.connectedDevices.set(devices);
    } catch (e) {
      console.error('failed to load connected devices', e);
      if (!silent) {
        this.setStatus(errorMessage(e, translate('Impossible de charger les appareils connectés.')), true);
      }
    }
  }
  private peerIdOf(entry: ConnectionHistoryEntry): PeerId | null {
    const peer = this.connectedDevices().find(
      (d) => d.device_id === entry.device_id && d.username === entry.username,
    );
    return peer?.id ?? null;
  }
  async disconnectDevice(row: ConnectedRow): Promise<void> {
    const id = row.peerId;
    if (id === null || this.disconnectingId()) return;
    this.disconnectingId.set(id);
    this.setStatus('', false);
    try {
      await deviceApi.disconnectDevice(id);
      this.connectedDevices.update((list) => list.filter((d) => d.id !== id));
      this.setStatus(translate('« {username} » déconnecté.', { username: row.entry.username }), false);
      void this.loadHistory(true);
    } catch (e) {
      console.error('disconnect_device failed', e);
      const message = errorMessage(e, translate('Échec de la déconnexion. Réessayez.'));
      this.setStatus(message, true);
    } finally {
      this.disconnectingId.set(null);
    }
  }
  confirmingBlockId = signal<PeerId | null>(null);
  blockingId = signal<PeerId | null>(null);
  blockError = signal('');
  requestBlockDevice(row: ConnectedRow): void {
    if (row.peerId === null) return;
    this.confirmingBlockId.set(row.peerId);
    this.blockError.set('');
  }
  cancelBlockDevice(): void {
    this.confirmingBlockId.set(null);
    this.blockError.set('');
  }
  /** Disconnects the device and adds its IP address to the blacklist in one step. */
  async confirmBlockDevice(row: ConnectedRow): Promise<void> {
    const id = row.peerId;
    if (id === null || this.blockingId()) return;
    this.blockingId.set(id);
    this.blockError.set('');
    try {
      await deviceApi.blockDevice(id);
      await Promise.all([this.loadConnected(true), this.loadHistory(true)]);
      this.confirmingBlockId.set(null);
      this.setStatus(translate('« {username} » bloqué et déconnecté.', { username: row.entry.username }), false);
    } catch (e) {
      console.error('block_device failed', e);
      const message = errorMessage(e, translate('Échec du blocage. Réessayez.'));
      this.blockError.set(message);
    } finally {
      this.blockingId.set(null);
    }
  }
  history = signal<ConnectionHistoryEntry[]>([]);
  loadingHistory = signal(true);
  connectedRows = computed<ConnectedRow[]>(() =>
    this.history()
      .filter((entry) => entry.event === 'approved')
      .map((entry) => ({ entry, peerId: this.peerIdOf(entry) })),
  );
  pastEntries = computed(() =>
    this.history().filter((entry) => entry.event !== 'approved' && entry.event !== 'requested'),
  );
  private async loadHistory(silent = false): Promise<void> {
    if (!silent) this.loadingHistory.set(true);
    try {
      const history = await deviceApi.listConnectionHistory();
      this.history.set(history);
    } catch (e) {
      console.error('failed to load connection history', e);
      if (!silent) {
        this.setStatus(errorMessage(e, translate('Impossible de charger l\'historique des connexions.')), true);
      }
    } finally {
      this.loadingHistory.set(false);
    }
  }
}
