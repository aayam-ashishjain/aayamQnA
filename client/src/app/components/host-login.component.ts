import { AfterViewInit, Component, ElementRef, NgZone, ViewChild, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { BRAND } from '../brand.config';
import { HostAuthService } from '../services/host-auth.service';
import { ADSQuizMasterSocketService } from '../services/ADSQuizMaster-socket.service';
import { BrandFooterComponent } from './brand-footer.component';

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (cfg: { client_id: string; callback: (res: { credential: string }) => void }) => void;
          renderButton: (el: HTMLElement, opts: Record<string, unknown>) => void;
        };
      };
    };
  }
}

@Component({
  selector: 'app-host-login',
  standalone: true,
  imports: [FormsModule, RouterLink, BrandFooterComponent],
  template: `
    <div class="auth-page">
      <div class="auth-glow glow-a" aria-hidden="true"></div>
      <div class="auth-glow glow-b" aria-hidden="true"></div>

      <div class="auth-grid">
        <!-- Left Hero Showcase -->
        <section class="hero-panel">
          <div class="hero-brand">
            <div class="logo-mark">
              <svg viewBox="0 0 36 36" width="24" height="24" fill="none">
                <path d="M4 19h6l3.5-9 5 16 4-10 3 3h6.5" stroke="#ffffff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            </div>
            <div>
              <span class="brand-name">{{ brand.productName }}</span>
              <span class="brand-by">by {{ brand.companyName }}</span>
            </div>
          </div>

          <h1 class="hero-title">Turn quiet rooms into live conversations.</h1>
          <p class="hero-sub">
            Run moderated Q&amp;A, 7 live poll formats, and hands-free timed quizzes straight from any browser. One QR scan. Zero installs.
          </p>

          <div class="feature-stack">
            <div class="feat-card">
              <span class="feat-icon">⚡</span>
              <div>
                <strong>Hands-Free Auto-Quiz</strong>
                <p>Server-driven timers reveal answers, score speed, and project live podiums automatically.</p>
              </div>
            </div>
            <div class="feat-card">
              <span class="feat-icon">🛡️</span>
              <div>
                <strong>Pre-Moderated Q&amp;A &amp; Room Passcodes</strong>
                <p>Screen audience questions, highlight winners on stage, and lock rooms on demand.</p>
              </div>
            </div>
            <div class="feat-card">
              <span class="feat-icon">📊</span>
              <div>
                <strong>10-Second CSV Import &amp; Full Scorecards</strong>
                <p>Upload questions from Excel and export every participant's accuracy after the session.</p>
              </div>
            </div>
          </div>
        </section>

        <!-- Right Auth Card -->
        <section class="auth-card-wrap">
          <div class="auth-card">
            <div class="card-head">
              <h2>{{ mode() === 'login' ? 'Welcome back' : 'Start hosting free' }}</h2>
              <p>
                {{ mode() === 'login'
                  ? 'Sign in to launch live rooms, quizzes, and polls.'
                  : 'Free Starter includes 50 live participants and 2 active rooms.' }}
              </p>
            </div>

            <div class="mode-tabs">
              <button type="button" [class.active]="mode() === 'login'" (click)="setMode('login')">Sign In</button>
              <button type="button" [class.active]="mode() === 'register'" (click)="setMode('register')">Create Account</button>
            </div>

            @if (error()) {
              <div class="error-toast">{{ error() }}</div>
            }

            <form (ngSubmit)="submit()" class="auth-form">
              @if (mode() === 'register') {
                <label>
                  <span>Full Name</span>
                  <input [(ngModel)]="name" name="name" placeholder="e.g. Ashish Jain" required />
                </label>
              }

              <label>
                <span>Work or Personal Email</span>
                <input [(ngModel)]="email" name="email" type="email" placeholder="you@company.com" required />
              </label>

              <label>
                <span>Password</span>
                <input
                  [(ngModel)]="password"
                  name="password"
                  type="password"
                  [placeholder]="mode() === 'register' ? 'Minimum 8 characters' : 'Enter your password'"
                  required />
              </label>

              <button type="submit" class="primary-btn" [disabled]="loading()">
                {{ loading() ? 'Authenticating...' : (mode() === 'login' ? 'Sign In to Host Studio →' : 'Create Free Host Account →') }}
              </button>
            </form>

            <div class="divider"><span>OR CONTINUE WITH</span></div>

            <div class="google-section">
              <div #googleBtnContainer class="google-btn-wrap"></div>
              @if (!googleEnabled()) {
                <p class="google-hint">
                  Configure <code>GOOGLE_CLIENT_ID</code> in Render to enable 1-click Google Sign-Up.
                </p>
              }
            </div>

            <div class="join-callout">
              <span>Joining a live audience room?</span>
              <a routerLink="/join">Enter room code →</a>
            </div>
          </div>
        </section>
      </div>

      <app-brand-footer [dark]="true"></app-brand-footer>
    </div>
  `,
  styles: [`
    .auth-page {
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      position: relative;
      overflow: hidden;
      background: radial-gradient(circle at 12% 18%, #1e3a8a 0%, #0f172a 46%, #020617 100%);
      color: #f8fafc;
    }
    .auth-glow {
      position: absolute;
      border-radius: 999px;
      filter: blur(90px);
      opacity: 0.32;
      pointer-events: none;
    }
    .glow-a { width: 420px; height: 420px; top: -110px; left: -90px; background: #06b6d4; }
    .glow-b { width: 460px; height: 460px; bottom: -140px; right: -110px; background: #2563eb; }
    .auth-grid {
      position: relative;
      z-index: 1;
      width: 100%;
      max-width: 1120px;
      margin: auto;
      padding: 2.5rem 1.5rem 1rem;
      display: grid;
      grid-template-columns: 1.15fr 0.95fr;
      gap: 3rem;
      align-items: center;
    }
    @media (max-width: 900px) {
      .auth-grid { grid-template-columns: 1fr; gap: 2rem; padding-top: 1.75rem; }
      .feature-stack { display: none; }
    }
    .hero-brand { display: inline-flex; align-items: center; gap: 0.85rem; margin-bottom: 1.5rem; }
    .logo-mark {
      width: 48px;
      height: 48px;
      border-radius: 14px;
      background: linear-gradient(135deg, #2563eb 0%, #06b6d4 100%);
      display: flex;
      align-items: center;
      justify-content: center;
      box-shadow: 0 10px 26px rgba(6, 182, 212, 0.35);
    }
    .brand-name { display: block; font-family: var(--sp-font-display); font-size: 1.45rem; font-weight: 700; color: #ffffff; line-height: 1.1; }
    .brand-by { display: block; font-size: 0.78rem; color: #94a3b8; font-weight: 600; margin-top: 0.12rem; }
    .hero-title { margin: 0 0 0.85rem; font-size: clamp(2rem, 3.6vw, 2.85rem); line-height: 1.12; color: #ffffff; }
    .hero-sub { margin: 0 0 1.75rem; font-size: 1.02rem; line-height: 1.6; color: #cbd5e1; max-width: 510px; }
    .feature-stack { display: flex; flex-direction: column; gap: 0.85rem; }
    .feat-card {
      display: flex;
      gap: 0.85rem;
      align-items: flex-start;
      padding: 0.95rem 1.1rem;
      border-radius: 14px;
      background: rgba(255, 255, 255, 0.05);
      border: 1px solid rgba(255, 255, 255, 0.1);
      backdrop-filter: blur(10px);
    }
    .feat-icon { font-size: 1.3rem; line-height: 1; margin-top: 0.1rem; }
    .feat-card strong { display: block; font-size: 0.94rem; color: #ffffff; margin-bottom: 0.2rem; }
    .feat-card p { margin: 0; font-size: 0.83rem; color: #94a3b8; line-height: 1.45; }
    .auth-card-wrap { display: flex; justify-content: center; }
    .auth-card {
      width: 100%;
      max-width: 440px;
      background: #ffffff;
      color: #0f172a;
      border-radius: 20px;
      padding: 2rem;
      box-shadow: 0 28px 70px rgba(0, 0, 0, 0.42);
    }
    .card-head h2 { margin: 0; font-size: 1.5rem; color: #0f172a; }
    .card-head p { margin: 0.3rem 0 1.25rem; font-size: 0.86rem; color: #64748b; line-height: 1.45; }
    .mode-tabs {
      display: grid;
      grid-template-columns: 1fr 1fr;
      background: #f1f5f9;
      padding: 4px;
      border-radius: 12px;
      margin-bottom: 1.25rem;
    }
    .mode-tabs button {
      border: none;
      background: transparent;
      padding: 0.6rem;
      border-radius: 9px;
      font-weight: 700;
      font-size: 0.88rem;
      color: #64748b;
    }
    .mode-tabs button.active {
      background: #ffffff;
      color: #0f172a;
      box-shadow: 0 2px 6px rgba(15, 23, 42, 0.1);
    }
    .auth-form { display: flex; flex-direction: column; gap: 0.9rem; }
    .auth-form label { display: flex; flex-direction: column; gap: 0.32rem; font-size: 0.82rem; font-weight: 700; color: #334155; }
    .auth-form input {
      padding: 0.74rem 0.9rem;
      border: 1.5px solid #e2e8f0;
      border-radius: 10px;
      font-size: 0.94rem;
      background: #f8fafc;
    }
    .auth-form input:focus { background: #ffffff; }
    .primary-btn {
      margin-top: 0.3rem;
      background: linear-gradient(135deg, #2563eb 0%, #0284c7 100%);
      color: #ffffff;
      border: none;
      border-radius: 11px;
      padding: 0.84rem 1rem;
      font-size: 0.94rem;
      font-weight: 700;
      box-shadow: 0 10px 22px rgba(37, 99, 235, 0.28);
    }
    .primary-btn:hover:not(:disabled) { box-shadow: 0 14px 28px rgba(37, 99, 235, 0.38); }
    .primary-btn:disabled { opacity: 0.55; cursor: not-allowed; }
    .divider {
      display: flex;
      align-items: center;
      margin: 1.25rem 0;
      color: #94a3b8;
      font-size: 0.72rem;
      font-weight: 800;
      letter-spacing: 0.06em;
    }
    .divider::before, .divider::after { content: ''; flex: 1; border-bottom: 1px solid #e2e8f0; }
    .divider span { padding: 0 0.75rem; }
    .google-section { display: flex; flex-direction: column; align-items: center; gap: 0.5rem; }
    .google-btn-wrap { display: flex; justify-content: center; width: 100%; min-height: 42px; }
    .google-hint { margin: 0; font-size: 0.78rem; color: #64748b; text-align: center; line-height: 1.45; }
    .google-hint code { background: #f1f5f9; padding: 0.12rem 0.35rem; border-radius: 5px; color: #0f172a; }
    .join-callout {
      margin-top: 1.35rem;
      padding-top: 1rem;
      border-top: 1px solid #f1f5f9;
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 0.84rem;
      color: #64748b;
    }
    .join-callout a { color: #2563eb; text-decoration: none; font-weight: 700; }
  `]
})
export class HostLoginComponent implements AfterViewInit {
  private auth = inject(HostAuthService);
  private ADSQuizMaster = inject(ADSQuizMasterSocketService);
  private router = inject(Router);
  private zone = inject(NgZone);

  readonly brand = BRAND;

  @ViewChild('googleBtnContainer') googleBtnContainer?: ElementRef<HTMLDivElement>;

  mode = signal<'login' | 'register'>('login');
  loading = signal(false);
  error = signal<string | null>(null);
  googleEnabled = signal(false);

  name = '';
  email = '';
  password = '';

  constructor() {
    if (this.auth.isLoggedIn()) {
      this.router.navigateByUrl('/dashboard');
    }
  }

  async ngAfterViewInit(): Promise<void> {
    try {
      const cfg = await this.auth.getPublicConfig();
      if (cfg.googleClientId) {
        this.googleEnabled.set(true);
        this.initGoogleButton(cfg.googleClientId);
      }
    } catch {
      // Email auth stays available while container wakes
    }
  }

  private initGoogleButton(clientId: string, retries = 12): void {
    const gsi = window.google?.accounts?.id;
    const host = this.googleBtnContainer?.nativeElement;
    if (!gsi || !host) {
      if (retries > 0) setTimeout(() => this.initGoogleButton(clientId, retries - 1), 300);
      return;
    }

    gsi.initialize({
      client_id: clientId,
      callback: (response) => {
        this.zone.run(() => this.handleGoogleCredential(response.credential));
      }
    });

    gsi.renderButton(host, {
      theme: 'outline',
      size: 'large',
      width: 340,
      text: 'continue_with',
      shape: 'pill'
    });
  }

  private async handleGoogleCredential(credential: string): Promise<void> {
    this.error.set(null);
    this.loading.set(true);
    try {
      await this.auth.loginWithGoogle(credential);
      this.ADSQuizMaster.refreshSocketAuth();
      await this.router.navigateByUrl('/dashboard');
    } catch (err: any) {
      this.error.set(err?.error?.error || 'Google Sign-In failed.');
    } finally {
      this.loading.set(false);
    }
  }

  setMode(next: 'login' | 'register'): void {
    this.mode.set(next);
    this.error.set(null);
  }

  async submit(): Promise<void> {
    this.error.set(null);
    this.loading.set(true);
    try {
      if (this.mode() === 'register') {
        await this.auth.register(this.name.trim(), this.email.trim(), this.password);
      } else {
        await this.auth.login(this.email.trim(), this.password);
      }
      this.ADSQuizMaster.refreshSocketAuth();
      await this.router.navigateByUrl('/dashboard');
    } catch (err: any) {
      this.error.set(err?.error?.error || 'Authentication failed.');
    } finally {
      this.loading.set(false);
    }
  }
}
