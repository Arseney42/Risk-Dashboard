import { Component, signal, computed, OnDestroy, OnInit, effect, viewChild, ElementRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AuthService } from './services/auth.service';
import { MarketDataService } from './services/market-data.service';
import { NewsAiService } from './services/news-ai.service';
import { NewsFilterService, NewsFilterOptions } from './services/news-filter.service';
import { ChartRenderer } from './utils/chart-renderer';
import { TickChartRenderer } from './utils/tick-chart-renderer';
import { NewsCategory, CATEGORY_LABELS } from './utils/news-classifier';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App implements OnInit, OnDestroy {
  ////////// Сигналы и состояние //////////
  email = signal('');
  password = signal('');
  status = signal('Ожидание входа');
  loading = signal(false);

  selectedSecurityId = signal('SBER@TQBR');
  selectedTimeFrame = signal('60');
  hoveredNews = signal<any[] | null>(null);

  chartMode = signal<'candles' | 'ticks'>('candles');
  selectedBoard = signal<number>(0);
  readonly boards = [0, 1, 2];

  selectedNewsCategory = signal<NewsCategory | 'all' | 'trades'>('all');
  showOnlyRelatedToTicker = signal<boolean>(false);

  showInstrumentSelector = signal<boolean>(false);
  instrumentSearchQuery = signal<string>('');
  showOnlyFavorites = signal<boolean>(false);

  riskPanelMode = signal<'simulation' | 'risk' | 'statistics'>('risk');

  simQuantity = signal<number>(1);
  simDirection = signal<'long' | 'short'>('long');
  simMarginRate = signal<number>(0.002);

  collapsedSections = signal<Record<string, boolean>>({
    account: false,
    simulation: false,
    chart: false,
    positions: false,
    orderbook: false,
    news: false
  });

  readonly timeFrames = [
    { label: '1м', value: '60' }, { label: '5м', value: '300' },
    { label: '1ч', value: '3600' }, { label: '1д', value: '86400' },
  ];

  canvasRef = viewChild<ElementRef<HTMLCanvasElement>>('chartCanvas');
  private chartRenderer?: ChartRenderer;
  private tickChartRenderer?: TickChartRenderer;

  private newsUpdateTimer?: ReturnType<typeof setInterval>;
  private candlesRefreshTimer?: ReturnType<typeof setInterval>;

  private visibilityHandler = () => {
    if (!document.hidden && this.chartMode() === 'candles') {
      this.market.loadCandlesHistory(this.selectedSecurityId(), this.selectedTimeFrame());
    }
  };

  constructor(
    public auth: AuthService,
    public market: MarketDataService,
    public newsAi: NewsAiService,
    private newsFilter: NewsFilterService
  ) {
    effect(() => {
      const canvas = this.canvasRef()?.nativeElement;
      const mode = this.chartMode();

      if (canvas) {
        if (mode === 'candles' && !this.chartRenderer) {
          this.chartRenderer = new ChartRenderer(
            canvas,
            () => this.market.candles(),
            () => this.getFilteredNewsForChart(),
            () => this.hoveredNews(),
            () => this.selectedTimeFrame(),
            () => this.market.securitiesCache().get(this.selectedSecurityId())?.decimals ?? 2
          );
          this.chartRenderer.start();
        } else if (mode === 'ticks' && !this.tickChartRenderer) {
          this.tickChartRenderer = new TickChartRenderer(
            canvas,
            () => this.market.tickData(),
            () => this.getFilteredNewsForChart(),
            () => this.hoveredNews()
          );
          this.tickChartRenderer.start();
        }
      } else {
        this.chartRenderer?.stop();
        this.chartRenderer = undefined;
        this.tickChartRenderer?.stop();
        this.tickChartRenderer = undefined;
      }
    });

    effect(() => {
      this.market.myTrades();
      if (this.chartRenderer) {
        this.chartRenderer.setMousePos(-1, -1);
      }
      if (this.tickChartRenderer) {
        this.tickChartRenderer.setMousePos(-1, -1);
      }
    });
    effect(() => {
      this.market.positionsData();
      this.market.fullTradeHistory();
    });

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.visibilityHandler);
    }
  }

  ////////// Вычисляемые свойства //////////
  public filteredFinrezList = computed(() =>
    Array.from(this.market.finrezRecords().values()).filter((r: any) => r.br === this.selectedBoard())
  );

  public filteredFinrezListFormatted = computed(() =>
    this.filteredFinrezList().map(r => ({
      ...r,
      mrAbs: Math.abs(Number(r.mr) || 0),
    }))
  );

  public totalMargin = computed(() => {
    const raw = this.filteredFinrezList().reduce((s, r: any) => s + Math.abs(Number(r.mr) || 0), 0);
    return Math.round(raw * 100) / 100;
  });

  public actualMarginRate = computed(() => {
    const positions = this.market.positionsData().filter(p => p.s === this.selectedSecurityId());
    if (positions.length === 0) return 0.002;
    
    const totalValue = positions.reduce((sum, p) => sum + (Number(p.p) * Number(p.v)), 0);
    const board = this.selectedBoard();
    const boardFinrez = Array.from(this.market.finrezRecords().values()).filter(r => r.br === board);
    const totalMargin = boardFinrez.reduce((sum, r) => sum + Math.abs(Number(r.mr) || 0), 0);
    
    const rate = totalValue > 0 ? totalMargin / totalValue : 0.002;
    return Math.round(rate * 1e6) / 1e6;
  });

  public simulatedMargin = computed(() => {
    const ob = this.market.orderBookData();
    const price = ob ? 
      (this.simDirection() === 'long' ? parseFloat(ob.bestAsk) : parseFloat(ob.bestBid)) : 0;
    const raw = price * this.simQuantity() * this.simMarginRate();
    return Math.round(raw * 100) / 100;
  });

  public simulatedTotalMargin = computed(() => {
    const raw = this.totalMargin() + this.simulatedMargin();
    return Math.round(raw * 100) / 100;
  });

  public totalDrawdown = computed(() => this.filteredFinrezList().reduce((s, r: any) => s + (Number(r.dd) || 0), 0));
  public totalFinRes = computed(() => this.filteredFinrezList().reduce((s, r: any) => s + (Number(r.rz) || 0), 0));

  public depositLoadPercent = computed(() => {
    const dep = this.auth.deposit();
    return dep <= 0 ? 0 : Math.min((this.totalMargin() / dep) * 100, 100);
  });

  public drawdownLimitUsagePercent = computed(() => {
    const loss = Math.max(0, -this.totalFinRes());
    const limit = this.totalDrawdown();
    return limit <= 0 ? 0 : Math.min((loss / limit) * 100, 100);
  });

  public drawdownRiskColor = computed(() => {
    const usage = this.drawdownLimitUsagePercent();
    return usage < 50 ? 'safe' : usage < 80 ? 'warning' : 'danger';
  });

  public orderBookSpreadRub = computed(() => {
    const ob = this.market.orderBookData();
    if (!ob) return '—';
    const ask = parseFloat(ob.bestAsk);
    const bid = parseFloat(ob.bestBid);
    if (!Number.isFinite(ask) || !Number.isFinite(bid)) return '—';
    return (ask - bid).toFixed(ob.decimals ?? 2);
  });

  public orderBookSpreadPercent = computed(() => {
    const ob = this.market.orderBookData();
    if (!ob) return '—';
    const ask = parseFloat(ob.bestAsk);
    const bid = parseFloat(ob.bestBid);
    if (!Number.isFinite(ask) || !Number.isFinite(bid) || bid === 0) return '—';
    return (((ask - bid) / bid) * 100).toFixed(2);
  });

  private toMoscowIso(s: any): string {
    if (typeof s === 'number') return new Date(s < 1e12 ? s * 1000 : s).toISOString();
    if (typeof s === 'string') {
      if (!/[zZ]$|[+-]\d{2}:?\d{2}$/.test(s)) return s + '+03:00';
      return s;
    }
    return new Date().toISOString();
  }

  public formatMoney = (value: number | string) =>
    Number(value || 0).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  public formatTradeTooltip = (trade: any): string => {
    if (!trade) return 'Нет данных';
    const time = this.newsAi.formatNewsTime(trade.closedAt);
    const dir = trade.direction === 'long' ? 'Лонг' : 'Шорт';
    const name = trade.security?.name || trade.security?.isIn || '';
    const qty = trade.quantity?.buy ?? trade.quantity?.sell ?? 0;
    const entry = this.formatMoney(trade.money?.entryPrice);
    const exit = this.formatMoney(trade.money?.exitPrice);
    const pnl = trade.result?.pnl || 0;
    const pnlStr = pnl > 0 ? `+${this.formatMoney(pnl)}` : this.formatMoney(pnl);
    return `${time} · ${dir} ${name} ×${qty}: ${entry} → ${exit} ₽ · ${pnlStr} ₽`;
  };

  public sortedNews = computed(() =>
    [...this.newsAi.newsData()]
      .filter((n: any) => n?.dateTime)
      .sort((a: any, b: any) => new Date(b.dateTime).getTime() - new Date(a.dateTime).getTime())
      .slice(0, 50)
  );

  private filterOptions(): NewsFilterOptions {
    const currentTicker = this.selectedSecurityId().split('@')[0];
    const securityInfo = this.market.securitiesCache().get(this.selectedSecurityId());
    let category = this.selectedNewsCategory();
    if (category === 'trades') category = 'all';
    return {
      category: category as NewsCategory | 'all',
      tickerOnly: this.showOnlyRelatedToTicker(),
      currentTicker,
      shortName: securityInfo?.shortName,
    };
  }

  public filteredNews = computed(() => this.newsFilter.filterForFeed(this.sortedNews(), this.filterOptions()));

  public newsCountByCategory = computed(() =>
    this.newsFilter.countByCategory(this.sortedNews().filter((n: any) => n.type === 5))
  );

  public positionsWithPnL = computed(() => {
    const ob = this.market.orderBookData();
    const restPositions = this.market.openPositionsRest();
    const cache = this.market.securitiesCache();

    const restMap = new Map<string, any>();
    for (const rp of restPositions) {
      if (rp?.securityId && Number(rp.quantity) > 0) restMap.set(rp.securityId, rp);
    }

    return this.market.positionsData().map(pos => {
      const lot = cache.get(pos.s)?.lot ?? 1;
      const rest = restMap.get(pos.s);

      let currentPrice = pos.p;
      let pnl = 0;

      if (pos.s === this.selectedSecurityId() && ob) {
        currentPrice = pos.d === 0 ? parseFloat(ob.bestBid) : parseFloat(ob.bestAsk);
        pnl = pos.d === 0
          ? (currentPrice - pos.p) * pos.v * lot
          : (pos.p - currentPrice) * pos.v * lot;
      } else if (rest) {
        currentPrice = Number(rest.price) / lot || pos.p;   // ← цена за лот → за штуку
        pnl = Number(rest.financialResult) || 0;            // ← серверный P&L в рублях
      }

      return { ...pos, currentPrice, pnl, lot };
    });
  });

  public tradeHistory = computed(() => {
    const seen = new Set<string>();
    const out: any[] = [];
    for (const t of this.market.fullTradeHistory()) {
      if (seen.has(t.positionId)) continue;
      seen.add(t.positionId);
      out.push(t);
    }
    return out;
  });

  private closedChartEvents = computed(() => {
    const ticker = this.selectedSecurityId().split('@')[0];
    const events: any[] = [];
    for (const t of this.tradeHistory()) {
      const isIn = t.security?.isIn || '';
      const name = t.security?.name || isIn;
      if (isIn !== ticker && name !== ticker) continue;

      const dir = t.direction === 'long' ? 0 : 1;
      const qty = t.quantity?.buy ?? t.quantity?.sell ?? 0;
      const entry = t.money?.entryPrice ?? 0;
      const exit = t.money?.exitPrice ?? 0;
      const pnl = t.result?.pnl ?? 0;

      // ВОЗВРАЩАЕМ МАРКЕР ОТКРЫТИЯ (type 7). 
      // t.openedAt — это корректная ISO-строка, которую рендерер отлично парсит.
      events.push({
        id: `open-${t.positionId}`,
        type: 7,
        securityId: this.selectedSecurityId(),
        message: `Открытие ${name} (${dir === 0 ? 'Лонг' : 'Шорт'} ×${qty}) по ${entry} ₽`,
        dateTime: t.openedAt,
        price: entry,
        d: dir, 
        v: qty,
      });

      events.push({
        id: `close-${t.positionId}`,
        type: 6,
        securityId: this.selectedSecurityId(),
        message: `Закрытие ${name}: ${entry} → ${exit} ₽, P&L ${pnl} ₽`,
        dateTime: t.closedAt,
        price: exit,
        d: dir, 
        v: qty,
        pi: entry, 
        po: exit, 
        pnLPrV: pnl,
      });
    }
    return events;
  });

  private openChartEvents = computed(() => {
    const ticker = this.selectedSecurityId().split('@')[0];
    return this.market.myTrades()
      .filter((t: any) => {
        const secId = String(t.s ?? '');
        const sn = String(t.sn ?? '');
        return secId.includes(ticker) || sn.includes(ticker);
      })
      .map((t: any) => ({
        id: `mytrade-${t.id}`,
        type: 7,
        securityId: t.s || this.selectedSecurityId(),
        message: `${t.d === 0 ? 'Покупка' : 'Продажа'} ${t.sn || ticker} ×${t.v} по ${t.p} ₽`,
        dateTime: this.toMoscowIso(t.t),
        price: t.p,
        d: t.d,
        v: t.v,
      }));
  });

  private getFilteredNewsForChart(): any[] {
    const cat = this.selectedNewsCategory();
    const trades = [...this.closedChartEvents(), ...this.openChartEvents()];

    if (cat === 'trades') {
      return trades;
    }

    const baseNews = this.newsFilter.filterForChart(
      this.newsAi.newsData(), this.selectedSecurityId(), this.filterOptions()
    );

    if (cat === 'all' || this.showOnlyRelatedToTicker()) {
      return [...baseNews, ...trades];
    }
    return baseNews;
  }

  public filteredInstruments = computed(() => {
    const query = this.instrumentSearchQuery().toLowerCase();
    const onlyFav = this.showOnlyFavorites();
    const favorites = this.auth.favorites();
    
    return Array.from(this.market.securitiesCache().values())
      .filter(inst => {
        if (onlyFav && !favorites.has(inst.securityId)) return false;
        if (!query) return true;
        const searchIn = `${inst.shortName} ${inst.fullName ?? ''} ${inst.securityId}`.toLowerCase();
        return searchIn.includes(query);
      })
      .sort((a, b) => (a.shortName ?? '').localeCompare(b.shortName ?? ''))
      .slice(0, 100);
  });

  private userTradeEvents = computed(() =>
    this.tradeHistory().map((t: any) => ({
      id: `trade-${t.positionId}`,
      type: 'user_trade',
      dateTime: t.closedAt,
      data: t,
      ticker: (t.security?.isIn || t.security?.name || '').toUpperCase(),
    }))
  );

  public tradesCount = computed(() => {
    const ticker = this.selectedSecurityId().split('@')[0].toUpperCase();
    const trades = this.userTradeEvents();
    return this.showOnlyRelatedToTicker()
      ? trades.filter(t => t.ticker === ticker).length
      : trades.length;
  });

  public combinedFeed = computed(() => {
    const cat = this.selectedNewsCategory();
    const ticker = this.selectedSecurityId().split('@')[0].toUpperCase();
    const tickerOnly = this.showOnlyRelatedToTicker();
    const trades = this.userTradeEvents();

    if (cat === 'trades') {
      const list = tickerOnly ? trades.filter(t => t.ticker === ticker) : trades;
      return [...list].sort((a, b) => new Date(b.dateTime).getTime() - new Date(a.dateTime).getTime());
    }

    const newsItems = this.filteredNews().map(n => ({ ...n, type: 'news', data: n }));

    if (cat === 'all') {
      if (tickerOnly) {
        const filteredNews = newsItems.filter(n => {
          const secId = (n.data.securityId || '').toUpperCase();
          const msg = (n.data.message || '').toUpperCase();
          return secId.includes(ticker) || msg.includes(ticker);
        });
        const filteredTrades = trades.filter(t => t.ticker === ticker);
        return [...filteredNews, ...filteredTrades]
          .sort((a, b) => new Date(b.dateTime).getTime() - new Date(a.dateTime).getTime());
      } else {
        return [...newsItems, ...trades]
          .sort((a, b) => new Date(b.dateTime).getTime() - new Date(a.dateTime).getTime());
      }
    }

    return newsItems;
  });

  public orderReserve = computed(() => {
    const orders = this.market.activeOrders();
    const marginRate = this.simMarginRate();
    return orders.reduce((sum, o: any) => {
      const price = Number(o.priceOrder) || 0;
      const volume = Number(o.volumeActive) || 0;
      return sum + (price * volume * marginRate);
    }, 0);
  });

  public totalMarginWithOrders = computed(() => this.totalMargin() + this.orderReserve());

  public simulatedDDUsage = computed(() => {
    const dep = this.auth.deposit();
    if (dep <= 0) return 0;
    const raw = Math.min((this.simulatedTotalMargin() / dep) * 100, 100);
    return Math.round(raw * 10) / 10;
  });

  public simulatedRiskColor = computed(() => {
    const usage = this.simulatedDDUsage();
    return usage < 50 ? 'safe' : usage < 80 ? 'warning' : 'danger';
  });

  public safetyBufferRub = computed(() => {
    const usedDD = Math.max(0, -this.totalFinRes());
    return Math.max(0, this.totalDrawdown() - usedDD);
  });

  public safetyBufferPercent = computed(() => {
    const dep = this.auth.deposit();
    return dep <= 0 ? 0 : (this.safetyBufferRub() / dep) * 100;
  });

  public maxLotsAffordable = computed(() => {
    const buffer = this.safetyBufferRub();
    const ob = this.market.orderBookData();
    const price = ob ? parseFloat(ob.bestAsk) : 0;
    const marginRate = this.simMarginRate();
    const marginPerLot = price * marginRate;
    return marginPerLot > 0 ? Math.floor(buffer / marginPerLot) : 0;
  });

  public actualMarginRatePercentDisplay = computed(() => {
    const percent = this.actualMarginRate() * 100;
    return Math.round(percent * 10) / 10;
  });

  public simMarginRatePercentDisplay = computed(() => {
    return Math.round(this.simMarginRate() * 10000) / 100;
  });

  public roundMarginRatePercent(value: number): number {
    return Math.round(value * 100) / 100;
  }

  public portfolioRisk = computed(() => {
    const positions = this.positionsWithPnL().filter(p => p.v > 0);
    const totalValue = positions.reduce((sum, p) => sum + (p.p * p.v), 0);
    const totalPnL = positions.reduce((sum, p) => sum + p.pnl, 0);
    const totalMargin = this.totalMargin();

    const byInstrument = new Map<string, {
      name: string;
      securityId: string;
      value: number;
      pnl: number;
      margin: number;
      volume: number;
      direction: number;
    }>();

    for (const pos of positions) {
      const key = pos.s || pos.sn;
      if (!byInstrument.has(key)) {
        byInstrument.set(key, {
          name: pos.sn || pos.s,
          securityId: pos.s,
          value: 0,
          pnl: 0,
          margin: 0,
          volume: 0,
          direction: pos.d,
        });
      }
      const item = byInstrument.get(key)!;
      item.value += pos.p * pos.v;
      item.pnl += pos.pnl;
      item.volume += pos.v;
      if (totalValue > 0) {
        item.margin = totalMargin * (item.value / totalValue);
      }
    }

    const instruments = Array.from(byInstrument.values())
      .map(inst => ({
        ...inst,
        share: totalValue > 0 ? (inst.value / totalValue) * 100 : 0,
        pnlPercent: inst.value > 0 ? (inst.pnl / inst.value) * 100 : 0,
      }))
      .sort((a, b) => b.value - a.value);

    return {
      instruments,
      totalValue,
      totalPnL,
      totalMargin,
      deposit: this.auth.deposit(),
      topLosers: [...instruments].filter(i => i.pnl < 0).sort((a, b) => a.pnl - b.pnl).slice(0, 3),
      topMargin: [...instruments].sort((a, b) => b.margin - a.margin).slice(0, 3),
    };
  });

  public tradeStats = computed(() => {
    const trades = this.market.fullTradeHistory();
    if (trades.length === 0) {
      return {
        totalTrades: 0, totalPnl: 0, totalCommission: 0, winRate: 0, avgPnl: 0,
        bestTrade: 0, worstTrade: 0, bestTradeData: null, worstTradeData: null,
        byInstrument: [], topWinners: [], topLosers: [],
      };
    }

    let totalPnl = 0;
    let totalCommission = 0;
    let winCount = 0;
    let bestTrade = -Infinity;
    let worstTrade = Infinity;
    let bestTradeData: any = null;
    let worstTradeData: any = null;

    const byInstrumentMap = new Map<string, {
      ticker: string; name: string; totalPnl: number; totalCommission: number;
      tradeCount: number; winCount: number; lossCount: number; avgPnl: number;
      winRate: number; bestTrade: number; worstTrade: number;
    }>();

    for (const trade of trades) {
      const pnl = trade.result?.pnl || 0;
      const commission = trade.commission?.total || 0;
      const ticker = trade.security?.isIn || 'Unknown';
      const name = trade.security?.name || ticker;

      totalPnl += pnl;
      totalCommission += commission;
      if (pnl > 0) winCount++;
      if (pnl > bestTrade) { bestTrade = pnl; bestTradeData = trade; }
      if (pnl < worstTrade) { worstTrade = pnl; worstTradeData = trade; }

      if (!byInstrumentMap.has(ticker)) {
        byInstrumentMap.set(ticker, {
          ticker, name, totalPnl: 0, totalCommission: 0, tradeCount: 0,
          winCount: 0, lossCount: 0, avgPnl: 0, winRate: 0, bestTrade: -Infinity, worstTrade: Infinity,
        });
      }

      const inst = byInstrumentMap.get(ticker)!;
      inst.totalPnl += pnl;
      inst.totalCommission += commission;
      inst.tradeCount++;
      if (pnl > 0) inst.winCount++; else inst.lossCount++;
      if (pnl > inst.bestTrade) inst.bestTrade = pnl;
      if (pnl < inst.worstTrade) inst.worstTrade = pnl;
    }

    const byInstrument = Array.from(byInstrumentMap.values()).map(inst => ({
      ...inst,
      avgPnl: inst.tradeCount > 0 ? inst.totalPnl / inst.tradeCount : 0,
      winRate: inst.tradeCount > 0 ? (inst.winCount / inst.tradeCount) * 100 : 0,
    })).sort((a, b) => b.totalPnl - a.totalPnl);

    return {
      totalTrades: trades.length,
      totalPnl,
      totalCommission,
      winRate: trades.length > 0 ? (winCount / trades.length) * 100 : 0,
      avgPnl: trades.length > 0 ? totalPnl / trades.length : 0,
      bestTrade: bestTrade === -Infinity ? 0 : bestTrade,
      worstTrade: worstTrade === Infinity ? 0 : worstTrade,
      bestTradeData,
      worstTradeData,
      byInstrument,
      topWinners: byInstrument.filter(i => i.totalPnl > 0).slice(0, 5),
      topLosers: byInstrument.filter(i => i.totalPnl < 0).sort((a, b) => a.totalPnl - b.totalPnl).slice(0, 3),
    };
  });

  ////////// Методы жизненного цикла и инициализации //////////
  async ngOnInit() {
    this.auth.loadFavorites();
    const restored = await this.auth.restoreSession();
    if (restored) {
      this.status.set('Сессия восстановлена. Загрузка данных...');
      this.email.set(this.auth.userEmail());
      await this.initializeAfterLogin();
    }
  }

  private async initializeAfterLogin() {
    await this.market.loadAllSecurities();
    await this.market.ensureSecurityInCache(this.selectedSecurityId());

    const emailToUse = this.auth.userEmail() || this.email();

    await this.market.connectFinrez(emailToUse);
    await this.market.connectPositions(emailToUse);
    await this.market.connectOrderBook(this.selectedSecurityId());
    await this.newsAi.connectNews();
    await this.market.connectTrade(emailToUse);
    await this.market.connectOrder(emailToUse);

    await this.market.loadCandlesHistory(this.selectedSecurityId(), this.selectedTimeFrame());
    await this.market.connectCandles(this.selectedSecurityId(), this.selectedTimeFrame());

    await this.market.loadTradeHistory(7);

    const rate = this.actualMarginRate();
    if (rate > 0 && rate < 1) {
      const rounded = Math.round(rate * 10000) / 10000;
      this.simMarginRate.set(rounded);
    }

    await this.loadMoexNews();
    this.startNewsAutoUpdate();
    this.startCandlesRefresh();
    this.market.startOpenPositionsPolling();

    this.status.set('Система работает');
  }

  ////////// Обработчики графика и Canvas //////////
  onCanvasMouseDown(event: MouseEvent) {
    const renderer = this.chartMode() === 'candles' ? this.chartRenderer : this.tickChartRenderer;
    if (renderer) renderer.setMousePressed(true);
  }

  onCanvasMouseUp(event: MouseEvent) {
    const renderer = this.chartMode() === 'candles' ? this.chartRenderer : this.tickChartRenderer;
    if (renderer) renderer.setMousePressed(false);
  }

  onCanvasMouseMove(event: MouseEvent) {
    const canvas = this.canvasRef()?.nativeElement;
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;

    const renderer = this.chartMode() === 'candles' ? this.chartRenderer : this.tickChartRenderer;
    if (renderer) {
      renderer.setMousePos(x, y);
      if (!event.buttons) renderer.setMousePressed(false);
    }

    canvas.style.cursor = (renderer && renderer.checkClick(x, y)) ? 'pointer' : 'default';

    if (this.chartMode() === 'candles' && this.chartRenderer) {
      this.hoveredNews.set(this.chartRenderer.checkHover(x, y));
    } else if (this.chartMode() === 'ticks' && this.tickChartRenderer) {
      this.hoveredNews.set(this.tickChartRenderer.checkHover(x, y));
    }
  }

  onCanvasMouseLeave() {
    this.hoveredNews.set(null);
    const canvas = this.canvasRef()?.nativeElement;
    if (canvas) canvas.style.cursor = 'default';
    
    const renderer = this.chartMode() === 'candles' ? this.chartRenderer : this.tickChartRenderer;
    if (renderer) {
      renderer.setMousePos(-1, -1);
      renderer.setMousePressed(false);
    }
  }

  onCanvasClick(event: MouseEvent) {
    const canvas = this.canvasRef()?.nativeElement;
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;

    const renderer = this.chartMode() === 'candles' ? this.chartRenderer : this.tickChartRenderer;
    if (!renderer) return;

    const clickedEvent = renderer.checkClick(x, y);
    if (clickedEvent?.url) {
      window.open(clickedEvent.url, '_blank', 'noopener,noreferrer');
    }
  }

  ////////// UI действия и обработчики //////////
  public toggleCollapse(section: string) {
    this.collapsedSections.update(s => ({ ...s, [section]: !s[section] }));
  }

  public scrollTo(elementId: string) {
    document.getElementById(elementId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  public selectInstrument(securityId: string) {
    this.changeSecurity(securityId);
    this.showInstrumentSelector.set(false);
    this.instrumentSearchQuery.set('');
  }

    public navigateToInstrument(ticker: string) {
    const upper = ticker.toUpperCase();
    const cache = this.market.securitiesCache();
    let secId: string | null = null;

    for (const [key, val] of cache.entries()) {
      if (key.toUpperCase() === upper || val.shortName?.toUpperCase() === upper) {
        secId = key;
        break;
      }
    }
    if (!secId) {
      for (const key of cache.keys()) {
        if (key.startsWith(upper + '@')) { secId = key; break; }
      }
    }
    if (!secId) return;

    if (this.chartMode() !== 'candles') {
      this.tickChartRenderer?.stop();
      this.tickChartRenderer = undefined;
      this.chartMode.set('candles');
    }

    this.changeSecurity(secId);
    setTimeout(() => this.scrollTo('chart-panel-section'), 150);
  }

  public getCategoryLabel(cat: NewsCategory | string): string {
    return CATEGORY_LABELS[cat as NewsCategory] ?? '📰 Прочее';
  }

  public getCategoryClass(cat: NewsCategory | string): string {
    const classes: Record<string, string> = {
      exchange: 'cat-exchange', issuer: 'cat-issuer', market: 'cat-market', other: 'cat-other',
    };
    return classes[cat as string] ?? 'cat-other';
  }

  public getBoardName(board: number): string {
    const names: Record<number, string> = { 0: 'Акции', 1: 'Фьючерсы', 2: 'Валюта' };
    return names[board] ?? `Борд ${board}`;
  }

  async toggleChartMode() {
    const newMode = this.chartMode() === 'candles' ? 'ticks' : 'candles';

    if (newMode === 'ticks') {
      this.chartRenderer?.stop();
      this.chartRenderer = undefined;
    } else {
      this.tickChartRenderer?.stop();
      this.tickChartRenderer = undefined;
    }

    this.chartMode.set(newMode);
    this.hoveredNews.set(null);

    if (newMode === 'ticks') {
      await this.market.disconnectCandles();
      await this.market.connectTick(this.selectedSecurityId());
    } else {
      this.market.disconnectTick();
      await this.market.loadCandlesHistory(this.selectedSecurityId(), this.selectedTimeFrame());
      await this.market.connectCandles(this.selectedSecurityId(), this.selectedTimeFrame());
    }
  }

  async changeSecurity(newSecId: string | undefined | null) {
    if (!newSecId || newSecId === 'undefined' || this.selectedSecurityId() === newSecId) return;

    this.market.orderBookData.set(null);
    this.market.candles.set([]);
    this.market.tickData.set([]);
    this.hoveredNews.set(null);

    if (this.chartMode() === 'candles') {
      await this.market.disconnectCandles();
    } else {
      await this.market.disconnectTick();
    }

    this.selectedSecurityId.set(newSecId);
    await this.market.connectOrderBook(newSecId);
    await this.market.connectTrade(this.auth.userEmail() || this.email());

    if (this.chartMode() === 'candles') {
      await this.market.loadCandlesHistory(newSecId, this.selectedTimeFrame());
      await this.market.connectCandles(newSecId, this.selectedTimeFrame());
    } else {
      await this.market.connectTick(newSecId);
    }
  }

  async changeTimeFrame(newTf: string) {
    if (!newTf || this.selectedTimeFrame() === newTf) return;

    if (this.chartMode() === 'ticks') {
      this.chartMode.set('candles');
      this.tickChartRenderer?.stop();
      this.tickChartRenderer = undefined;
      await this.market.disconnectTick();
    }

    this.selectedTimeFrame.set(newTf);
    this.market.candles.set([]);
    this.hoveredNews.set(null);

    await this.market.loadCandlesHistory(this.selectedSecurityId(), newTf);
    await this.market.connectCandles(this.selectedSecurityId(), newTf);
  }

  async loadMoexNews() {
    this.status.set('Загрузка новостей MOEX...');
    await this.newsAi.fetchMoexNews();
    this.status.set('Система работает');
  }

  async handleLogin(event: SubmitEvent) {
    event.preventDefault();
    this.loading.set(true);
    this.status.set('Отправляем запрос...');
    try {
      await this.auth.login(this.email(), this.password());
      this.status.set('Авторизация успешна. Загрузка данных...');
      this.password.set('');
      await this.initializeAfterLogin();
    } catch (error) {
      this.status.set(error instanceof Error ? error.message : 'Неизвестная ошибка');
    } finally {
      this.loading.set(false);
    }
  }

  logout() {
    this.auth.stopRefreshTimer();
    this.market.stopOpenPositionsPolling();
    this.market.disconnectAll();
    this.newsAi.disconnectAll();
    this.auth.isLoggedIn.set(false);
    this.auth.userEmail.set('');
    this.email.set('');
    this.status.set('Ожидание входа');
    
    this.stopNewsAutoUpdate();
    this.stopCandlesRefresh();
    this.auth.clearTokens();
  }

  private startNewsAutoUpdate() {
    this.stopNewsAutoUpdate();
    this.newsUpdateTimer = setInterval(() => {
      this.newsAi.fetchMoexNews();
    }, 3 * 60 * 1000);
  }

  private stopNewsAutoUpdate() {
    if (this.newsUpdateTimer) {
      clearInterval(this.newsUpdateTimer);
      this.newsUpdateTimer = undefined;
    }
  }

  private startCandlesRefresh() {
    this.stopCandlesRefresh();
    this.candlesRefreshTimer = setInterval(() => {
      if (this.chartMode() === 'candles') {
        this.market.loadCandlesHistory(this.selectedSecurityId(), this.selectedTimeFrame());
      }
    }, 3 * 60 * 1000);
  }

  private stopCandlesRefresh() {
    if (this.candlesRefreshTimer) {
      clearInterval(this.candlesRefreshTimer);
      this.candlesRefreshTimer = undefined;
    }
  }

  ////////// Очистка //////////
  ngOnDestroy() {
    this.chartRenderer?.stop();
    this.market.stopOpenPositionsPolling();
    this.tickChartRenderer?.stop();
    this.market.disconnectAll();
    this.newsAi.disconnectAll();
    this.auth.stopRefreshTimer();
    this.stopNewsAutoUpdate();
    this.stopCandlesRefresh();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
    }
  }
}