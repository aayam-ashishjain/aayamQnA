import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { BRAND } from '../brand.config';
import { HostAuthService, PlanDefinition } from '../services/host-auth.service';
import { ADSQuizMasterSocketService, EventItem } from '../services/ADSQuizMaster-socket.service';
import { BrandFooterComponent } from './brand-footer.component';

declare global {
  interface Window {
    Razorpay?: new (opts: Record<string, unknown>) => { open: () => void };
  }
}

@Component({
  selector: 'app-host-dashboard',
  standalone: true,
  imports: [FormsModule, RouterLink, BrandFooterComponent],
  template: `
    <div class="page-wrap">
      <div class="dash-shell">
        <header class="topbar">
          <div class="brand-lockup">
            <div class="logo-mark">
              <svg viewBox="0 0 36 36" width="22" height="22" fill="none">
                <path d="M4 19h6l3.5-9 5 16 4-10 3 3h6.5" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            </div>
            <div>
              <h1>{{ brand.productName }} <span class="studio-tag">Host Studio</span></h1>
              <small>{{ auth.host()?.name }} · {{ auth.host()?.email }}</small>
            </div>
          </div>

          <div class="top-actions">
            @if (auth.entitlement(); as ent) {
              <span class="plan-pill" [class.pro]="ent.tier !== 'free'">
                {{ ent.plan.label }} · Cap {{ ent.plan.maxParticipants }} live
                @if (ent.expiresAt && !ent.isOwnerOverride) {
                  (until {{ formatDate(ent.expiresAt) }})
                }
              </span>
            }
            <button type="button" class="upgrade-btn" (click)="billingOpen.set(true)">
              ★ Plans &amp; License Key
            </button>
            <button type="button" class="ghost-btn" (click)="logout()">Sign Out</button>
          </div>
        </header>

        <!-- Quick Executive Metrics -->
        <section class="stats-strip">
          <div class="stat-tile">
            <span>Active Rooms</span>
            <strong>{{ liveRoomCount() }} <small>/ {{ auth.entitlement()?.plan?.maxActiveEvents || 2 }}</small></strong>
          </div>
          <div class="stat-tile">
            <span>Live Audience Online</span>
            <strong class="emerald">{{ totalLiveParticipants() }}</strong>
          </div>
          <div class="stat-tile">
            <span>Room Capacity</span>
            <strong>{{ auth.entitlement()?.plan?.maxParticipants || 50 }} <small>concurrent</small></strong>
          </div>
          <div class="stat-tile">
            <span>Polls / Quiz Cap</span>
            <strong>{{ auth.entitlement()?.plan?.maxPollsPerEvent || 3 }} <small>per room</small></strong>
          </div>
        </section>

        @if (error()) {
          <div class="error-toast">{{ error() }}</div>
        }
        @if (notice()) {
          <div class="notice-ok">{{ notice() }}</div>
        }

        <form (ngSubmit)="createEvent()" class="create-card">
          <div class="create-head">
            <div>
              <h3>Launch a New Live Session</h3>
              <p>Generate a unique 6-character room code and instant projector QR in one click.</p>
            </div>
          </div>

          <div class="create-grid">
            <input
              [(ngModel)]="title"
              name="title"
              maxlength="120"
              placeholder="Session title (e.g. Agile Sprint Retrospective & Trivia)"
              required />
            <input
              [(ngModel)]="passcode"
              name="passcode"
              maxlength="12"
              [disabled]="!canUsePasscode()"
              [placeholder]="canUsePasscode() ? 'Optional room passcode (e.g. 4821)' : '🔒 Room passcode (Paid plan)'" />
          </div>

          <div class="create-foot">
            <label class="mod-check" [class.locked]="!canUseModeration()">
              <input
                type="checkbox"
                [(ngModel)]="moderationEnabled"
                [disabled]="!canUseModeration()"
                name="mod" />
              <span>
                Enable Q&amp;A Pre-Moderation Queue
                @if (!canUseModeration()) { <em>(Event Pass / Pro)</em> }
              </span>
            </label>
            <button type="submit" class="primary-btn" [disabled]="creating()">
              {{ creating() ? 'Launching...' : '+ Launch Live Room' }}
            </button>
          </div>
        </form>

        <section class="events-section">
          <div class="sec-head">
            <h3>Your Sessions &amp; Co-Hosted Rooms ({{ events().length }})</h3>
          </div>

          <div class="events-grid">
            @for (ev of events(); track ev._id) {
              <article class="event-card" [class.ended]="ev.status === 'ended'">
                <div class="card-accent" [style.background]="ev.brandColor || '#2563eb'"></div>
                <div class="card-body">
                  <div class="ev-head">
                    <div class="badges-row">
                      <span class="code-badge">#{{ ev.joinCode }}</span>
                      @if (ev.accessRole === 'cohost') {
                        <span class="role-badge">Co-Host</span>
                      }
                      @if (ev.hasPasscode) {
                        <span class="lock-badge">Passcode</span>
                      }
                      @if (ev.isLocked) {
                        <span class="lock-badge red">Locked</span>
                      }
                      @if (ev.status === 'ended') {
                        <span class="lock-badge slate">Ended</span>
                      }
                    </div>
                    <span class="occ-badge">
                      <span class="live-pulse-dot"></span> {{ ev.liveParticipants || 0 }} online
                    </span>
                  </div>

                  <h4>{{ ev.title }}</h4>
                  <p class="ev-meta">
                    {{ ev.moderationEnabled ? 'Moderated Q&A' : 'Open Q&A' }} · {{ ev.themeMode === 'dark' ? 'Dark Stage' : 'Light Stage' }}
                  </p>

                  <div class="ev-actions">
                    <a [routerLink]="['/host', ev.joinCode]" class="btn-open">Open Console</a>
                    <a [routerLink]="['/present', ev.joinCode]" target="_blank" class="btn-sec">Present ↗</a>
                    <button type="button" class="btn-sec" (click)="copyJoinLink(ev.joinCode)">Copy Link</button>
                  </div>
                </div>
              </article>
            } @empty {
              <div class="empty-card">
                <strong>No live sessions yet</strong>
                <p>Enter an event title above to create your first interactive Q&amp;A and quiz room.</p>
              </div>
            }
          </div>
        </section>

        @if (billingOpen()) {
          <div class="modal-backdrop" (click)="billingOpen.set(false)">
            <div class="modal-card" (click)="$event.stopPropagation()">
              <div class="modal-head">
                <div>
                  <h3>{{ brand.productName }} Plans &amp; License Activation</h3>
                  <p>Free Starter includes 50 live participants, 2 active rooms, and 3 polls/room. All limits are server-enforced.</p>
                </div>
                <button type="button" class="close-btn" (click)="billingOpen.set(false)">×</button>
              </div>

              @if (billingError()) {
                <div class="error-toast">{{ billingError() }}</div>
              }
              @if (billingSuccess()) {
                <div class="notice-ok">{{ billingSuccess() }}</div>
              }

              <div class="license-box">
                <strong>Activate a Single-Use License Key (UPI / Bank Transfer / Invoice)</strong>
                <div class="license-row">
                  <input [(ngModel)]="licenseCode" name="licKey" placeholder="AAYAM-PASS-XXXX-XXXX" />
                  <button
                    type="button"
                    class="primary-btn"
                    [disabled]="redeeming() || !licenseCode.trim()"
                    (click)="redeemKey()">
                    {{ redeeming() ? 'Activating...' : 'Activate Key' }}
                  </button>
                </div>
              </div>

              <div class="plans-grid">
                @for (p of paidPlans(); track p.code) {
                  <article class="plan-card" [class.current]="auth.entitlement()?.tier === p.code" [class.popular]="p.code === 'trainer_monthly'">
                    @if (p.code === 'trainer_monthly') {
                      <span class="pop-badge">MOST POPULAR</span>
                    }
                    <h4>{{ p.label }}</h4>
                    <div class="price">₹{{ p.priceInr.toLocaleString('en-IN') }} <small>/ {{ p.durationDays }}d</small></div>
                    <ul>
                      <li>✓ Up to <strong>{{ p.maxParticipants }}</strong> live participants</li>
                      <li>✓ {{ p.maxActiveEvents }} active rooms · {{ p.maxPollsPerEvent }} polls/room</li>
                      <li>✓ Moderated Q&amp;A + Hands-Free Auto-Quiz</li>
                      <li>✓ Bulk CSV Upload &amp; Full Scorecard Exports</li>
                      <li>✓ Custom Branding, Passcode &amp; {{ p.maxCoHosts }} Co-Hosts</li>
                    </ul>
                    @if (auth.razorpayEnabled() && p.code !== 'business') {
                      <button
                        type="button"
                        class="primary-btn"
                        [disabled]="payingPlan() === p.code"
                        (click)="payWithRazorpay(p)">
                        {{ payingPlan() === p.code ? 'Opening Checkout...' : 'Pay ₹' + p.priceInr + ' via UPI / Card' }}
                      </button>
                    } @else {
                      <div class="manual-hint">
                        Pay {{ brand.companyName }} via UPI/Invoice for an instant License Key.
                      </div>
                    }
                  </article>
                }
              </div>
            </div>
          </div>
        }
      </div>

      <app-brand-footer></app-brand-footer>
    </div>
  `,
  styles: [`
    .page-wrap { min-height: 100vh; display: flex; flex-direction: column; justify-content: space-between; background: linear-gradient(180deg, #e2e8f0 0%, #f1f5f9 180px, #f8fafc 100%); }
    .dash-shell { max-width: 1160px; width: 100%; margin: 0 auto; padding: 1.35rem 1.25rem; }
    .topbar {
      background: linear-gradient(135deg, #0f172a 0%, #1e293b 100%);
      color: #f8fafc;
      padding: 1.05rem 1.3rem;
      border-radius: 18px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.85rem;
      margin-bottom: 1.2rem;
      box-shadow: var(--sp-shadow-md);
    }
    .brand-lockup { display: flex; align-items: center; gap: 0.8rem; }
    .logo-mark {
      width: 42px;
      height: 42px;
      border-radius: 12px;
      background: linear-gradient(135deg, #2563eb 0%, #06b6d4 100%);
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .topbar h1 { margin: 0; font-size: 1.25rem; display: flex; align-items: center; gap: 0.45rem; }
    .studio-tag { font-size: 0.72rem; font-weight: 700; background: rgba(56, 189, 248, 0.16); color: #38bdf8; padding: 0.16rem 0.5rem; border-radius: 999px; font-family: var(--sp-font-sans); }
    .topbar small { color: #94a3b8; font-size: 0.8rem; }
    .top-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 0.55rem; }
    .plan-pill { background: rgba(255, 255, 255, 0.08); color: #e2e8f0; border: 1px solid rgba(255, 255, 255, 0.14); padding: 0.38rem 0.75rem; border-radius: 999px; font-size: 0.78rem; font-weight: 700; }
    .plan-pill.pro { background: rgba(16, 185, 129, 0.18); color: #6ee7b7; border-color: rgba(16, 185, 129, 0.45); }
    .upgrade-btn { background: linear-gradient(135deg, #f59e0b 0%, #fbbf24 100%); color: #1c1917; border: none; border-radius: 9px; padding: 0.5rem 0.9rem; font-weight: 800; font-size: 0.82rem; }
    .ghost-btn { background: transparent; color: #cbd5e1; border: 1px solid #475569; border-radius: 9px; padding: 0.48rem 0.85rem; font-size: 0.82rem; font-weight: 600; }
    .stats-strip { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0.85rem; margin-bottom: 1.2rem; }
    @media (max-width: 760px) { .stats-strip { grid-template-columns: repeat(2, 1fr); } }
    .stat-tile { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 0.9rem 1.05rem; box-shadow: var(--sp-shadow-sm); display: flex; flex-direction: column; gap: 0.25rem; }
    .stat-tile span { font-size: 0.74rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: #64748b; }
    .stat-tile strong { font-family: var(--sp-font-display); font-size: 1.55rem; color: #0f172a; }
    .stat-tile strong.emerald { color: #059669; }
    .stat-tile small { font-family: var(--sp-font-sans); font-size: 0.82rem; color: #64748b; font-weight: 600; }
    .notice-ok { background: linear-gradient(135deg, #ecfdf5 0%, #d1fae5 100%); color: #065f46; border: 1px solid #6ee7b7; padding: 0.72rem 1rem; border-radius: 12px; font-size: 0.86rem; font-weight: 600; margin-bottom: 1rem; }
    .create-card { background: #ffffff; border: 1px solid #cbd5e1; border-radius: 16px; padding: 1.25rem; margin-bottom: 1.4rem; box-shadow: var(--sp-shadow-sm); }
    .create-head h3 { margin: 0; font-size: 1.12rem; }
    .create-head p { margin: 0.2rem 0 0.9rem; font-size: 0.84rem; color: #64748b; }
    .create-grid { display: grid; grid-template-columns: 1.5fr 1fr; gap: 0.7rem; }
    @media (max-width: 680px) { .create-grid { grid-template-columns: 1fr; } }
    .create-grid input { padding: 0.72rem 0.9rem; border: 1.5px solid #cbd5e1; border-radius: 10px; font-size: 0.92rem; background: #f8fafc; }
    .create-grid input:focus { background: #ffffff; }
    .create-grid input:disabled { background: #f1f5f9; color: #94a3b8; }
    .create-foot { margin-top: 0.9rem; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.75rem; }
    .mod-check { display: inline-flex; align-items: center; gap: 0.5rem; font-size: 0.88rem; font-weight: 600; cursor: pointer; background: #f8fafc; border: 1px solid #e2e8f0; padding: 0.48rem 0.8rem; border-radius: 10px; }
    .mod-check.locked { color: #94a3b8; cursor: not-allowed; }
    .mod-check em { font-style: normal; color: #d97706; font-size: 0.76rem; font-weight: 700; }
    .primary-btn { background: linear-gradient(135deg, #2563eb 0%, #0284c7 100%); color: #ffffff; border: none; border-radius: 10px; padding: 0.68rem 1.25rem; font-weight: 700; font-size: 0.88rem; box-shadow: 0 8px 18px rgba(37, 99, 235, 0.25); }
    .primary-btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .sec-head h3 { margin: 0 0 0.9rem; font-size: 1.1rem; }
    .events-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 1rem; }
    .event-card { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 16px; overflow: hidden; box-shadow: var(--sp-shadow-sm); display: flex; flex-direction: column; transition: transform 0.15s ease, box-shadow 0.15s ease; }
    .event-card:hover { transform: translateY(-2px); box-shadow: var(--sp-shadow-md); }
    .event-card.ended { opacity: 0.72; }
    .card-accent { height: 5px; width: 100%; }
    .card-body { padding: 1.05rem; display: flex; flex-direction: column; gap: 0.55rem; flex: 1; }
    .ev-head { display: flex; justify-content: space-between; align-items: center; gap: 0.4rem; }
    .badges-row { display: flex; flex-wrap: wrap; gap: 0.3rem; }
    .code-badge { background: #0f172a; color: #ffffff; font-size: 0.76rem; font-weight: 800; padding: 0.2rem 0.58rem; border-radius: 999px; letter-spacing: 0.03em; }
    .role-badge { background: #e0f2fe; color: #0369a1; font-size: 0.72rem; font-weight: 700; padding: 0.18rem 0.5rem; border-radius: 999px; }
    .lock-badge { background: #fef3c7; color: #92400e; font-size: 0.72rem; font-weight: 700; padding: 0.18rem 0.5rem; border-radius: 999px; }
    .lock-badge.red { background: #fee2e2; color: #991b1b; }
    .lock-badge.slate { background: #e2e8f0; color: #475569; }
    .occ-badge { display: inline-flex; align-items: center; gap: 0.35rem; font-size: 0.78rem; font-weight: 700; color: #059669; }
    .event-card h4 { margin: 0.15rem 0 0; font-size: 1.08rem; color: #0f172a; }
    .ev-meta { margin: 0; font-size: 0.82rem; color: #64748b; }
    .ev-actions { display: flex; flex-wrap: wrap; gap: 0.45rem; margin-top: 0.5rem; }
    .btn-open { background: #0f172a; color: #ffffff; text-decoration: none; padding: 0.48rem 0.85rem; border-radius: 8px; font-size: 0.82rem; font-weight: 700; }
    .btn-sec { background: #f8fafc; color: #0f172a; text-decoration: none; border: 1px solid #cbd5e1; padding: 0.46rem 0.75rem; border-radius: 8px; font-size: 0.8rem; font-weight: 600; }
    .empty-card { grid-column: 1 / -1; background: #ffffff; border: 2px dashed #cbd5e1; border-radius: 16px; padding: 2.25rem; text-align: center; color: #64748b; }
    .empty-card strong { display: block; color: #0f172a; font-size: 1.05rem; margin-bottom: 0.3rem; }
    .modal-backdrop { position: fixed; inset: 0; background: rgba(15, 23, 42, 0.62); backdrop-filter: blur(4px); display: flex; align-items: center; justify-content: center; padding: 1rem; z-index: 1000; }
    .modal-card { width: 100%; max-width: 940px; max-height: 92vh; overflow-y: auto; background: #ffffff; border-radius: 20px; padding: 1.5rem; box-shadow: var(--sp-shadow-lg); }
    .modal-head { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 1rem; }
    .modal-head h3 { margin: 0; font-size: 1.25rem; }
    .modal-head p { margin: 0.25rem 0 0; font-size: 0.84rem; color: #64748b; }
    .close-btn { background: #f1f5f9; border: none; width: 34px; height: 34px; border-radius: 999px; font-size: 1.35rem; color: #475569; }
    .license-box { background: linear-gradient(135deg, #f8fafc 0%, #eff6ff 100%); border: 1px solid #bfdbfe; border-radius: 12px; padding: 0.95rem 1rem; margin-bottom: 1.15rem; }
    .license-row { display: flex; gap: 0.55rem; margin-top: 0.55rem; }
    .license-row input { flex: 1; padding: 0.6rem 0.8rem; border: 1.5px solid #cbd5e1; border-radius: 9px; text-transform: uppercase; font-weight: 700; letter-spacing: 0.04em; background: #ffffff; }
    .plans-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 0.85rem; }
    .plan-card { position: relative; border: 1.5px solid #e2e8f0; border-radius: 14px; padding: 1.05rem; display: flex; flex-direction: column; gap: 0.55rem; background: #ffffff; }
    .plan-card.popular { border-color: #2563eb; box-shadow: 0 10px 26px rgba(37, 99, 235, 0.14); }
    .plan-card.current { border: 2px solid #10b981; background: #f0fdf4; }
    .pop-badge { align-self: flex-start; background: #2563eb; color: #ffffff; font-size: 0.66rem; font-weight: 800; padding: 0.16rem 0.5rem; border-radius: 999px; letter-spacing: 0.05em; }
    .plan-card h4 { margin: 0; font-size: 1rem; }
    .price { font-family: var(--sp-font-display); font-size: 1.45rem; font-weight: 700; color: #0f172a; }
    .price small { font-family: var(--sp-font-sans); font-size: 0.78rem; color: #64748b; font-weight: 600; }
    .plan-card ul { list-style: none; margin: 0; padding: 0; font-size: 0.8rem; color: #334155; display: flex; flex-direction: column; gap: 0.3rem; flex: 1; }
    .manual-hint { font-size: 0.76rem; color: #475569; background: #f8fafc; border: 1px solid #e2e8f0; padding: 0.5rem; border-radius: 8px; text-align: center; }
  `]
})
export class HostDashboardComponent implements OnInit {
  auth = inject(HostAuthService);
  private ADSQuizMaster = inject(ADSQuizMasterSocketService);
  private router = inject(Router);

  readonly brand = BRAND;

  events = signal<EventItem[]>([]);
  creating = signal(false);
  error = signal<string | null>(null);
  notice = signal<string | null>(null);

  billingOpen = signal(false);
  billingError = signal<string | null>(null);
  billingSuccess = signal<string | null>(null);
  redeeming = signal(false);
  payingPlan = signal<string | null>(null);

  title = '';
  passcode = '';
  moderationEnabled = false;
  licenseCode = '';

  canUseModeration = computed(() => Boolean(this.auth.entitlement()?.plan.features.moderation));
  canUsePasscode = computed(() => Boolean(this.auth.entitlement()?.plan.features.passcodeLock));
  paidPlans = computed(() => this.auth.plans().filter((p) => p.code !== 'free'));
  liveRoomCount = computed(() => this.events().filter((e) => e.status === 'live').length);
  totalLiveParticipants = computed(() =>
    this.events().reduce((acc, e) => acc + Number(e.liveParticipants || 0), 0)
  );

  async ngOnInit(): Promise<void> {
    await this.auth.restoreSession();
    await this.loadEvents();
  }

  async loadEvents(): Promise<void> {
    try {
      this.events.set(await this.ADSQuizMaster.listHostEvents());
    } catch (err: any) {
      this.error.set(err?.error?.error || 'Could not load events.');
    }
  }

  async createEvent(): Promise<void> {
    if (!this.title.trim()) return;
    this.error.set(null);
    this.creating.set(true);
    try {
      const created = await this.ADSQuizMaster.createEvent(
        this.title.trim(),
        this.canUseModeration() ? this.moderationEnabled : false,
        this.canUsePasscode() ? this.passcode.trim() : ''
      );
      this.title = '';
      this.passcode = '';
      this.events.update((list) => [created, ...list]);
      await this.router.navigate(['/host', created.joinCode]);
    } catch (err: any) {
      this.error.set(err?.error?.error || 'Could not create event.');
      if (err?.status === 402) this.billingOpen.set(true);
    } finally {
      this.creating.set(false);
    }
  }

  async copyJoinLink(code: string): Promise<void> {
    const link = `${window.location.origin}/join/${code}`;
    try {
      await navigator.clipboard.writeText(link);
      this.flashNotice(`Copied participant link: ${link}`);
    } catch {
      this.flashNotice(`Share this link: ${link}`);
    }
  }

  async redeemKey(): Promise<void> {
    this.billingError.set(null);
    this.billingSuccess.set(null);
    this.redeeming.set(true);
    try {
      const ent = await this.auth.redeemLicenseKey(this.licenseCode.trim());
      this.licenseCode = '';
      this.billingSuccess.set(`Activated ${ent.plan.label}! Capacity upgraded to ${ent.plan.maxParticipants} live participants.`);
      this.flashNotice(`Plan upgraded to ${ent.plan.label}.`);
    } catch (err: any) {
      this.billingError.set(err?.error?.error || 'Could not redeem license key.');
    } finally {
      this.redeeming.set(false);
    }
  }

  async payWithRazorpay(plan: PlanDefinition): Promise<void> {
    this.billingError.set(null);
    this.billingSuccess.set(null);
    this.payingPlan.set(plan.code);
    try {
      const order = await this.auth.createRazorpayOrder(plan.code);
      if (!window.Razorpay) {
        throw new Error('Razorpay checkout script is still loading. Try again in 2 seconds.');
      }

      const rzp = new window.Razorpay({
        key: order.razorpayKeyId,
        amount: order.amountPaise,
        currency: order.currency,
        name: `${this.brand.productName} · ${this.brand.companyName}`,
        description: order.planLabel,
        order_id: order.razorpayOrderId,
        prefill: {
          name: this.auth.host()?.name || '',
          email: this.auth.host()?.email || ''
        },
        handler: async (resp: any) => {
          try {
            const ent = await this.auth.verifyRazorpayPayment({
              orderId: order.orderId,
              razorpayPaymentId: resp.razorpay_payment_id,
              razorpaySignature: resp.razorpay_signature
            });
            this.billingSuccess.set(`Payment verified! ${ent.plan.label} is now active.`);
            this.flashNotice(`Plan upgraded to ${ent.plan.label}.`);
          } catch (vErr: any) {
            this.billingError.set(vErr?.error?.error || 'Payment verification failed. Webhook will reconcile shortly.');
          }
        }
      });
      rzp.open();
    } catch (err: any) {
      this.billingError.set(err?.error?.error || err?.message || 'Checkout failed.');
    } finally {
      this.payingPlan.set(null);
    }
  }

  private flashNotice(msg: string): void {
    this.notice.set(msg);
    setTimeout(() => {
      if (this.notice() === msg) this.notice.set(null);
    }, 4500);
  }

  formatDate(iso: string): string {
    try {
      return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
    } catch {
      return iso;
    }
  }

  logout(): void {
    this.auth.logout();
    this.ADSQuizMaster.refreshSocketAuth();
    this.router.navigateByUrl('/login');
  }
}
