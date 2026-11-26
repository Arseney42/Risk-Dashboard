const EXCHANGE_KEYWORDS = [
  'аукцион', 'репо', 'цк', 'клиринг', 'расчеты', 'расчёт', 'увфк', 'уфк',
  'депозит', 'ликвидность', 'ставка', 'ключевая', 'оферта', 'погашение',
  'облигации федерального', 'офз', 'гособлигац', 'мин фин',
];
const ISSUER_KEYWORDS = [
  'допуск ценных бумаг', 'допуск к торгам', 'делистинг', 'листинг',
  'дивиденд', 'совет директор', 'отчетност', 'финансовый результат',
  'выпуск акций', 'допэмиссия', 'сплит', 'консолидация', 'номинал',
  'корпоративное событ', 'реестр акционер', 'закрытие реестра',
];
const MARKET_KEYWORDS = [
  'торги', 'торговая сессия', 'приостановк', 'возобновлен',
  'режим торгов', 'индекс', 'moex', 'биржа', 'объем торгов',
  'ликвидност', 'волатильност', 'механизм', 'ограничение',
  'верхний ценовой диапазон', 'нижний ценовой', 'диапазон цен',
];

export type NewsCategory = 'exchange' | 'issuer' | 'market' | 'other';

export const CATEGORY_LABELS: Record<NewsCategory, string> = {
  exchange: '🏛️ Биржа',
  issuer: '🏢 Эмитенты',
  market: '📊 Рынок',
  other: '📰 Прочее',
};

export class NewsClassifier {
  static classify(title: string): NewsCategory {
    const lower = title.toLowerCase();
    let exchangeScore = 0;
    let issuerScore = 0;
    let marketScore = 0;

    for (const kw of EXCHANGE_KEYWORDS) {
      if (lower.includes(kw)) exchangeScore += kw.length;
    }
    for (const kw of ISSUER_KEYWORDS) {
      if (lower.includes(kw)) issuerScore += kw.length;
    }
    for (const kw of MARKET_KEYWORDS) {
      if (lower.includes(kw)) marketScore += kw.length;
    }

    const scores: { cat: NewsCategory; score: number }[] = [
      { cat: 'exchange', score: exchangeScore },
      { cat: 'issuer', score: issuerScore },
      { cat: 'market', score: marketScore },
    ];
    scores.sort((a, b) => b.score - a.score);
    if (scores[0].score === 0) return 'other';
    return scores[0].cat;
  }

  static isRelatedToTicker(title: string, ticker: string, shortName?: string): boolean {
    const lower = title.toLowerCase();
    const tickerLower = ticker.split('@')[0].toLowerCase();
    if (lower.includes(tickerLower)) return true;
    if (shortName && lower.includes(shortName.toLowerCase())) return true;
    return false;
  }
}