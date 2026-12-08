import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { HostAuthService, PlanDefinition } from '../services/host-auth.service';
import { ADSQuizMasterSocketService, EventItem } from '../services/ADSQuizMaster-socket.service';

declare global {
  interface Window {
    Razorpay?: new (opts: Record<string, unknown>) => { open: () => void };
  }
}

@Component({
  selector: 'app-host-dashboard',
  standalone: true,
  imports: [FormsModule, RouterLink],
  template: `
    <div class="dash-shell">
      <header class="topbar">
        <div>
          <h1>ADSQuizMaster Host Studio</h1>
          <small>{{ auth.host()?.name }} ({{ auth.host()?.email }})</small>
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
            Plans &amp; License Key
          </button>
          <button type="button" class="ghost-btn" (click)="logout()">Sign Out</button>
        </div>
      </header>

      @if (error()) {
        <div class="error-toast">{{ error() }}</div>
      }
      @if (notice()) {
        <div class="notice-ok">{{ notice() }}</div>
      }

      <form (ngSubmit)="createEvent()" class="create-card">
        <h3>Create New Live Session</h3>
        <div class="create-grid">
          <input
            [(ngModel)]="title"
            name="title"
            maxlength="120"
            placeholder="Event title (e.g. Agile Workshop Q&A & Quiz)"
            required />
          <input
            [(ngModel)]="passcode"
            name="passcode"
            maxlength="12"
            [disabled]="!canUsePasscode()"
            [placeholder]="canUsePasscode() ? 'Optional room passcode (e.g. 4821)' : 'Room passcode (Paid plan)'" />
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
            {{ creating() ? 'Creating...' : '+ Launch Room' }}
          </button>
        </div>
      </form>

      <section class="events-section">
        <h3>Your Rooms &amp; Co-Hosted Sessions ({{ events().length }})</h3>
        <div class="events-grid">
          @for (ev of events(); track ev._id) {
            <article class="event-card">
              <div class="ev-head">
                <div>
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
                </div>
                <span class="occ-badge">{{ ev.liveParticipants || 0 }} online</span>
              </div>

              <h4>{{ ev.title }}</h4>
              <p class="ev-meta">
                {{ ev.moderationEnabled ? 'Moderated Q&A' : 'Open Q&A' }} · Theme: {{ ev.themeMode }}
              </p>

              <div class="ev-actions">
                <a [routerLink]="['/host', ev.joinCode]" class="btn-open">Open Host Console</a>
                <a [routerLink]="['/present', ev.joinCode]" target="_blank" class="btn-sec">Present Mode ↗</a>
                <a [routerLink]="['/join', ev.joinCode]" target="_blank" class="btn-sec">Join Link ↗</a>
              </div>
            </article>
          } @empty {
            <p class="empty">No events yet. Create your first room above.</p>
          }
        </div>
      </section>

      @if (billingOpen()) {
        <div class="modal-backdrop" (click)="billingOpen.set(false)">
          <div class="modal-card" (click)="$event.stopPropagation()">
            <div class="modal-head">
              <div>
                <h3>Plans, Capacity &amp; License Activation</h3>
                <p>Free Starter: 50 live participants, 2 active rooms, 3 polls/room. All limits are server-enforced.</p>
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
              <strong>Have a License Key (from UPI / Bank Transfer / Invoice)?</strong>
              <div class="license-row">
                <input
                  [(ngModel)]="licenseCode"
                  name="licKey"
                  placeholder="AAYAM-PASS-XXXX-XXXX" />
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
                <article class="plan-card" [class.current]="auth.entitlement()?.tier === p.code">
                  <h4>{{ p.label }}</h4>
                  <div class="price">₹{{ p.priceInr.toLocaleString('en-IN') }} <small>/ {{ p.durationDays }}d</small></div>
                  <ul>
                    <li>Up to <strong>{{ p.maxParticipants }}</strong> live participants</li>
                    <li>Up to {{ p.maxActiveEvents }} active rooms · {{ p.maxPollsPerEvent }} polls/room</li>
                    <li>Moderated Q&amp;A + Auto-Quiz + Bulk CSV</li>
                    <li>Full Scorecard &amp; Q&amp;A CSV Exports</li>
                    <li>Custom Branding, Passcode &amp; {{ p.maxCoHosts }} Co-Hosts</li>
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
                      Pay via UPI / Invoice to receive a single-use License Key.
                    </div>
                  }
                </article>
              }
            </div>
          </div>
        </div>
      }
    </div>
  `,
  styles: [`
    .dash-shell { max-width: 1120px; margin: 0 auto; padding: 1.25rem; }
    .topbar {
      background: #0f172a;
      color: #f8fafc;
      padding: 1rem 1.25rem;
      border-radius: 14px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.75rem;
      margin-bottom: 1.2rem;
    }
    .topbar h1 { margin: 0; font-size: 1.25rem; }
    .topbar small { color: #94a3b8; font-size: 0.8rem; }
    .top-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 0.5rem; }
    .plan-pill {
      background: #1e293b;
      color: #cbd5e1;
      border: 1px solid #334155;
      padding: 0.35rem 0.7rem;
      border-radius: 999px;
      font-size: 0.78rem;
      font-weight: 700;
    }
    .plan-pill.pro { background: #064e3b; color: #a7f3d0; border-color: #10b981; }
    .upgrade-btn {
      background: #f59e0b;
      color: #1c1917;
      border: none;
      border-radius: 8px;
      padding: 0.48rem 0.85rem;
      font-weight: 800;
      font-size: 0.82rem;
    }
    .ghost-btn {
      background: transparent;
      color: #cbd5e1;
      border: 1px solid #475569;
      border-radius: 8px;
      padding: 0.46rem 0.8rem;
      font-size: 0.82rem;
      font-weight: 600;
    }
    .notice-ok {
      background: #d1fae5;
      color: #065f46;
      padding: 0.7rem 0.95rem;
      border-radius: 10px;
      font-size: 0.86rem;
      font-weight: 600;
      margin-bottom: 1rem;
    }
    .create-card {
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 14px;
      padding: 1.15rem;
      margin-bottom: 1.25rem;
    }
    .create-card h3 { margin: 0 0 0.85rem; font-size: 1.05rem; }
    .create-grid { display: grid; grid-template-columns: 1.5fr 1fr; gap: 0.65rem; }
    @media (max-width: 680px) { .create-grid { grid-template-columns: 1fr; } }
    .create-grid input {
      padding: 0.65rem 0.85rem;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      font-size: 0.92rem;
    }
    .create-grid input:disabled { background: #f1f5f9; color: #94a3b8; }
    .create-foot {
      margin-top: 0.85rem;
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.65rem;
    }
    .mod-check { display: inline-flex; align-items: center; gap: 0.45rem; font-size: 0.88rem; font-weight: 600; cursor: pointer; }
    .mod-check.locked { color: #94a3b8; cursor: not-allowed; }
    .mod-check em { font-style: normal; color: #d97706; font-size: 0.78rem; }
    .primary-btn {
      background: #0284c7;
      color: #ffffff;
      border: none;
      border-radius: 8px;
      padding: 0.62rem 1.15rem;
      font-weight: 700;
      font-size: 0.88rem;
    }
    .primary-btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .events-section h3 { margin: 0 0 0.8rem; font-size: 1.05rem; }
    .events-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(310px, 1fr)); gap: 0.9rem; }
    .event-card {
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 12px;
      padding: 1rem;
      display: flex;
      flex-direction: column;
      gap: 0.55rem;
    }
    .ev-head { display: flex; justify-content: space-between; align-items: center; gap: 0.4rem; }
    .code-badge { background: #0f172a; color: #ffffff; font-size: 0.78rem; font-weight: 800; padding: 0.18rem 0.55rem; border-radius: 999px; margin-right: 0.3rem; }
    .role-badge { background: #e0f2fe; color: #0369a1; font-size: 0.74rem; font-weight: 700; padding: 0.15rem 0.5rem; border-radius: 999px; margin-right: 0.3rem; }
    .lock-badge { background: #fef3c7; color: #92400e; font-size: 0.74rem; font-weight: 700; padding: 0.15rem 0.5rem; border-radius: 999px; margin-right: 0.3rem; }
    .lock-badge.red { background: #fee2e2; color: #991b1b; }
    .occ-badge { font-size: 0.78rem; font-weight: 700; color: #059669; }
    .event-card h4 { margin: 0; font-size: 1.02rem; }
    .ev-meta { margin: 0; font-size: 0.82rem; color: #64748b; }
    .ev-actions { display: flex; flex-wrap: wrap; gap: 0.45rem; margin-top: 0.3rem; }
    .btn-open { background: #0284c7; color: #ffffff; text-decoration: none; padding: 0.45rem 0.8rem; border-radius: 7px; font-size: 0.82rem; font-weight: 700; }
    .btn-sec { background: #f1f5f9; color: #0f172a; text-decoration: none; border: 1px solid #cbd5e1; padding: 0.43rem 0.72rem; border-radius: 7px; font-size: 0.8rem; font-weight: 600; }
    .empty { color: #64748b; }
    .modal-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(15, 23, 42, 0.58);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 1rem;
      z-index: 1000;
    }
    .modal-card {
      width: 100%;
      max-width: 900px;
      max-height: 92vh;
      overflow-y: auto;
      background: #ffffff;
      border-radius: 16px;
      padding: 1.4rem;
    }
    .modal-head { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 1rem; }
    .modal-head h3 { margin: 0; font-size: 1.15rem; }
    .modal-head p { margin: 0.2rem 0 0; font-size: 0.82rem; color: #64748b; }
    .close-btn { background: none; border: none; font-size: 1.5rem; color: #64748b; }
    .license-box {
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 10px;
      padding: 0.9rem;
      margin-bottom: 1rem;
    }
    .license-row { display: flex; gap: 0.55rem; margin-top: 0.5rem; }
    .license-row input { flex: 1; padding: 0.55rem 0.75rem; border: 1px solid #cbd5e1; border-radius: 8px; text-transform: uppercase; font-weight: 700; }
    .plans-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 0.75rem; }
    .plan-card {
      border: 1px solid #cbd5e1;
      border-radius: 12px;
      padding: 0.95rem;
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
    }
    .plan-card.current { border: 2px solid #10b981; background: #f0fdf4; }
    .plan-card h4 { margin: 0; font-size: 0.98rem; }
    .price { font-size: 1.35rem; font-weight: 800; color: #0f172a; }
    .price small { font-size: 0.8rem; color: #64748b; font-weight: 600; }
    .plan-card ul { margin: 0; padding-left: 1.1rem; font-size: 0.8rem; color: #334155; display: flex; flex-direction: column; gap: 0.25rem; flex: 1; }
    .manual-hint { font-size: 0.76rem; color: #64748b; background: #f8fafc; padding: 0.45rem; border-radius: 6px; text-align: center; }
  `]
})
export class HostDashboardComponent implements OnInit {
  auth = inject(HostAuthService);
  private ADSQuizMaster = inject(ADSQuizMasterSocketService);
  private router = inject(Router);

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

  async redeemKey(): Promise<void> {
    this.billingError.set(null);
    this.billingSuccess.set(null);
    this.redeeming.set(true);
    try {
      const ent = await this.auth.redeemLicenseKey(this.licenseCode.trim());
      this.licenseCode = '';
      this.billingSuccess.set(`Activated ${ent.plan.label}! Capacity upgraded to ${ent.plan.maxParticipants} live participants.`);
      this.notice.set(`Plan upgraded to ${ent.plan.label}.`);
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
        name: 'ADSQuizMaster',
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
            this.notice.set(`Plan upgraded to ${ent.plan.label}.`);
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
