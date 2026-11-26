export abstract class BaseChartRenderer {
  protected animationFrameId?: number;
  protected running = false;
  public markerPositions: { x: number; y: number; events: any[] }[] = [];
  protected tooltipLines: { event: any; x: number; y: number; w: number; h: number }[] = [];
  protected mousePos: { x: number; y: number } | null = null;
  protected mousePressed = false;

  constructor(protected canvasEl: HTMLCanvasElement) {}

  public start(): void {
    if (this.running) return;
    this.running = true;
    const loop = () => {
      if (!this.running) return;
      this.draw();
      this.animationFrameId = requestAnimationFrame(loop);
    };
    this.animationFrameId = requestAnimationFrame(loop);
    this.draw();
  }

  public stop(): void {
    this.running = false;
    if (this.animationFrameId) cancelAnimationFrame(this.animationFrameId);
    this.animationFrameId = undefined;
    const ctx = this.canvasEl.getContext('2d');
    if (ctx) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, this.canvasEl.width, this.canvasEl.height);
    }
  }

  public setMousePos(x: number, y: number): void {
    this.mousePos = { x, y };
  }

  protected toWallClockEpoch(s: string): number {
    const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})/.exec(s || '');
    if (!m) return NaN;
    return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  }

  protected formatEventTime(s: string): string {
    const d = new Date(s);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleString('ru-RU', {
      day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
      timeZone: 'Europe/Moscow',
    });
  }

  protected truncate(text: string): string {
    return text.length > 70 ? text.slice(0, 67) + '…' : text;
  }

  protected formatMoney(value: number): string {
    return (Number(value) || 0).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  private formatTooltipLine(e: any): string {
    const t = this.formatEventTime(e.dateTime);

    if (e.type === 6) {
      const dir = e.d === 0 ? 'Лонг' : 'Шорт';
      const pnl = Number(e.pnLPrV) || 0;
      const pnlStr = `${pnl > 0 ? '+' : ''}${this.formatMoney(pnl)} ₽`;
      return `${t}  ${dir} ×${e.v}: ${this.formatMoney(e.pi)}→${this.formatMoney(e.po)}  ${pnlStr}`;
    }

    if (e.type === 7) {
      const dir = e.d === 0 ? 'Лонг' : 'Шорт';
      return `${t}  Открытие ${dir} ×${e.v}: вход ${this.formatMoney(e.price)} ₽`;
    }

    if (e.type === 0 || e.type === 'OrderExecuted') {
      return `${t}  ${this.truncate(e.message || '')}`;
    }

    const label = e.type === 5 ? 'Новость' : `Событие типа ${e.type}`;
    return `${t}  ${label}: ${this.truncate(e.message || '')}`;
  }

  protected drawTooltip(ctx: CanvasRenderingContext2D, width: number, hoveredEvents: any[] | null): void {
    this.tooltipLines = [];
    if (!hoveredEvents || hoveredEvents.length === 0) return;

    const first = hoveredEvents[0];
    const m = this.markerPositions.find(p =>
      p.events.some(e => e === first || (e.id != null && e.id === first.id))
    );
    if (!m) return;

    const lines = hoveredEvents.map(e => this.formatTooltipLine(e));
    ctx.font = '12px monospace';

    let maxLineW = 0;
    lines.forEach(line => {
      const w = ctx.measureText(line).width;
      if (w > maxLineW) maxLineW = w;
    });

    const boxW = maxLineW + 16;
    const lineHeight = 18;
    const boxH = lines.length * lineHeight + 16;
    const boxX = Math.min(Math.max(m.x - boxW / 2, 10), width - boxW - 10);
    const boxY = Math.max(m.y - 34 - (lines.length - 1) * lineHeight, 10);

    ctx.fillStyle = 'rgba(30, 30, 30, 0.95)';
    ctx.strokeStyle = '#2196f3';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(boxX, boxY, boxW, boxH, 4);
    ctx.fill();
    ctx.stroke();

    let hoveredLineIdx = -1;
    if (this.mousePos) {
      for (let i = 0; i < lines.length; i++) {
        const lineY = boxY + 8 + i * lineHeight;
        if (this.mousePos.x >= boxX && this.mousePos.x <= boxX + boxW &&
            this.mousePos.y >= lineY && this.mousePos.y <= lineY + lineHeight) {
          hoveredLineIdx = i;
          break;
        }
      }
    }

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    lines.forEach((line, i) => {
      const lineY = boxY + 8 + i * lineHeight;
      if (i === hoveredLineIdx) {
        ctx.fillStyle = 'rgba(33, 150, 243, 0.25)';
        ctx.fillRect(boxX, lineY - 2, boxW, lineHeight);
      }
      ctx.fillStyle = i === hoveredLineIdx ? '#ffffff' : '#e0e0e0';
      ctx.fillText(line, boxX + 8, lineY);
      this.tooltipLines.push({ event: hoveredEvents[i], x: boxX + 8, y: lineY, w: maxLineW, h: lineHeight });
    });
  }

  public checkHover(mouseX: number, mouseY: number): any[] | null {
    for (const mk of this.markerPositions) {
      if (Math.hypot(mouseX - mk.x, mouseY - mk.y) < 15) return mk.events;
    }
    for (const line of this.tooltipLines) {
      if (mouseX >= line.x && mouseX <= line.x + line.w &&
          mouseY >= line.y && mouseY <= line.y + line.h) {
        return this.getHovered();
      }
    }
    return null;
  }

  public checkClick(mouseX: number, mouseY: number): any | null {
    for (const line of this.tooltipLines) {
      const padding = 4;
      if (mouseX >= line.x - padding && mouseX <= line.x + line.w + padding &&
          mouseY >= line.y - padding && mouseY <= line.y + line.h + padding) {
        return line.event;
      }
    }
    return null;
  }

  protected abstract draw(): void;
  protected abstract getHovered(): any[] | null;

    public setMousePressed(pressed: boolean): void {
    this.mousePressed = pressed;
  }

  public drawCrosshair(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    padL: number,
    padR: number,
    padT: number,
    padB: number,
    getDataAtX: (x: number) => { label: string; price: number } | null,
    formatPrice: (p: number) => string
  ) {
    if (!this.mousePos || this.mousePos.x < 0) return;
    const { x, y } = this.mousePos;

    if (x < padL || x > width - padR || y < padT || y > height - padB) return;

    const data = getDataAtX(x);
    if (!data) return;

    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1;

    // Вертикальная линия
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
    ctx.beginPath();
    ctx.moveTo(x, padT);
    ctx.lineTo(x, height - padB);
    ctx.stroke();

    // Горизонтальная линия
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(width - padR, y);
    ctx.stroke();
    ctx.setLineDash([]);

    // Метка цены на оси Y
    const priceText = formatPrice(data.price);
    const pTextW = ctx.measureText(priceText).width;
    const pBoxW = pTextW + 12;
    const pBoxH = 20;
    const pBoxX = width - padR - pBoxW;
    const pBoxY = y - pBoxH / 2;

    ctx.fillStyle = '#2196f3';
    ctx.beginPath();
    ctx.roundRect(pBoxX, pBoxY, pBoxW, pBoxH, 4);
    ctx.fill();

    ctx.fillStyle = '#fff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(priceText, pBoxX + 6, pBoxY + pBoxH / 2);

    // Метка времени на оси X
    const timeText = data.label;
    const tTextW = ctx.measureText(timeText).width;
    const tBoxW = tTextW + 8;
    const tBoxH = 18;
    const tBoxX = x - tBoxW / 2;
    const tBoxY = height - padB;

    ctx.fillStyle = '#2196f3';
    ctx.beginPath();
    ctx.roundRect(tBoxX, tBoxY, tBoxW, tBoxH, 4);
    ctx.fill();

    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(timeText, tBoxX + tBoxW / 2, tBoxY + 4);

    ctx.restore();
  }

  public drawOHLCVTooltip(
    ctx: CanvasRenderingContext2D,
    width: number,
    padL: number,
    padR: number,
    padT: number,
    getDataAtX: (x: number) => { details: string } | null
  ) {
    if (!this.mousePressed || !this.mousePos || this.mousePos.x < 0) return;
    
    const { x } = this.mousePos;
    const data = getDataAtX(x);
    if (!data || !data.details) return;

    ctx.font = '11px monospace';
    const textW = ctx.measureText(data.details).width;
    const boxW = textW + 16;
    const boxH = 24;
    const boxX = Math.min(Math.max(x - boxW / 2, padL), width - padR - boxW);
    const boxY = padT + 4;

    ctx.fillStyle = 'rgba(30, 30, 30, 0.95)';
    ctx.strokeStyle = '#555';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(boxX, boxY, boxW, boxH, 4);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#e0e0e0';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(data.details, boxX + 8, boxY + boxH / 2);
  }
}