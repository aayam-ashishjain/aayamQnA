import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';

export interface PlanFeatures {
  moderation: boolean;
  autoQuiz: boolean;
  csvImport: boolean;
  csvExport: boolean;
  branding: boolean;
  passcodeLock: boolean;
  coHosts: boolean;
  advancedPollTypes: boolean;
}

export interface PlanDefinition {
  code: string;
  label: string;
  priceInr: number;
  durationDays: number;
  maxParticipants: number;
  maxActiveEvents: number;
  maxPollsPerEvent: number;
  maxCoHosts: number;
  features: PlanFeatures;
}

export interface HostEntitlement {
  tier: string;
  plan: PlanDefinition;
  expiresAt: string | null;
  isExpired: boolean;
  isOwnerOverride: boolean;
}

export interface HostProfile {
  id: string;
  email: string;
  name: string;
  avatarUrl?: string | null;
}

const TOKEN_KEY = 'ADSQuizMaster_host_token';
const HOST_KEY = 'ADSQuizMaster_host_profile';

@Injectable({ providedIn: 'root' })
export class HostAuthService {
  private http = inject(HttpClient);
  private apiUrl = environment.apiUrl;

  private _token = signal<string | null>(localStorage.getItem(TOKEN_KEY));
  private _host = signal<HostProfile | null>(this.readStoredHost());
  private _entitlement = signal<HostEntitlement | null>(null);
  private _plans = signal<PlanDefinition[]>([]);
  private _razorpayEnabled = signal(false);

  readonly token = this._token.asReadonly();
  readonly host = this._host.asReadonly();
  readonly entitlement = this._entitlement.asReadonly();
  readonly plans = this._plans.asReadonly();
  readonly razorpayEnabled = this._razorpayEnabled.asReadonly();
  readonly isLoggedIn = computed(() => Boolean(this._token() && this._host()));

  private readStoredHost(): HostProfile | null {
    try {
      const raw = localStorage.getItem(HOST_KEY);
      return raw ? (JSON.parse(raw) as HostProfile) : null;
    } catch {
      return null;
    }
  }

  private persist(token: string, host: HostProfile, entitlement?: HostEntitlement): void {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(HOST_KEY, JSON.stringify(host));
    this._token.set(token);
    this._host.set(host);
    if (entitlement) this._entitlement.set(entitlement);
  }

  async getPublicConfig(): Promise<{ googleClientId: string; razorpayEnabled: boolean; plans: PlanDefinition[] }> {
    const cfg = await firstValueFrom(
      this.http.get<{ googleClientId: string; razorpayEnabled: boolean; plans: PlanDefinition[] }>(
        `${this.apiUrl}/api/auth/config`
      )
    );
    this._plans.set(cfg.plans || []);
    this._razorpayEnabled.set(Boolean(cfg.razorpayEnabled));
    return cfg;
  }

  async register(name: string, email: string, password: string): Promise<HostProfile> {
    const res = await firstValueFrom(
      this.http.post<{ token: string; host: HostProfile; entitlement: HostEntitlement }>(
        `${this.apiUrl}/api/auth/register`,
        { name, email, password }
      )
    );
    this.persist(res.token, res.host, res.entitlement);
    return res.host;
  }

  async login(email: string, password: string): Promise<HostProfile> {
    const res = await firstValueFrom(
      this.http.post<{ token: string; host: HostProfile; entitlement: HostEntitlement }>(
        `${this.apiUrl}/api/auth/login`,
        { email, password }
      )
    );
    this.persist(res.token, res.host, res.entitlement);
    return res.host;
  }

  async loginWithGoogle(credential: string): Promise<HostProfile> {
    const res = await firstValueFrom(
      this.http.post<{ token: string; host: HostProfile; entitlement: HostEntitlement }>(
        `${this.apiUrl}/api/auth/google`,
        { credential }
      )
    );
    this.persist(res.token, res.host, res.entitlement);
    return res.host;
  }

  async restoreSession(): Promise<boolean> {
    if (!this._token()) return false;
    try {
      const res = await firstValueFrom(
        this.http.get<{
          host: HostProfile;
          entitlement: HostEntitlement;
          razorpayEnabled: boolean;
          plans: PlanDefinition[];
        }>(`${this.apiUrl}/api/auth/me`)
      );
      localStorage.setItem(HOST_KEY, JSON.stringify(res.host));
      this._host.set(res.host);
      this._entitlement.set(res.entitlement);
      this._razorpayEnabled.set(Boolean(res.razorpayEnabled));
      this._plans.set(res.plans || []);
      return true;
    } catch {
      this.logout();
      return false;
    }
  }

  async createRazorpayOrder(planCode: string): Promise<{
    orderId: string;
    razorpayOrderId: string;
    razorpayKeyId: string;
    amountPaise: number;
    currency: string;
    planCode: string;
    planLabel: string;
  }> {
    return firstValueFrom(
      this.http.post<any>(`${this.apiUrl}/api/billing/create-order`, { planCode })
    );
  }

  async verifyRazorpayPayment(payload: {
    orderId: string;
    razorpayPaymentId: string;
    razorpaySignature: string;
  }): Promise<HostEntitlement> {
    const res = await firstValueFrom(
      this.http.post<{ verified: boolean; entitlement: HostEntitlement }>(
        `${this.apiUrl}/api/billing/verify-payment`,
        payload
      )
    );
    this._entitlement.set(res.entitlement);
    return res.entitlement;
  }

  async redeemLicenseKey(code: string): Promise<HostEntitlement> {
    const res = await firstValueFrom(
      this.http.post<{ redeemed: boolean; entitlement: HostEntitlement }>(
        `${this.apiUrl}/api/billing/redeem`,
        { code }
      )
    );
    this._entitlement.set(res.entitlement);
    return res.entitlement;
  }

  logout(): void {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(HOST_KEY);
    this._token.set(null);
    this._host.set(null);
    this._entitlement.set(null);
  }
}
