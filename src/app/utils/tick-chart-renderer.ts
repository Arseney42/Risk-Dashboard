import { BaseChartRenderer } from './base-chart-renderer';

export class TickChartRenderer extends BaseChartRenderer {
  constructor(
    canvasEl: HTMLCanvasElement,
    private getTickData: () => { t: number; p: number }[],
    private getNews: () => any[],
    private hoveredGetter: () => any[] | null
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
    const ticks = this.getTickData();
    this.markerPositions = [];

    if (ticks.length < 2) {
      ctx.fillStyle = '#888'; ctx.font = '14px monospace';
      ctx.fillText('Ожидание данных...', 20, height / 2);
      this.drawTooltip(ctx, width, null);
      return;
    }

    const padL = 64, padR = 12, padT = 16, padB = 28;
    const chartW = width - padL - padR;

    const visible = ticks.slice(-250);
    const minPrice = Math.min(...visible.map(t => t.p));
    const maxPrice = Math.max(...visible.map(t => t.p));
    const priceRange = maxPrice - minPrice || 1;
    const pad = priceRange * 0.05 || 1;
    const yMin = minPrice - pad;
    const yMax = maxPrice + pad;

    const getX = (i: number) => padL + (i / (visible.length - 1)) * chartW;
    const getY = (p: number) => padT + (1 - (p - yMin) / (yMax - yMin)) * (height - padT - padB);

    ctx.font = '11px monospace';
    for (let i = 0; i <= 4; i++) {
      const price = yMin + ((yMax - yMin) / 4) * i;
      const y = getY(price);
      ctx.strokeStyle = '#2a2a2a'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(width - padR, y); ctx.stroke();
      ctx.fillStyle = '#888'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      ctx.fillText(price.toFixed(2), padL - 8, y);
    }

    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    const timeIndices = [0, Math.floor(visible.length / 2), visible.length - 1];
    for (const i of timeIndices) {
      const x = getX(i);
      const d = new Date(visible[i].t);
      const timeStr = d.toLocaleTimeString('ru-RU', {
        hour: '2-digit', minute: '2-digit', second: '2-digit',
        timeZone: 'UTC',
      });
      ctx.strokeStyle = '#222';
      ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, height - padB); ctx.stroke();
      ctx.fillStyle = '#888';
      ctx.fillText(timeStr, x, height - padB + 8);
    }

    ctx.strokeStyle = '#2196f3'; ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < visible.length; i++) {
      const x = getX(i);
      const y = getY(visible[i].p);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    const newsByTick = new Map<number, any[]>();
    const MSK_OFFSET = 3 * 3600 * 1000;
    for (const event of this.getNews()) {
      const isClosed = event.type === 6 || event.type === 7;
      let eventTime = NaN;

      if (isClosed) {
        if (typeof event.dateTime === 'number' && event.dateTime < 1e12) {
          eventTime = event.dateTime * 1000;
        } else if (typeof event.dateTime === 'number') {
          eventTime = event.dateTime;
        } else {
          eventTime = new Date(event.dateTime).getTime();
        }
        if (!Number.isFinite(eventTime)) {
          eventTime = this.toWallClockEpoch(event.dateTime);
        }
      } else {
        eventTime = this.toWallClockEpoch(event.dateTime);
        if (!Number.isFinite(eventTime)) {
          eventTime = new Date(event.dateTime).getTime();
        }
        eventTime += MSK_OFFSET;
      }

      if (!Number.isFinite(eventTime)) continue;
      
      let closestIdx = 0, minDiff = Infinity;
      for (let i = 0; i < visible.length; i++) {
        const diff = Math.abs(visible[i].t - eventTime);
        if (diff < minDiff) { minDiff = diff; closestIdx = i; }
      }
      const tickGap = visible.length > 1 ? (visible[1].t - visible[0].t) : 5000;
      if (minDiff < tickGap * 2 || minDiff < 5000) {
        if (!newsByTick.has(closestIdx)) newsByTick.set(closestIdx, []);
        newsByTick.get(closestIdx)!.push(event);
      }
    }

    for (const [idx, events] of newsByTick.entries()) {
      const x = getX(idx);
      const firstEvent = events[0];

      if (firstEvent.type === 5) {
        const y = getY(visible[idx].p) - 15;
        ctx.fillStyle = '#9e9e9e';
        ctx.fillRect(x - 5, y - 9, 10, 10);
        this.markerPositions.push({ x, y: y + 5, events });
      } 
      else if (firstEvent.type === 6) {
        const price = firstEvent.price ?? visible[idx].p;
        const yClose = getY(Math.min(Math.max(price, yMin), yMax));
        ctx.fillStyle = '#ab47bc';
        ctx.beginPath();
        ctx.moveTo(x, yClose - 7); ctx.lineTo(x + 7, yClose);
        ctx.lineTo(x, yClose + 7); ctx.lineTo(x - 7, yClose);
        ctx.closePath(); ctx.fill();
        this.markerPositions.push({ x, y: yClose, events });
      }
      else if (firstEvent.type === 7) {
        const price = firstEvent.price ?? visible[idx].p;
        const yOpen = getY(Math.min(Math.max(price, yMin), yMax));
        ctx.fillStyle = '#29b6f6';
        ctx.beginPath();
        ctx.arc(x, yOpen, 5, 0, Math.PI * 2);
        ctx.fill();
        this.markerPositions.push({ x, y: yOpen, events });
      }
      else if (firstEvent.type === 0 || firstEvent.type === 'OrderExecuted') {
        const y = getY(visible[idx].p) - 15;
        ctx.fillStyle = '#4caf50';
        ctx.beginPath(); ctx.moveTo(x, y - 5); ctx.lineTo(x - 6, y - 15); ctx.lineTo(x + 6, y - 15); ctx.closePath(); ctx.fill();
        this.markerPositions.push({ x, y: y - 10, events });
      } 
      else {
        const y = getY(visible[idx].p) - 15;
        ctx.fillStyle = '#ff9800';
        ctx.beginPath(); ctx.moveTo(x, y - 5); ctx.lineTo(x - 6, y - 15); ctx.lineTo(x + 6, y - 15); ctx.closePath(); ctx.fill();
        this.markerPositions.push({ x, y: y - 10, events });
      }
    }

    this.drawTooltip(ctx, width, this.getHovered());

    this.drawCrosshair(
      ctx, width, height, padL, padR, padT, padB,
      (mx) => {
        const idx = Math.round(((mx - padL) / chartW) * (visible.length - 1));
        if (idx >= 0 && idx < visible.length) {
          const t = visible[idx];
          const d = new Date(t.t);
          const timeStr = d.toLocaleTimeString('ru-RU', { 
            hour: '2-digit', minute: '2-digit', second: '2-digit', 
            timeZone: 'UTC' 
          });
          return { label: timeStr, price: t.p };
        }
        return null;
      },
      (p) => p.toFixed(2)
    );

    this.drawOHLCVTooltip(
      ctx, width, padL, padR, padT,
      (mx) => {
        const idx = Math.round(((mx - padL) / chartW) * (visible.length - 1));
        if (idx >= 0 && idx < visible.length) {
          const t = visible[idx];
          const details = `Цена: ${t.p.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
          return { details };
        }
        return null;
      }
    );
  }
}