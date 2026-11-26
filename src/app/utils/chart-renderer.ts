import { Candle } from '../models/api.models';
import { BaseChartRenderer } from './base-chart-renderer';

export class ChartRenderer extends BaseChartRenderer {
  constructor(
    canvasEl: HTMLCanvasElement,
    private getCandles: () => Candle[],
    private getNews: () => any[],
    private hoveredGetter: () => any[] | null,
    private getTimeFrame: () => string,
    private getDecimals: () => number
  ) {
    super(canvasEl);
  }

  protected getHovered(): any[] | null {
    return this.hoveredGetter();
  }

  protected draw(): void {
    const rect = this.canvasEl.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const newW = Math.round(rect.width * dpr);
    const newH = Math.round(rect.height * dpr);
    if (this.canvasEl.width !== newW || this.canvasEl.height !== newH) {
      this.canvasEl.width = newW;
      this.canvasEl.height = newH;
    }

    const ctx = this.canvasEl.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvasEl.width, this.canvasEl.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const width = rect.width;
    const height = rect.height;
    const candles = this.getCandles();
    this.markerPositions = [];

    if (candles.length < 2) {
      ctx.fillStyle = '#888'; ctx.font = '14px monospace';
      ctx.fillText('Ожидание свечей...', 20, height / 2);
      this.drawTooltip(ctx, width, null);
      return;
    }

    const padL = 64, padR = 12, padT = 16, padB = 28;
    const chartW = width - padL - padR;
    const chartH = height - padT - padB;
    const tfSec = Number(this.getTimeFrame());
    const decimals = this.getDecimals();

    const maxBars = Math.max(2, Math.floor(chartW / 7));
    const real = candles.slice(-maxBars);

    const lastT = real[real.length - 1].t;
    const nowSec = Math.floor(Date.now() / 1000);
    const gapBars = Math.ceil((nowSec - lastT) / tfSec);
    const padBars = (gapBars > 0 && gapBars <= 4) ? gapBars : 0;

    const slots: { t: number; c: Candle | null }[] = [
      ...real.map(c => ({ t: c.t, c })),
      ...Array.from({ length: padBars }, (_, i) => ({ t: lastT + (i + 1) * tfSec, c: null })),
    ];
    while (slots.length > maxBars) slots.shift();

    const lastReal = real[real.length - 1];
    const slot = chartW / slots.length;

    let min = Infinity, max = -Infinity;
    for (const s of slots) {
      if (!s.c) continue;
      if (s.c.l < min) min = s.c.l;
      if (s.c.h > max) max = s.c.h;
    }
    const pad = (max - min) * 0.05 || 1;
    min -= pad; max += pad;

    const getX = (i: number) => padL + (i + 0.5) * slot;
    const getY = (p: number) => padT + (1 - (p - min) / (max - min)) * chartH;

    ctx.font = '11px monospace';
    for (let i = 0; i <= 4; i++) {
      const price = min + ((max - min) / 4) * i;
      const y = getY(price);
      ctx.strokeStyle = '#2a2a2a'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(width - padR, y); ctx.stroke();
      ctx.fillStyle = '#888'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      ctx.fillText(price.toFixed(decimals), padL - 8, y);
    }

    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    const labelStep = Math.max(1, Math.floor(slots.length / 7));
    const rangeSec = slots[slots.length - 1].t - slots[0].t;
    const showDate = rangeSec > 2 * 86400;

    for (let i = 0; i < slots.length; i += labelStep) {
      const x = getX(i);
      const d = new Date(slots[i].t * 1000);
      const timeStr = d.toLocaleString('ru-RU', {
        ...(showDate ? { day: '2-digit', month: '2-digit' } : {}),
        ...(tfSec < 86400 ? { hour: '2-digit', minute: '2-digit' } : {}),
        timeZone: 'Europe/Moscow',
      });
      ctx.strokeStyle = '#222';
      ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, height - padB); ctx.stroke();
      ctx.fillStyle = '#888';
      ctx.fillText(timeStr, x, height - padB + 8);
    }

    const barW = Math.max(1.5, slot * 0.6);
    for (let i = 0; i < slots.length; i++) {
      const c = slots[i].c;
      if (!c) continue;
      const x = getX(i);
      const color = c.c >= c.o ? '#4caf50' : '#f44336';
      ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, getY(c.h)); ctx.lineTo(x, getY(c.l)); ctx.stroke();
      const yO = getY(c.o), yC = getY(c.c);
      ctx.fillRect(x - barW / 2, Math.min(yO, yC), barW, Math.max(1, Math.abs(yO - yC)));
    }

    const newsBySlot = new Map<number, any[]>();
    for (const event of this.getNews()) {
      let eventTs = NaN;
      
      if (event.type === 6 || event.type === 7) {
        // 1. Если это число (секунды из MyTrade)
        if (typeof event.dateTime === 'number' && event.dateTime < 1e12) {
          eventTs = event.dateTime * 1000;
        } 
        // 2. Если это число (миллисекунды)
        else if (typeof event.dateTime === 'number') {
          eventTs = event.dateTime;
        } 
        // 3. Пробуем стандартный парсинг строки
        else {
          eventTs = new Date(event.dateTime).getTime();
        }
        
        // 4. Фолбэк на wall-clock, если стандартный парсинг дал NaN
        if (!Number.isFinite(eventTs)) {
          eventTs = this.toWallClockEpoch(event.dateTime);
        }
      } else {
        // Для новостей хаба используем wall-clock
        eventTs = this.toWallClockEpoch(event.dateTime);
        if (!Number.isFinite(eventTs)) {
          eventTs = new Date(event.dateTime).getTime();
        }
      }

      if (!Number.isFinite(eventTs)) continue;
      
      const idx = slots.findIndex(s => eventTs >= s.t * 1000 && eventTs < (s.t + tfSec) * 1000);
      if (idx < 0) continue;
      if (!newsBySlot.has(idx)) newsBySlot.set(idx, []);
      newsBySlot.get(idx)!.push(event);
    }

    for (const [idx, events] of newsBySlot.entries()) {
      const x = getX(idx);
      const firstEvent = events[0];
      const ref = slots[idx].c ?? lastReal;

      if (firstEvent.type === 5) {
        const y = getY(ref.h) - 12;
        ctx.fillStyle = '#9e9e9e';
        ctx.fillRect(x - 5, y - 9, 10, 10);
        this.markerPositions.push({ x, y: y + 5, events });
      }
      else if (firstEvent.type === 6) {
        const price = firstEvent.price ?? ref.h;
        const yClose = getY(Math.min(Math.max(price, min), max));
        ctx.fillStyle = '#ab47bc';
        ctx.beginPath();
        ctx.moveTo(x, yClose - 7); ctx.lineTo(x + 7, yClose);
        ctx.lineTo(x, yClose + 7); ctx.lineTo(x - 7, yClose);
        ctx.closePath(); ctx.fill();
        this.markerPositions.push({ x, y: yClose, events });
      }
      else if (firstEvent.type === 7) {
        const price = firstEvent.price ?? ref.h;
        const yOpen = getY(Math.min(Math.max(price, min), max));
        ctx.fillStyle = '#29b6f6';
        ctx.beginPath();
        ctx.arc(x, yOpen, 5, 0, Math.PI * 2);
        ctx.fill();
        this.markerPositions.push({ x, y: yOpen, events });
      }
      else if (firstEvent.type === 0 || firstEvent.type === 'OrderExecuted') {
        const y = getY(ref.h) - 12;
        ctx.fillStyle = '#4caf50';
        ctx.beginPath(); ctx.moveTo(x, y + 9); ctx.lineTo(x - 5, y); ctx.lineTo(x + 5, y); ctx.closePath(); ctx.fill();
        this.markerPositions.push({ x, y: y + 5, events });
      }
      else {
        const y = getY(ref.h) - 12;
        ctx.fillStyle = '#ff9800';
        ctx.beginPath(); ctx.moveTo(x, y + 9); ctx.lineTo(x - 5, y); ctx.lineTo(x + 5, y); ctx.closePath(); ctx.fill();
        this.markerPositions.push({ x, y: y + 5, events });
      }
    }

    this.drawTooltip(ctx, width, this.getHovered());

    // Кроссхейр
    this.drawCrosshair(
      ctx, width, height, padL, padR, padT, padB,
      (mx) => {
        const idx = Math.floor((mx - padL) / slot);
        if (idx >= 0 && idx < slots.length) {
          const s = slots[idx];
          if (s.c) {
            const d = new Date(s.c.t * 1000);
            const timeStr = d.toLocaleString('ru-RU', { 
              day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', 
              timeZone: 'Europe/Moscow' 
            });
            return { label: timeStr, price: s.c.c };
          }
        }
        return null;
      },
      (p) => p.toFixed(decimals)
    );

    this.drawOHLCVTooltip(
      ctx, width, padL, padR, padT,
      (mx) => {
        const idx = Math.floor((mx - padL) / slot);
        if (idx >= 0 && idx < slots.length) {
          const s = slots[idx];
          if (s.c) {
            const fmt = (n: number) => n.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
            const details = `Откр: ${fmt(s.c.o)}  Макс: ${fmt(s.c.h)}  Мин: ${fmt(s.c.l)}  Закр: ${fmt(s.c.c)}  Объём: ${s.c.v.toLocaleString('ru-RU')}`;
            return { details };
          }
        }
        return null;
      }
    );
  }
}