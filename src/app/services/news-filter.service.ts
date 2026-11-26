import { Injectable } from '@angular/core';
import { NewsCategory, NewsClassifier } from '../utils/news-classifier';

export interface NewsFilterOptions {
  category: NewsCategory | 'all';
  tickerOnly: boolean;
  currentTicker: string;
  shortName?: string;
}

@Injectable({ providedIn: 'root' })
export class NewsFilterService {
  private matches(n: any, opts: NewsFilterOptions): boolean {
    if (n.type !== 5) return true;
    if (opts.category !== 'all' && n.category !== opts.category) return false;
    if (opts.tickerOnly) {
      return NewsClassifier.isRelatedToTicker(n.message || '', opts.currentTicker, opts.shortName);
    }
    return true;
  }

  public filterForFeed(all: any[], opts: NewsFilterOptions): any[] {
    return all.filter(n => this.matches(n, opts));
  }

  public filterForChart(newsData: any[], securityId: string, opts: NewsFilterOptions): any[] {
    return newsData
      .filter(n => n.securityId === securityId || n.type === 5)
      .filter(n => this.matches(n, opts));
  }

  public countByCategory(moexNews: any[]) {
    return {
      all: moexNews.length,
      exchange: moexNews.filter((n: any) => n.category === 'exchange').length,
      issuer: moexNews.filter((n: any) => n.category === 'issuer').length,
      market: moexNews.filter((n: any) => n.category === 'market').length,
      other: moexNews.filter((n: any) => n.category === 'other' || !n.category).length,
    };
  }
}