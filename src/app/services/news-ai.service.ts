import { Injectable, signal } from '@angular/core';
import { HubConnection } from '@microsoft/signalr';
import { NewsClassifier, NewsCategory } from '../utils/news-classifier';
import { AuthService } from './auth.service';
import { BaseHubService } from './base-hub.service';

@Injectable({ providedIn: 'root' })
export class NewsAiService extends BaseHubService {
  public newsData = signal<any[]>([]);
  private hubNews?: HubConnection;

  constructor(auth: AuthService) { super(auth); }

  async connectNews() {
    this.manualDisconnect = false;
    const oldHub = this.hubNews;
    this.hubNews = undefined;
    await this.stopHub(oldHub);

    const connection = this.buildConnection('https://api-cassandra.lite-invest.com/hubs/news');
    this.hubNews = connection;
    const isCurrent = () => this.hubNews === connection;

    connection.on('Feed', (data: any) => {
      const events = Array.isArray(data) ? data : [data];
      this.newsData.set([...this.newsData(), ...events].slice(-50));
    });
    this.attachLifecycle(connection, 'News', isCurrent, () => this.connectNews());

    try {
      await connection.start();
      this.reconnectAttempts.delete('News');
      this.connectionState.set('online');
    } catch (error) {
      this.scheduleReconnect('News', isCurrent, () => this.connectNews());
      throw error;
    }
  }

  async fetchMoexNews(): Promise<void> {
    const url = 'https://iss.moex.com/iss/sitenews.json?lang=ru&start=0&limit=50';

    try {
      console.log('[MOEX] Запрос официальных новостей...');
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      const raw = await response.json();
      if (!raw.sitenews || !raw.sitenews.columns || !raw.sitenews.data) {
        throw new Error('Неожиданный формат ответа от MOEX ISS');
      }

      const columns = raw.sitenews.columns;
      const newsItems = raw.sitenews.data.map((row: any[]) => {
        const obj: any = {};
        columns.forEach((col: string, idx: number) => { obj[col] = row[idx]; });
        return obj;
      });

      const formattedNews = newsItems.map((item: any) => {
        const rawDate = item.published_at || item.modified_at || null;
        let finalDate: string;
        if (rawDate) {
          const normalized = String(rawDate).trim().replace(' ', 'T') + '+03:00';
          const parsed = new Date(normalized);
          finalDate = isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
        } else {
          finalDate = new Date().toISOString();
        }

        let rawUrl = item.url || item.link || item.href;
        if (!rawUrl && item.id) rawUrl = `/n${item.id}`;
        const finalUrl = rawUrl && rawUrl.trim() !== ''
          ? (rawUrl.startsWith('http') ? rawUrl : `https://www.moex.com${rawUrl}`)
          : 'https://www.moex.com/ru/news';

        const category = NewsClassifier.classify(item.title || '');

        return {
          id: item.id ? `moex-${item.id}` : `moex-${Date.now()}-${Math.random()}`,
          type: 5,
          securityId: 'MOEX-NEWS',
          message: item.title || 'Новость Мосбиржи',
          description: '',
          dateTime: finalDate,
          url: finalUrl,
          quantity: 0,
          aiSentiment: 0,
          category,
        };
      });

      const terminalEvents = this.newsData().filter((n: any) => n.type !== 5);
      this.newsData.set([...formattedNews, ...terminalEvents]);
      console.log(`[MOEX] ✅ Загружено ${formattedNews.length} новостей`);

    } catch (error) {
      console.warn('[MOEX] Ошибка загрузки, включаю демо-данные.', error);
      this.loadContextualMockNews();
    }
  }

  // Заглушка для демонстрации работы с новостями
  private loadContextualMockNews() {
    const now = Date.now();
    const contextualMocks = [
      {
        id: 'mock-1', type: 5, securityId: 'MOEX-NEWS',
        message: 'Мосбиржа изменила параметры торгов акциями первого эшелона',
        description: '', dateTime: new Date(now - 3600000).toISOString(),
        url: 'https://www.moex.com/ru/news', quantity: 0, aiSentiment: 0.6,
        category: 'market' as NewsCategory,
      },
      {
        id: 'mock-2', type: 5, securityId: 'MOEX-NEWS',
        message: 'Сбербанк объявил дивиденды за 3 квартал',
        description: '', dateTime: new Date(now - 7200000).toISOString(),
        url: 'https://www.moex.com/n106000', quantity: 0, aiSentiment: 0.8,
        category: 'issuer' as NewsCategory,
      },
      {
        id: 'mock-3', type: 5, securityId: 'MOEX-NEWS',
        message: '24 ноября состоится депозитный аукцион',
        description: '', dateTime: new Date(now - 86400000).toISOString(),
        url: 'https://www.moex.com/n106267', quantity: 0, aiSentiment: 0.1,
        category: 'exchange' as NewsCategory,
      },
    ];
    const terminalEvents = this.newsData().filter((n: any) => n.type !== 5);
    this.newsData.set([...contextualMocks, ...terminalEvents]);
  }

  // Заглушка
  async analyzeSentimentWithAI(_newsText: string): Promise<number> {
    return new Promise(resolve => {
      setTimeout(() => resolve((Math.random() * 2) - 1), 500);
    });
  }

  public formatNewsTime(dateTime: string): string {
    if (!dateTime) return '—';
    const d = new Date(dateTime);
    if (isNaN(d.getTime())) return dateTime;
    return d.toLocaleString('ru-RU', {
      day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
      timeZone: 'Europe/Moscow',
    });
  }

  public getNewsTypeName(type: number | string): string {
    const t = typeof type === 'string' ? this.parseNewsTypeString(type) : type;
    const names: Record<number, string> = {
      0: 'Исполнение заявки', 1: 'Сигнальный уровень', 2: 'Скрытый объём',
      3: 'Крупные заявки', 4: 'Исполнение крупных', 5: '📰 Новость MOEX'
    };
    return names[t] ?? `Тип ${type}`;
  }

  public getNewsTypeClass(type: number | string): string {
    const t = typeof type === 'string' ? this.parseNewsTypeString(type) : type;
    const classes: Record<number, string> = {
      0: 'news-type-exec', 1: 'news-type-signal', 2: 'news-type-hidden',
      3: 'news-type-large', 4: 'news-type-large-exec', 5: 'news-type-moex'
    };
    return classes[t] ?? 'news-type-default';
  }

  private parseNewsTypeString(type: string): number {
    const map: Record<string, number> = {
      'OrderExecuted': 0, 'SignalLevelReached': 1, 'HiddenVolumeDetected': 2,
      'LargeVolumeOrdersDetected': 3, 'LargeVolumeOrdersExecuted': 4,
    };
    return map[type] ?? 0;
  }

  public async disconnectAll() {
    this.manualDisconnect = true;
    this.clearReconnectState();
    const oldHub = this.hubNews;
    this.hubNews = undefined;
    await this.stopHub(oldHub);
    this.connectionState.set('online');
  }

  public disconnect() {
    return this.disconnectAll();
  }
}