import { Injectable, signal } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class AuthService {
  public accessToken = signal<string>('');
  public refreshToken = signal<string>('');
  public isLoggedIn = signal<boolean>(false);
  public deposit = signal<number>(0);
  public userEmail = signal<string>(''); // <-- НОВОЕ: сохраняем email для хабов

  private refreshTimer?: ReturnType<typeof setTimeout>;
  private readonly STORAGE_KEY = 'cassandra_tokens';

  async login(email: string, password: string): Promise<boolean> {
    const response = await fetch('https://cassandra.lite-invest.com/api/Authentication/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });

    if (!response.ok) {
      if (response.status === 429) {
        const err = await response.json().catch(() => null);
        throw new Error(`Слишком частые запросы. Повтор через ${err?.retryAfter ?? '?'} мс`);
      }
      throw new Error(`HTTP ${response.status}: ${await response.text()}`);
    }

    const data = await response.json();
    this.accessToken.set(data.accessToken ?? '');
    this.refreshToken.set(data.refreshToken ?? '');
    this.userEmail.set(email);
    this.isLoggedIn.set(Boolean(this.accessToken() && this.refreshToken()));
    
    this.saveTokens(this.accessToken(), this.refreshToken(), email);
    this.startTokenRefreshTimer();
    
    await this.loadBalance();
    return true;
  }

  async restoreSession(): Promise<boolean> {
    const stored = this.loadTokens();
    if (!stored) return false;

    try {
      const response = await fetch('https://cassandra.lite-invest.com/api/Authentication/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          accessToken: stored.accessToken, 
          refreshToken: stored.refreshToken 
        }),
      });

      if (!response.ok) {
        this.clearTokens();
        return false;
      }

      const data = await response.json();
      this.accessToken.set(data.accessToken);
      this.refreshToken.set(data.refreshToken);
      this.userEmail.set(stored.email);
      this.isLoggedIn.set(true);
      
      this.saveTokens(this.accessToken(), this.refreshToken(), stored.email);
      
      this.startTokenRefreshTimer();
      await this.loadBalance();
      
      return true;
    } catch {
      this.clearTokens();
      return false;
    }
  }

  private async loadBalance() {
    try {
      const response = await fetch('https://api-cassandra.lite-invest.com/api/PersonalSpace/balance', {
        headers: { 'Authorization': `Bearer ${this.accessToken()}` }
      });
      if (!response.ok) return;
      const raw = await response.json();
      const data = raw.data ?? raw;
      this.deposit.set(Number(data.traderDeposit) || 0);
    } catch (e) { console.error('[Balance]', e); }
  }

  private startTokenRefreshTimer() {
    this.clearTokenRefreshTimer();
    this.refreshTimer = setTimeout(() => this.refreshTokens(), 24 * 60 * 1000);
  }

  private clearTokenRefreshTimer() {
    if (this.refreshTimer) { 
      clearTimeout(this.refreshTimer); 
      this.refreshTimer = undefined; 
    }
  }

  public stopRefreshTimer() { 
    this.clearTokenRefreshTimer(); 
  }

  private async refreshTokens() {
    try {
      const response = await fetch('https://cassandra.lite-invest.com/api/Authentication/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          accessToken: this.accessToken(), 
          refreshToken: this.refreshToken() 
        }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      
      const data = await response.json();
      this.accessToken.set(data.accessToken);
      this.refreshToken.set(data.refreshToken);
      
      this.saveTokens(this.accessToken(), this.refreshToken(), this.userEmail());
      this.startTokenRefreshTimer();
    } catch (error) {
      console.error('[Auth] Ошибка обновления токена:', error);
      this.isLoggedIn.set(false);
      this.clearTokens();
      this.clearTokenRefreshTimer();
    }
  }

  private saveTokens(accessToken: string, refreshToken: string, email: string): void {
    try {
      sessionStorage.setItem(this.STORAGE_KEY, JSON.stringify({ accessToken, refreshToken, email }));
    } catch (e) {
      console.warn('[Auth] Не удалось сохранить токены:', e);
    }
  }

  private loadTokens(): { accessToken: string; refreshToken: string; email: string } | null {
    try {
      const stored = sessionStorage.getItem(this.STORAGE_KEY);
      if (!stored) return null;
      return JSON.parse(stored);
    } catch {
      return null;
    }
  }

  public clearTokens(): void {
    sessionStorage.removeItem(this.STORAGE_KEY);
  }

  // Избранное
  public favorites = signal<Set<string>>(new Set());
  private readonly FAVORITES_KEY = 'cassandra_favorites';

  // Загрузка избранных при инициализации сервиса
  public loadFavorites(): void {
    try {
      const stored = sessionStorage.getItem(this.FAVORITES_KEY);
      if (stored) {
        const arr = JSON.parse(stored);
        this.favorites.set(new Set(arr));
      }
    } catch {}
  }

  public toggleFavorite(securityId: string): void {
    const current = new Set(this.favorites());
    if (current.has(securityId)) {
      current.delete(securityId);
    } else {
      current.add(securityId);
    }
    this.favorites.set(current);
    sessionStorage.setItem(this.FAVORITES_KEY, JSON.stringify(Array.from(current)));
  }

  public isFavorite(securityId: string): boolean {
    return this.favorites().has(securityId);
  }

  getAuthHeaders() {
    return { 'Authorization': `Bearer ${this.accessToken()}`, 'Content-Type': 'application/json' };
  }
}