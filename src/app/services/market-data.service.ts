import { Injectable, signal } from '@angular/core';
import { HubConnection, HubConnectionState } from '@microsoft/signalr';
import { AuthService } from './auth.service';
import { BaseHubService } from './base-hub.service';
import { Candle, FinRezRecord, SecurityInfo } from '../models/api.models';

@Injectable({ providedIn: 'root' })
export class MarketDataService extends BaseHubService {
  public securitiesCache = signal<Map<string, SecurityInfo>>(new Map());
  public finrezRecords = signal<Map<string, FinRezRecord>>(new Map());
  public positionsData = signal<any[]>([]);
  public orderBookData = signal<any>(null);
  public candles = signal<Candle[]>([]);
  public tickData = signal<{ t: number; p: number }[]>([]);
  public fullTradeHistory = signal<any[]>([]);
  public isHistoryLoading = signal<boolean>(false);
  public myTrades = signal<any[]>([]);
  public activeOrders = signal<any[]>([]);
  public closedPositions = signal<any[]>([]);
  public openPositionsRest = signal<any[]>([]);

  private candlesQueue: Promise<void> = Promise.resolve();
  private hubFinrez?: HubConnection;
  private hubPositions?: HubConnection;
  private hubOrderBook?: HubConnection;
  private hubCandles?: HubConnection;
  private hubTick?: HubConnection;
  private hubTrade?: HubConnection;
  private hubOrder?: HubConnection;

  private orderBookAsks = new Map<number, number>();
  private orderBookBids = new Map<number, number>();

  private historyRefreshTimer?: ReturnType<typeof setTimeout>;
  private openPositionsTimer?: ReturnType<typeof setInterval>;

  constructor(auth: AuthService) { super(auth); }

  private enqueueCandlesTask(task: () => Promise<void>): Promise<void> {
    const run = this.candlesQueue.then(task, task);
    this.candlesQueue = run.catch(error => console.error('[Candles]', error));
    return run;
  }

  private scheduleHistoryRefresh(delayMs = 1500) {
    if (this.historyRefreshTimer) clearTimeout(this.historyRefreshTimer);
    this.historyRefreshTimer = setTimeout(() => {
      this.historyRefreshTimer = undefined;
      this.loadTradeHistory(7);
      setTimeout(() => this.loadTradeHistory(7), 4000);
    }, delayMs);
  }

  async loadTradeHistory(daysBack: number = 7) {
    if (this.isHistoryLoading()) return;
    this.isHistoryLoading.set(true);
    try {
      const endDate = new Date();
      const startDate = new Date();
      startDate.setDate(startDate.getDate() - daysBack);
      const formatDate = (d: Date) => d.toISOString().split('T')[0];
      const params = new URLSearchParams({
        From: formatDate(startDate), To: formatDate(endDate),
        Page: '1', PageSize: '100', SortBy: 'date', SortOrder: 'desc'
      });
      const response = await fetch(`https://api-cassandra.lite-invest.com/api/TraderDiary/Trades/Grouped?${params.toString()}`, {
        headers: this.auth.getAuthHeaders()
      });
      if (!response.ok) throw new Error('Ошибка загрузки истории');
      const data = await response.json();
      this.fullTradeHistory.set(data.items || []);
    } catch (error) {
      console.error('[Diary] Ошибка загрузки истории:', error);
    } finally {
      this.isHistoryLoading.set(false);
    }
  }

  async loadOpenPositions() {
    try {
      const resp = await fetch('https://api-cassandra.lite-invest.com/api/PersonalSpace/OpenPositions', {
        headers: this.auth.getAuthHeaders()
      });
      if (!resp.ok) return;
      const raw = await resp.json();
      const all: any[] = [];
      if (Array.isArray(raw)) {
        for (const group of raw) {
          if (group?.positions) all.push(...group.positions);
        }
      } else if (raw?.data && Array.isArray(raw.data)) {
        for (const group of raw.data) {
          if (group?.positions) all.push(...group.positions);
        }
      }
      this.openPositionsRest.set(all);
    } catch (e) {
      console.error('[OpenPositions]', e);
    }
  }

  startOpenPositionsPolling() {
    this.stopOpenPositionsPolling();
    this.loadOpenPositions();
    this.openPositionsTimer = setInterval(() => this.loadOpenPositions(), 30000);
  }

  stopOpenPositionsPolling() {
    if (this.openPositionsTimer) {
      clearInterval(this.openPositionsTimer);
      this.openPositionsTimer = undefined;
    }
  }

  async loadAllSecurities() {
    const boards = [0, 1, 2];
    const newCache = new Map(this.securitiesCache());
    for (const board of boards) {
      let page = 1;
      const pageSize = 100;
      let hasMore = true;
      while (hasMore) {
        try {
          const response = await fetch(`https://api-cassandra.lite-invest.com/Security/${board}?pageSize=${pageSize}&pageNumber=${page}`, {
            headers: this.auth.getAuthHeaders()
          });
          if (!response.ok) break;
          const raw = await response.json();
          const instruments = Array.isArray(raw) ? raw : (raw.data || []);
          if (instruments.length === 0) { hasMore = false; break; }
          for (const inst of instruments) {
            if (!inst?.securityId) continue;
            newCache.set(inst.securityId, {
              securityId: inst.securityId, shortName: inst.shortName ?? inst.securityId,
              decimals: inst.decimals ?? 0, priceStep: inst.priceStep, board: inst.board ?? board, fullName: inst.fullName, lot: inst.lot ?? 1,
            });
          }
          if (instruments.length < pageSize) hasMore = false; else page++;
        } catch { break; }
      }
    }
    this.securitiesCache.set(newCache);
  }

  async ensureSecurityInCache(securityId: string): Promise<boolean> {
    if (this.securitiesCache().has(securityId)) return true;
    try {
      const ticker = securityId.split('@')[0];
      const board = securityId.includes('TQBR') ? 0 : securityId.includes('CETS') ? 2 : 1;
      const response = await fetch(`https://api-cassandra.lite-invest.com/Security/find/${board}/${encodeURIComponent(ticker)}`, {
        headers: this.auth.getAuthHeaders()
      });
      if (!response.ok) return false;
      const raw = await response.json();
      const instruments = Array.isArray(raw) ? raw : (raw.data || []);
      const found = instruments.find((inst: any) => inst.securityId === securityId);
      if (found) {
        const newCache = new Map(this.securitiesCache());
        newCache.set(found.securityId, {
          securityId: found.securityId, shortName: found.shortName ?? found.securityId,
          decimals: found.decimals ?? 0, priceStep: found.priceStep, board: found.board, lot: found.lot ?? 1,
        });
        this.securitiesCache.set(newCache);
        return true;
      }
      return false;
    } catch { return false; }
  }

  async loadCandlesHistory(secId: string, tf: string) {
    if (!secId || secId === 'undefined') return;
    try {
      const url = `https://api-cassandra.lite-invest.com/Clusters/Candles/now?securityId=${encodeURIComponent(secId)}&timeFrame=${tf}`;
      const resp = await fetch(url, { headers: this.auth.getAuthHeaders() });
      if (!resp.ok) return;
      const raw = await resp.json();
      const history = raw.history ?? raw.data?.history ?? raw.data ?? raw;
      this.candles.set(this.normalizeCandles(history));
    } catch (e) { console.error('[Candles]', e); }
  }

  private normalizeCandles(payload: any): Candle[] {
    let arr: any[] = [];
    if (Array.isArray(payload)) {
      arr = payload;
    } else if (typeof payload === 'object' && payload !== null) {
      const target = payload.data || payload;
      if (Array.isArray(target)) arr = target;
      else if (Array.isArray(target.history)) arr = target.history;
      else if (Array.isArray(target.candles)) arr = target.candles;
      else if (Array.isArray(target.arguments) && Array.isArray(target.arguments[0])) arr = target.arguments[0];
      else if (target.candle) arr = [target.candle];
      else if (target.time !== undefined || target.t !== undefined) arr = [target];
    }
    return arr.map((c: any) => {
      const rawT = Number(c.time ?? c.ts ?? c.t ?? c.timestamp);
      if (!Number.isFinite(rawT)) return null;
      const t = rawT > 1e12 ? Math.round(rawT / 1000) : rawT;
      const o = Number(c.open ?? c.o), h = Number(c.high ?? c.h);
      const l = Number(c.low ?? c.l), cl = Number(c.close ?? c.c);
      const v = Number(c.volume ?? c.v ?? 0);
      if (![o, h, l, cl].every(Number.isFinite)) return null;
      return { t, o, h, l, c: cl, v: Number.isFinite(v) ? v : 0 };
    }).filter((c): c is Candle => c !== null).sort((a, b) => a.t - b.t);
  }

  private mergeCandles(payload: any) {
    const incoming = this.normalizeCandles(payload);
    if (!incoming.length) return;
    const current = this.candles();
    const map = new Map(current.map(c => [c.t, c]));
    const lastT = current.length ? current[current.length - 1].t : -Infinity;
    for (const c of incoming) {
      if (!map.has(c.t) && c.t < lastT) continue;
      map.set(c.t, c);
    }
    this.candles.set(Array.from(map.values()).sort((a, b) => a.t - b.t));
  }

  async connectTrade(email: string) {
    this.manualDisconnect = false;
    const oldHub = this.hubTrade;
    this.hubTrade = undefined;
    await this.stopHub(oldHub);

    const connection = this.buildConnection(`https://api-cassandra.lite-invest.com/hubs/trade?email=${encodeURIComponent(email)}`);
    this.hubTrade = connection;
    const isCurrent = () => this.hubTrade === connection;

    connection.on('MyTrade', (data: any) => {
      const trades = Array.isArray(data) ? data : [data];
      if (trades.length === 0) return;
      this.myTrades.update(current => {
        const map = new Map(current.map((t: any) => [t.id, t]));
        for (const t of trades) {
          if (t && t.id) map.set(t.id, t);
        }
        return Array.from(map.values())
          .sort((a: any, b: any) => new Date(b.t).getTime() - new Date(a.t).getTime())
          .slice(0, 100);
      });
      this.scheduleHistoryRefresh(2000);
    });

    this.attachLifecycle(connection, 'Trade', isCurrent, () => this.connectTrade(email));
    try {
      await connection.start();
      this.reconnectAttempts.delete('Trade');
      this.connectionState.set('online');
    } catch (error) {
      this.scheduleReconnect('Trade', isCurrent, () => this.connectTrade(email));
      throw error;
    }
  }

  async connectFinrez(email: string) {
    this.manualDisconnect = false;
    const oldHub = this.hubFinrez;
    this.hubFinrez = undefined;
    await this.stopHub(oldHub);

    const connection = this.buildConnection(`https://api-cassandra.lite-invest.com/hubs/finrez?email=${encodeURIComponent(email)}`);
    this.hubFinrez = connection;
    const isCurrent = () => this.hubFinrez === connection;

    connection.on('FinRez', (data: unknown) => {
      const records = Array.isArray(data) ? data : [data];
      const newMap = new Map(this.finrezRecords());
      for (const r of records) {
        if (r && r.br !== undefined && r.ta !== undefined) newMap.set(`${r.br}-${r.ta}`, r);
      }
      this.finrezRecords.set(newMap);
    });
    this.attachLifecycle(connection, 'FinRez', isCurrent, () => this.connectFinrez(email));

    try {
      await connection.start();
      this.reconnectAttempts.delete('FinRez');
      this.connectionState.set('online');
    } catch (error) {
      this.scheduleReconnect('FinRez', isCurrent, () => this.connectFinrez(email));
      throw error;
    }
  }

  async connectPositions(email: string) {
    this.manualDisconnect = false;
    const oldHub = this.hubPositions;
    this.hubPositions = undefined;
    await this.stopHub(oldHub);

    const connection = this.buildConnection(`https://api-cassandra.lite-invest.com/hubs/positions?email=${encodeURIComponent(email)}`);
    this.hubPositions = connection;
    const isCurrent = () => this.hubPositions === connection;

    let isFirstPositionsSnapshot = true;

    connection.on('Positions', (data: unknown) => {
      const arr = (Array.isArray(data) ? data : [data]).filter((p: any) => p && p.id);
      if (arr.length === 0) return;

      if (isFirstPositionsSnapshot) {
        this.positionsData.set(arr);
        isFirstPositionsSnapshot = false;
      } else {
        this.positionsData.update(current => {
          const map = new Map(current.map((p: any) => [p.id, p]));
          for (const p of arr) {
            if (Number(p.v) === 0) map.delete(p.id);
            else map.set(p.id, p);
          }
          return Array.from(map.values());
        });
        this.scheduleHistoryRefresh();
      }
    });

    this.attachLifecycle(connection, 'Positions', isCurrent, () => this.connectPositions(email));

    connection.onreconnecting(() => { isFirstPositionsSnapshot = true; });
    connection.onreconnected(() => { isFirstPositionsSnapshot = true; });

    connection.on('ClosePositions', (data: any) => {
      const items = Array.isArray(data) ? data : [data];
      if (items.length === 0) return;
      this.closedPositions.update(current => {
        const map = new Map(current.map((p: any) => [p.id, p]));
        for (const p of items) map.set(p.id, p);
        return Array.from(map.values())
          .sort((a: any, b: any) => new Date(b.tc).getTime() - new Date(a.tc).getTime())
          .slice(0, 50);
      });
      this.scheduleHistoryRefresh(500);
    });

    try {
      await connection.start();
      this.reconnectAttempts.delete('Positions');
      this.connectionState.set('online');
    } catch (error) {
      this.scheduleReconnect('Positions', isCurrent, () => this.connectPositions(email));
      throw error;
    }
  }

  async connectOrderBook(secId: string) {
    this.manualDisconnect = false;
    const oldHub = this.hubOrderBook;
    this.hubOrderBook = undefined;
    await this.stopHub(oldHub);

    await this.ensureSecurityInCache(secId);
    this.resetOrderBook();

    const connection = this.buildConnection(`https://api-cassandra.lite-invest.com/hubs/orderBook?securityId=${encodeURIComponent(secId)}&scale=1`);
    this.hubOrderBook = connection;
    const isCurrent = () => this.hubOrderBook === connection;

    let isFirstMessage = true;
    connection.on('OrderBook', (data: any) => {
      if (!data || !data.s || data.s !== secId) return;
      const info = this.securitiesCache().get(data.s);
      const decimals = info?.decimals ?? 0;
      const formatPrice = (p: number) => (p / Math.pow(10, decimals)).toFixed(decimals);

      if (isFirstMessage) {
        this.orderBookAsks.clear();
        this.orderBookBids.clear();
        this.applyDeltas(data.a, this.orderBookAsks);
        this.applyDeltas(data.b, this.orderBookBids);
        isFirstMessage = false;
      } else {
        this.applyDeltas(data.a, this.orderBookAsks);
        this.applyDeltas(data.b, this.orderBookBids);
      }

      const asks = Array.from(this.orderBookAsks.entries()).sort((a, b) => a[0] - b[0]).slice(0, 10).map(([p, v]) => ({ price: formatPrice(p), volume: v, rawPrice: p }));
      const bids = Array.from(this.orderBookBids.entries()).sort((a, b) => b[0] - a[0]).slice(0, 10).map(([p, v]) => ({ price: formatPrice(p), volume: v, rawPrice: p }));

      this.orderBookData.set({
        securityId: data.s, shortName: info?.shortName || data.s, decimals,
        bestAsk: asks[0]?.price ?? formatPrice(data.ba), bestBid: bids[0]?.price ?? formatPrice(data.bb), asks, bids
      });
    });

    connection.onreconnecting(() => { isFirstMessage = true; });
    connection.onreconnected(() => { isFirstMessage = true; });
    this.attachLifecycle(connection, 'OrderBook', isCurrent, () => this.connectOrderBook(secId));

    try {
      await connection.start();
      this.reconnectAttempts.delete('OrderBook');
      this.connectionState.set('online');
    } catch (error) {
      this.scheduleReconnect('OrderBook', isCurrent, () => this.connectOrderBook(secId));
      throw error;
    }
  }

  private applyDeltas(levels: any[] | null | undefined, map: Map<number, number>) {
    if (!Array.isArray(levels)) return;
    for (const level of levels) {
      const price = Number(level?.p);
      const volume = Number(level?.l?.v ?? 0);
      if (!Number.isFinite(price)) continue;
      if (volume <= 0) map.delete(price);
      else map.set(price, volume);
    }
  }

  resetOrderBook() {
    this.orderBookAsks.clear();
    this.orderBookBids.clear();
  }

  async connectCandles(secId: string, tf: string) {
    if (!secId || secId === 'undefined') return;
    this.manualDisconnect = false;

    return this.enqueueCandlesTask(async () => {
      const oldHub = this.hubCandles;
      this.hubCandles = undefined;
      await this.stopHub(oldHub);

      const hubTf = tf === '86400' ? '1D' : tf;
      const connection = this.buildConnection(`https://api-cassandra.lite-invest.com/hubs/candles?securityId=${encodeURIComponent(secId)}&tf=${hubTf}`);
      this.hubCandles = connection;
      const isCurrent = () => this.hubCandles === connection;

      const handler = (data: any) => this.mergeCandles(data);

      connection.on('Candles', handler);
      connection.on('Candle', handler);
      connection.on('candles', handler);
      connection.on('candle', handler);

      this.attachLifecycle(connection, 'Candles', isCurrent, () => this.connectCandles(secId, tf));

      try {
        await connection.start();
        this.reconnectAttempts.delete('Candles');
        this.connectionState.set('online');
      } catch (error) {
        this.scheduleReconnect('Candles', isCurrent, () => this.connectCandles(secId, tf));
        throw error;
      }
    });
  }

  async connectTick(secId: string) {
    if (!secId || secId === 'undefined') return;
    this.manualDisconnect = false;

    const oldHub = this.hubTick;
    this.hubTick = undefined;
    await this.stopHub(oldHub);
    this.tickData.set([]);

    const connection = this.buildConnection(`https://api-cassandra.lite-invest.com/hubs/tick?securityId=${encodeURIComponent(secId)}&scale=1`);
    this.hubTick = connection;
    const isCurrent = () => this.hubTick === connection;

    connection.on('Tick', (data: any[]) => {
      if (!Array.isArray(data)) return;
      const info = this.securitiesCache().get(secId);
      const decimals = info?.decimals ?? 0;

      const clean = data.map((d: any) => {
        const t = Number(d.t);
        const p = Number(d.p);
        if (!Number.isFinite(t) || !Number.isFinite(p) || p <= 0) return null;
        return { t, p: p / Math.pow(10, decimals) };
      }).filter((x: any): x is { t: number; p: number } => x !== null);

      if (clean.length > 0) {
        this.tickData.update(current => {
          const merged = [...current, ...clean].sort((a, b) => a.t - b.t);
          return merged.slice(-300);
        });
      }
    });
    this.attachLifecycle(connection, 'Tick', isCurrent, () => this.connectTick(secId));

    try {
      await connection.start();
      this.reconnectAttempts.delete('Tick');
      this.connectionState.set('online');
    } catch (error) {
      this.scheduleReconnect('Tick', isCurrent, () => this.connectTick(secId));
      throw error;
    }
  }

  async connectOrder(email: string) {
    this.manualDisconnect = false;
    const oldHub = this.hubOrder;
    this.hubOrder = undefined;
    if (oldHub) {
      try {
        if (oldHub.state !== HubConnectionState.Disconnected) {
          await oldHub.stop();
        }
      } catch (e) {
        console.warn('[Order] Ошибка остановки старого хаба (игнорируем):', e);
      }
    }

    const connection = this.buildConnection(`https://api-cassandra.lite-invest.com/hubs/order?email=${encodeURIComponent(email)}&scale=1`);
    this.hubOrder = connection;
    const isCurrent = () => this.hubOrder === connection;

    connection.on('GroupOrders', (data: any) => {
      const orders = Array.isArray(data) ? data : [data];
      if (orders.length === 0) { this.activeOrders.set([]); return; }
      this.activeOrders.set(orders);
    });

    connection.on('Order', (data: any) => {
      const orders = Array.isArray(data) ? data : [data];
      this.activeOrders.update(current => {
        const map = new Map(current.map((o: any) => [o.id, o]));
        for (const o of orders) {
          if (o && o.id) {
            if (o.state === 1) map.set(o.id, o);
            else map.delete(o.id);
          }
        }
        return Array.from(map.values());
      });
    });

    this.attachLifecycle(connection, 'Order', isCurrent, () => this.connectOrder(email));

    try {
      await connection.start();
      this.reconnectAttempts.delete('Order');
      this.connectionState.set('online');
    } catch (error) {
      this.scheduleReconnect('Order', isCurrent, () => this.connectOrder(email));
      throw error;
    }
  }

  async disconnectCandles() {
    return this.enqueueCandlesTask(async () => {
      const oldHub = this.hubCandles;
      this.hubCandles = undefined;
      await this.stopHub(oldHub);
      this.candles.set([]);
    });
  }

  async disconnectTick() {
    const oldHub = this.hubTick;
    this.hubTick = undefined;
    await this.stopHub(oldHub);
    this.tickData.set([]);
  }

  public async disconnectAll() {
    this.openPositionsRest.set([]);
    this.stopOpenPositionsPolling();

    this.manualDisconnect = true;
    this.clearReconnectState();
    this.closedPositions.set([]);
    if (this.historyRefreshTimer) {
      clearTimeout(this.historyRefreshTimer);
      this.historyRefreshTimer = undefined;
    }

    const hubs = [this.hubFinrez, this.hubPositions, this.hubOrderBook, this.hubCandles, this.hubTick, this.hubTrade, this.hubOrder];
    this.hubFinrez = undefined;
    this.hubPositions = undefined;
    this.hubOrderBook = undefined;
    this.hubCandles = undefined;
    this.hubTick = undefined;
    this.hubTrade = undefined;
    this.hubOrder = undefined;

    for (const hub of hubs) await this.stopHub(hub);
    this.candles.set([]);
    this.tickData.set([]);
    this.myTrades.set([]);
    this.activeOrders.set([]);
    this.connectionState.set('online');
  }
}