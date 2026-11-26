import { signal } from '@angular/core';
import { HubConnection, HubConnectionBuilder, IRetryPolicy } from '@microsoft/signalr';
import { AuthService } from './auth.service';

export abstract class BaseHubService {
  public connectionState = signal<'online' | 'reconnecting' | 'offline'>('online');
  protected manualDisconnect = false;
  protected reconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();
  protected reconnectAttempts = new Map<string, number>();
  protected readonly maxReconnectAttempts = 6;

  constructor(protected auth: AuthService) {}

  // Коннектор
  protected buildConnection(hubUrl: string): HubConnection {
    const policy: IRetryPolicy = {
      nextRetryDelayInMilliseconds: (ctx) => Math.min(1000 * Math.pow(2, ctx.previousRetryCount), 15000)
    };
    return new HubConnectionBuilder()
      .withUrl(hubUrl, { accessTokenFactory: () => this.auth.accessToken() })
      .withAutomaticReconnect(policy)
      .build();
  }

  protected async stopHub(hub?: HubConnection): Promise<void> {
    if (!hub) return;
    try { await hub.stop(); } catch {}
  }

  // Переподключение
  protected scheduleReconnect(name: string, isCurrent: () => boolean, reconnect: () => Promise<void>) {
    if (this.manualDisconnect || !isCurrent()) return;

    const attempts = this.reconnectAttempts.get(name) ?? 0;
    if (attempts >= this.maxReconnectAttempts) {
      this.connectionState.set('offline');
      console.error(`[${name}] Превышен лимит переподключений (${attempts}).`);
      return;
    }
    this.reconnectAttempts.set(name, attempts + 1);
    this.connectionState.set('offline');
    console.warn(`[${name}] Соединение закрыто, попытка ${attempts + 1}...`);

    const prev = this.reconnectTimers.get(name);
    if (prev) clearTimeout(prev);
    const timer = setTimeout(async () => {
      this.reconnectTimers.delete(name);
      if (this.manualDisconnect || !isCurrent()) return;
      try { await reconnect(); } catch {}
    }, 3000 + attempts * 2000);
    this.reconnectTimers.set(name, timer);
  }

  // Жизненый цикл соединения
  protected attachLifecycle(hub: HubConnection, name: string, isCurrent: () => boolean, reconnect: () => Promise<void>) {
    hub.onreconnecting(() => this.connectionState.set('reconnecting'));
    hub.onreconnected(() => {
      this.reconnectAttempts.delete(name);
      this.connectionState.set('online');
    });
    hub.onclose(() => this.scheduleReconnect(name, isCurrent, reconnect));
  }

  protected clearReconnectState() {
    for (const t of this.reconnectTimers.values()) clearTimeout(t);
    this.reconnectTimers.clear();
    this.reconnectAttempts.clear();
  }

  public abstract disconnectAll(): Promise<void>;
}