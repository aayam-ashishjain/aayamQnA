import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { BRAND } from '../brand.config';
import { ADSQuizMasterSocketService, PollItem } from '../services/ADSQuizMaster-socket.service';
import { QuizBuilderComponent } from './quiz-builder.component';
import { BrandFooterComponent } from './brand-footer.component';

interface PollFormatOption {
  type: PollItem['type'];
  icon: string;
  label: string;
  hint: string;
  pro?: boolean;
}

@Component({
  selector: 'app-host-console',
  standalone: true,
  imports: [FormsModule, RouterLink, QuizBuilderComponent, BrandFooterComponent],
  template: `
    <div class="page-wrap">
      <div class="console-shell">
        <header class="console-header">
          <div class="head-left">
            <a routerLink="/dashboard" class="back-link">← {{ brand.productName }} Dashboard</a>
            <h1>
              {{ ADSQuizMaster.eventTitle() || 'Host Console' }}
              <span class="code-chip">#{{ ADSQuizMaster.joinCode() }}</span>
            </h1>
            <div class="meta-bar">
              <span class="occ-pill">
                <span class="live-pulse-dot"></span>
                {{ ADSQuizMaster.liveParticipants() }} / {{ ADSQuizMaster.ownerPlan()?.maxParticipants || 50 }} live
              </span>
              <span class="meta-chip">Unique Joined: {{ ADSQuizMaster.analytics().uniqueParticipants }}</span>
              <span class="meta-chip">Total Votes: {{ ADSQuizMaster.analytics().totalVotes }}</span>
              <span class="meta-chip">{{ ADSQuizMaster.ownerPlan()?.label || 'Free Starter' }}</span>
            </div>
          </div>

          <div class="head-actions">
            <button type="button" (click)="copyJoinUrl()" class="btn ghost">Copy Join Link</button>
            <a [routerLink]="['/present', ADSQuizMaster.joinCode()]" target="_blank" class="btn primary">Present Stage ↗</a>
            <button type="button" (click)="exportQa()" class="btn secondary">↓ Q&amp;A CSV</button>
            <button type="button" (click)="exportPolls()" class="btn secondary">↓ Polls CSV</button>
          </div>
        </header>

        @if (ADSQuizMaster.errorBanner(); as err) {
          <div class="error-toast">{{ err }}</div>
        }
        @if (consoleNotice()) {
          <div class="ok-toast">{{ consoleNotice() }}</div>
        }

        <nav class="console-tabs">
          <button type="button" [class.active]="tab() === 'qa'" (click)="tab.set('qa')">
            💬 Q&amp;A Moderation <span class="tab-cnt">{{ pending().length }} / {{ live().length }}</span>
          </button>
          <button type="button" [class.active]="tab() === 'polls'" (click)="tab.set('polls')">
            📊 Live Polls <span class="tab-cnt">{{ nonQuizPolls().length }}</span>
          </button>
          <button type="button" [class.active]="tab() === 'quiz'" (click)="tab.set('quiz')">
            🏆 Quiz Studio <span class="tab-cnt">{{ quizCount() }}</span>
          </button>
          <button type="button" [class.active]="tab() === 'settings'" (click)="openSettingsTab()">
            🎨 Branding, Co-Hosts &amp; Security
          </button>
        </nav>

        @if (tab() === 'qa') {
          <div class="qa-columns">
            <section class="panel">
              <div class="panel-head">
                <h3>Pending Approval</h3>
                <span class="badge amber">{{ pending().length }}</span>
              </div>
              @for (q of pending(); track q._id) {
                <article class="q-item pending">
                  <p>{{ q.text }}</p>
                  <small>Asked by {{ q.authorName }}</small>
                  <div class="btn-row">
                    <button type="button" class="btn-ok" (click)="ADSQuizMaster.moderateQuestion(q._id, 'approved')">✓ Approve</button>
                    <button type="button" class="btn-del" (click)="ADSQuizMaster.moderateQuestion(q._id, 'archived')">Dismiss</button>
                  </div>
                </article>
              } @empty {
                <p class="muted">Moderation queue is clear.</p>
              }
            </section>

            <section class="panel">
              <div class="panel-head">
                <h3>Live Audience Questions</h3>
                <span class="badge blue">{{ live().length }}</span>
              </div>
              @for (q of live(); track q._id) {
                <article class="q-item" [class.highlighted]="q.isHighlighted">
                  <div class="q-top">
                    <p>{{ q.text }}</p>
                    <span class="up-pill">▲ {{ q.upvotes }}</span>
                  </div>
                  <small>{{ q.authorName }}</small>
                  <div class="btn-row">
                    <button type="button" [class.btn-star]="q.isHighlighted" (click)="ADSQuizMaster.moderateQuestion(q._id, undefined, !q.isHighlighted)">
                      {{ q.isHighlighted ? '★ On Stage' : '☆ Highlight on Stage' }}
                    </button>
                    <button type="button" (click)="ADSQuizMaster.moderateQuestion(q._id, 'answered', false)">Mark Answered</button>
                    <button type="button" class="btn-del" (click)="ADSQuizMaster.moderateQuestion(q._id, 'archived', false)">Archive</button>
                  </div>
                </article>
              } @empty {
                <p class="muted">No approved audience questions yet.</p>
              }
            </section>
          </div>
        }

        @if (tab() === 'polls') {
          <div class="polls-grid">
            <form (ngSubmit)="createPoll()" class="panel poll-form">
              <h3>Create Live Poll</h3>

              <div class="format-picker">
                @for (fmt of pollFormats; track fmt.type) {
                  <button
                    type="button"
                    class="fmt-card"
                    [class.active]="pollType === fmt.type"
                    (click)="pollType = fmt.type">
                    <span class="fmt-ico">{{ fmt.icon }}</span>
                    <div>
                      <strong>
                        {{ fmt.label }}
                        @if (fmt.pro) { <em class="pro-mini">Pro</em> }
                      </strong>
                      <small>{{ fmt.hint }}</small>
                    </div>
                  </button>
                }
              </div>

              <label>
                <span>Poll Question</span>
                <textarea [(ngModel)]="pollQuestion" name="pq" rows="2" placeholder="Ask your audience..." required></textarea>
              </label>

              @if (pollType === 'multiple_choice' || pollType === 'ranking') {
                <label>
                  <span>Choices (one per line)</span>
                  <textarea [(ngModel)]="optionsText" name="opts" rows="4" placeholder="Choice 1&#10;Choice 2&#10;Choice 3"></textarea>
                </label>
              }

              <button type="submit" class="btn primary full-btn" [disabled]="creatingPoll()">
                {{ creatingPoll() ? 'Saving...' : '+ Add Poll to Queue' }}
              </button>
            </form>

            <section class="panel">
              <div class="panel-head">
                <h3>Configured Polls</h3>
                <span class="badge blue">{{ nonQuizPolls().length }}</span>
              </div>
              @for (p of nonQuizPolls(); track p._id) {
                <article class="poll-row" [class.live]="p.status === 'active'">
                  <div class="poll-row-head">
                    <div>
                      <span class="type-tag">{{ p.type }}</span>
                      <span class="state-tag" [class.active]="p.status === 'active'">{{ p.status }}</span>
                    </div>
                    <button type="button" class="text-danger" (click)="ADSQuizMaster.deletePoll(p._id)">Delete</button>
                  </div>
                  <p class="poll-q">{{ p.question }}</p>
                  <div class="btn-row">
                    <button type="button" class="btn-ok" (click)="ADSQuizMaster.setPollState(p._id, 'active', true)">▶ Launch Live</button>
                    <button type="button" (click)="ADSQuizMaster.setPollState(p._id, 'active', false)">Live (Hidden)</button>
                    <button type="button" (click)="ADSQuizMaster.setPollState(p._id, 'locked', true)">Lock &amp; Reveal</button>
                    <button type="button" (click)="ADSQuizMaster.setPollState(p._id, 'draft', false)">Hide</button>
                  </div>
                </article>
              } @empty {
                <p class="muted">No polls yet. Pick a format on the left to create one.</p>
              }
            </section>
          </div>
        }

        @if (tab() === 'quiz') {
          <app-quiz-builder></app-quiz-builder>
        }

        @if (tab() === 'settings') {
          <div class="settings-grid">
            <form (ngSubmit)="saveSettings()" class="panel settings-form">
              <h3>Event Branding &amp; Access Controls</h3>

              <div class="two-col">
                <label>
                  <span>Brand Accent Color (Pro)</span>
                  <div class="color-row">
                    <input type="color" [(ngModel)]="settingsForm.brandColor" name="bColor" class="color-input" />
                    <span class="color-hex">{{ settingsForm.brandColor }}</span>
                  </div>
                </label>
                <label>
                  <span>Stage &amp; Participant Theme (Pro)</span>
                  <select [(ngModel)]="settingsForm.themeMode" name="tMode">
                    <option value="light">Light Clean</option>
                    <option value="dark">Dark Executive</option>
                  </select>
                </label>
              </div>

              <label>
                <span>Brand Logo URL (https:// PNG/SVG · Pro)</span>
                <input [(ngModel)]="settingsForm.brandLogoUrl" name="bLogo" placeholder="https://yourcompany.com/logo.png" />
              </label>

              <label>
                <span>Welcome Banner Message (Pro)</span>
                <input [(ngModel)]="settingsForm.welcomeMessage" name="wMsg" maxlength="180" placeholder="Welcome to our live workshop!" />
              </label>

              <label>
                <span>Room Passcode (leave blank to keep current · Pro)</span>
                <input [(ngModel)]="settingsForm.passcode" name="rPass" maxlength="12" placeholder="Optional 4-8 character passcode" />
              </label>

              <div class="toggles">
                <label class="chk"><input type="checkbox" [(ngModel)]="settingsForm.moderationEnabled" name="sMod" /> Pre-moderate Q&amp;A (Pro)</label>
                <label class="chk"><input type="checkbox" [(ngModel)]="settingsForm.isLocked" name="sLock" /> Lock room to new joins (Pro)</label>
                <label class="chk"><input type="checkbox" [(ngModel)]="settingsForm.allowAnonymousQa" name="sAnon" /> Allow anonymous Q&amp;A questions</label>
                <label class="chk"><input type="checkbox" [(ngModel)]="settingsForm.profanityFilter" name="sProf" /> Enable profanity &amp; spam-link filter</label>
                <label class="chk"><input type="checkbox" [(ngModel)]="settingsForm.reactionsEnabled" name="sReact" /> Enable live stage emoji reactions</label>
              </div>

              <div class="btn-row">
                <button type="submit" class="btn primary" [disabled]="savingSettings()">
                  {{ savingSettings() ? 'Saving...' : 'Save Settings Live' }}
                </button>
                @if (ADSQuizMaster.currentEvent()?.hasPasscode) {
                  <button type="button" class="btn-del" (click)="clearPasscode()">Remove Passcode</button>
                }
                <button type="button" (click)="toggleEventEnded()">
                  {{ ADSQuizMaster.currentEvent()?.status === 'ended' ? 'Re-open Room' : 'End Room (Frees Slot)' }}
                </button>
              </div>
            </form>

            <div class="right-col">
              <section class="panel">
                <h3>Co-Host Moderators (Pro)</h3>
                <p class="muted-sm">Invite a colleague by email to screen Q&amp;A and launch polls with you.</p>
                <div class="cohost-add">
                  <input [(ngModel)]="cohostEmail" name="coEmail" type="email" placeholder="colleague@company.com" />
                  <button type="button" class="btn primary" (click)="addCoHost()">Invite</button>
                </div>
                <ul class="cohost-list">
                  @for (c of cohosts(); track c.id) {
                    <li>
                      <span>{{ c.email }}</span>
                      <button type="button" class="text-danger" (click)="deleteCoHost(c.id)">Remove</button>
                    </li>
                  } @empty {
                    <li class="muted-sm">No co-hosts invited yet.</li>
                  }
                </ul>
              </section>

              <section class="panel">
                <h3>Slide Deck / OBS Embed Mode</h3>
                <p class="muted-sm">Paste this clean borderless iframe into OBS, Zoom, or web slide decks:</p>
                <code class="embed-code">{{ embedSnippet() }}</code>
                <button type="button" class="btn secondary" (click)="copyEmbed()">Copy Embed Snippet</button>
              </section>
            </div>
          </div>
        }
      </div>

      <app-brand-footer></app-brand-footer>
    </div>
  `,
  styles: [`
    .page-wrap { min-height: 100vh; display: flex; flex-direction: column; justify-content: space-between; background: linear-gradient(180deg, #e2e8f0 0%, #f1f5f9 180px, #f8fafc 100%); }
    .console-shell { max-width: 1200px; width: 100%; margin: 0 auto; padding: 1.25rem; }
    .console-header {
      background: linear-gradient(135deg, #0f172a 0%, #1e293b 100%);
      color: #f8fafc;
      padding: 1.1rem 1.35rem;
      border-radius: 18px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.9rem;
      margin-bottom: 1.1rem;
      box-shadow: var(--sp-shadow-md);
    }
    .back-link { color: #38bdf8; text-decoration: none; font-size: 0.8rem; font-weight: 700; }
    .console-header h1 { margin: 0.25rem 0 0.45rem; font-size: 1.35rem; display: flex; align-items: center; flex-wrap: wrap; gap: 0.5rem; }
    .code-chip { background: rgba(56, 189, 248, 0.16); color: #38bdf8; font-size: 0.9rem; padding: 0.14rem 0.6rem; border-radius: 999px; font-family: var(--sp-font-sans); }
    .meta-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 0.45rem; font-size: 0.78rem; }
    .occ-pill { display: inline-flex; align-items: center; gap: 0.35rem; background: rgba(16, 185, 129, 0.18); color: #6ee7b7; padding: 0.2rem 0.6rem; border-radius: 999px; font-weight: 800; }
    .meta-chip { background: rgba(255, 255, 255, 0.08); color: #cbd5e1; padding: 0.2rem 0.58rem; border-radius: 999px; font-weight: 600; }
    .head-actions { display: flex; flex-wrap: wrap; gap: 0.45rem; }
    .btn { border-radius: 9px; padding: 0.52rem 0.9rem; font-size: 0.82rem; font-weight: 700; text-decoration: none; border: none; display: inline-flex; align-items: center; justify-content: center; }
    .btn.primary { background: linear-gradient(135deg, #2563eb 0%, #0284c7 100%); color: #ffffff; box-shadow: 0 6px 16px rgba(37, 99, 235, 0.28); }
    .btn.secondary { background: rgba(255, 255, 255, 0.08); color: #f8fafc; border: 1px solid rgba(255, 255, 255, 0.16); }
    .btn.ghost { background: rgba(56, 189, 248, 0.14); color: #7dd3fc; border: 1px solid rgba(56, 189, 248, 0.3); }
    .full-btn { width: 100%; padding: 0.7rem; }
    .ok-toast { background: linear-gradient(135deg, #ecfdf5 0%, #d1fae5 100%); color: #065f46; border: 1px solid #6ee7b7; padding: 0.68rem 0.95rem; border-radius: 12px; font-size: 0.86rem; font-weight: 600; margin-bottom: 0.9rem; }
    .console-tabs { display: flex; gap: 0.45rem; overflow-x: auto; margin-bottom: 1.1rem; padding-bottom: 0.2rem; }
    .console-tabs button {
      display: inline-flex;
      align-items: center;
      gap: 0.45rem;
      background: #ffffff;
      border: 1.5px solid #e2e8f0;
      border-radius: 12px;
      padding: 0.62rem 1rem;
      font-weight: 700;
      font-size: 0.86rem;
      color: #475569;
      white-space: nowrap;
      box-shadow: var(--sp-shadow-sm);
    }
    .console-tabs button.active { background: #0f172a; color: #ffffff; border-color: #0f172a; }
    .tab-cnt { background: rgba(100, 116, 139, 0.15); padding: 0.1rem 0.45rem; border-radius: 999px; font-size: 0.74rem; }
    .console-tabs button.active .tab-cnt { background: rgba(56, 189, 248, 0.25); color: #7dd3fc; }
    .qa-columns, .polls-grid, .settings-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 1.05rem; align-items: start; }
    @media (max-width: 860px) { .qa-columns, .polls-grid, .settings-grid { grid-template-columns: 1fr; } }
    .panel { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 1.15rem; box-shadow: var(--sp-shadow-sm); }
    .panel-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.85rem; }
    .panel h3 { margin: 0 0 0.8rem; font-size: 1.04rem; }
    .panel-head h3 { margin: 0; }
    .badge { font-size: 0.76rem; font-weight: 800; padding: 0.16rem 0.58rem; border-radius: 999px; }
    .badge.amber { background: #fef3c7; color: #92400e; }
    .badge.blue { background: #dbeafe; color: #1d4ed8; }
    .q-item { border: 1px solid #e2e8f0; border-left: 4px solid #cbd5e1; border-radius: 11px; padding: 0.85rem; margin-bottom: 0.7rem; background: #f8fafc; }
    .q-item.pending { border-left-color: #f59e0b; background: #fffbeb; }
    .q-item.highlighted { border: 1.5px solid #2563eb; border-left: 5px solid #2563eb; background: #eff6ff; }
    .q-item p { margin: 0 0 0.35rem; font-weight: 600; line-height: 1.4; }
    .q-top { display: flex; justify-content: space-between; gap: 0.5rem; }
    .up-pill { background: #dbeafe; color: #1d4ed8; font-weight: 800; font-size: 0.8rem; padding: 0.18rem 0.55rem; border-radius: 999px; height: fit-content; }
    .btn-row { display: flex; flex-wrap: wrap; gap: 0.4rem; margin-top: 0.6rem; }
    .btn-row button { background: #ffffff; border: 1px solid #cbd5e1; border-radius: 7px; padding: 0.38rem 0.7rem; font-size: 0.8rem; font-weight: 600; color: #1e293b; }
    .btn-row .btn-ok { background: #059669; color: #ffffff; border-color: #059669; }
    .btn-row .btn-star { background: #2563eb; color: #ffffff; border-color: #2563eb; }
    .btn-row .btn-del { background: #fef2f2; color: #b91c1c; border-color: #fca5a5; }
    .poll-form, .settings-form { display: flex; flex-direction: column; gap: 0.85rem; }
    .format-picker { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.5rem; }
    .fmt-card {
      display: flex;
      align-items: flex-start;
      gap: 0.55rem;
      padding: 0.6rem 0.7rem;
      border-radius: 10px;
      border: 1.5px solid #e2e8f0;
      background: #f8fafc;
      text-align: left;
    }
    .fmt-card.active { border-color: #2563eb; background: #eff6ff; box-shadow: 0 4px 12px rgba(37, 99, 235, 0.12); }
    .fmt-ico { font-size: 1.15rem; line-height: 1; margin-top: 0.1rem; }
    .fmt-card strong { display: block; font-size: 0.82rem; color: #0f172a; }
    .fmt-card small { display: block; font-size: 0.72rem; color: #64748b; }
    .pro-mini { font-style: normal; background: #fef3c7; color: #92400e; font-size: 0.65rem; padding: 0.08rem 0.35rem; border-radius: 999px; margin-left: 0.25rem; }
    .poll-form label, .settings-form label { display: flex; flex-direction: column; gap: 0.28rem; font-size: 0.82rem; font-weight: 700; color: #334155; }
    .poll-form input, .poll-form select, .poll-form textarea, .settings-form input, .settings-form select {
      padding: 0.6rem 0.75rem;
      border: 1.5px solid #cbd5e1;
      border-radius: 9px;
      font-size: 0.88rem;
      background: #f8fafc;
    }
    .color-row { display: flex; align-items: center; gap: 0.55rem; }
    .color-input { width: 52px; height: 38px; padding: 2px !important; cursor: pointer; }
    .color-hex { font-family: monospace; font-weight: 700; color: #334155; }
    .poll-row { border: 1px solid #e2e8f0; border-radius: 12px; padding: 0.85rem; margin-bottom: 0.7rem; background: #ffffff; }
    .poll-row.live { border: 2px solid #2563eb; background: #eff6ff; }
    .poll-row-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.4rem; }
    .type-tag, .state-tag { display: inline-block; font-size: 0.72rem; font-weight: 800; padding: 0.16rem 0.52rem; border-radius: 999px; margin-right: 0.35rem; background: #f1f5f9; color: #334155; text-transform: uppercase; }
    .state-tag.active { background: #d1fae5; color: #065f46; }
    .poll-q { margin: 0 0 0.55rem; font-weight: 700; font-size: 0.96rem; }
    .text-danger { background: none; border: none; color: #b91c1c; font-size: 0.8rem; font-weight: 700; }
    .two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 0.65rem; }
    .toggles { display: flex; flex-direction: column; gap: 0.5rem; }
    .chk { flex-direction: row !important; align-items: center; gap: 0.5rem !important; font-weight: 600 !important; background: #f8fafc; padding: 0.5rem 0.7rem; border-radius: 9px; border: 1px solid #e2e8f0; }
    .right-col { display: flex; flex-direction: column; gap: 1.05rem; }
    .cohost-add { display: flex; gap: 0.5rem; margin-bottom: 0.75rem; }
    .cohost-add input { flex: 1; padding: 0.55rem 0.75rem; border: 1.5px solid #cbd5e1; border-radius: 9px; }
    .cohost-list { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 0.45rem; }
    .cohost-list li { display: flex; justify-content: space-between; align-items: center; padding: 0.48rem 0.65rem; background: #f8fafc; border-radius: 8px; font-size: 0.86rem; }
    .embed-code { display: block; background: #0f172a; color: #38bdf8; padding: 0.78rem; border-radius: 10px; font-size: 0.76rem; word-break: break-all; margin: 0.5rem 0 0.7rem; }
    .muted, .muted-sm { color: #64748b; font-size: 0.86rem; margin: 0; }
    .muted-sm { font-size: 0.8rem; margin-bottom: 0.55rem; }
  `]
})
export class HostConsoleComponent implements OnInit {
  ADSQuizMaster = inject(ADSQuizMasterSocketService);
  private route = inject(ActivatedRoute);

  readonly brand = BRAND;
  readonly pollFormats: PollFormatOption[] = [
    { type: 'multiple_choice', icon: '☑️', label: 'Multiple Choice', hint: 'Classic live vote bars' },
    { type: 'word_cloud', icon: '☁️', label: 'Word Cloud', hint: 'Growing audience keywords' },
    { type: 'rating', icon: '⭐', label: 'Star Rating', hint: '1 to 5 star average' },
    { type: 'scale', icon: '📈', label: '1–10 Scale', hint: 'NPS / pulse check', pro: true },
    { type: 'ranking', icon: '🥇', label: 'Priority Rank', hint: 'Order top choices', pro: true },
    { type: 'open_text', icon: '✍️', label: 'Open Text', hint: 'Free-form ideas' }
  ];

  tab = signal<'qa' | 'polls' | 'quiz' | 'settings'>('qa');
  creatingPoll = signal(false);
  savingSettings = signal(false);
  consoleNotice = signal<string | null>(null);
  cohosts = signal<{ id: string; email: string; createdAt: string }[]>([]);

  pollType: PollItem['type'] = 'multiple_choice';
  pollQuestion = '';
  optionsText = '';
  cohostEmail = '';

  settingsForm = {
    brandColor: '#2563eb',
    brandLogoUrl: '',
    themeMode: 'light' as 'light' | 'dark',
    welcomeMessage: '',
    passcode: '',
    moderationEnabled: false,
    isLocked: false,
    allowAnonymousQa: true,
    profanityFilter: true,
    reactionsEnabled: true
  };

  pending = computed(() => this.ADSQuizMaster.questions().filter((q) => q.status === 'pending'));
  live = computed(() => this.ADSQuizMaster.questions().filter((q) => q.status === 'approved'));
  nonQuizPolls = computed(() => this.ADSQuizMaster.polls().filter((p) => p.type !== 'quiz'));
  quizCount = computed(() => this.ADSQuizMaster.polls().filter((p) => p.type === 'quiz').length);

  embedSnippet = computed(() => {
    const origin = window.location.origin;
    const url = `${origin}/present/${this.ADSQuizMaster.joinCode()}?embed=1`;
    return `<iframe src="${url}" width="100%" height="640" style="border:0;border-radius:12px;" allow="fullscreen"></iframe>`;
  });

  async ngOnInit(): Promise<void> {
    const code = this.route.snapshot.paramMap.get('code');
    if (code) {
      await this.ADSQuizMaster.joinRoom(code, 'host');
      this.syncSettingsForm();
    }
  }

  private syncSettingsForm(): void {
    const ev = this.ADSQuizMaster.currentEvent();
    if (!ev) return;
    this.settingsForm = {
      brandColor: ev.brandColor || '#2563eb',
      brandLogoUrl: ev.brandLogoUrl || '',
      themeMode: ev.themeMode || 'light',
      welcomeMessage: ev.welcomeMessage || '',
      passcode: '',
      moderationEnabled: ev.moderationEnabled,
      isLocked: ev.isLocked,
      allowAnonymousQa: ev.allowAnonymousQa,
      profanityFilter: ev.profanityFilter,
      reactionsEnabled: ev.reactionsEnabled
    };
  }

  async openSettingsTab(): Promise<void> {
    this.tab.set('settings');
    this.syncSettingsForm();
    try {
      this.cohosts.set(await this.ADSQuizMaster.listCoHosts());
    } catch {
      // ignore if co-host cannot list
    }
  }

  async copyJoinUrl(): Promise<void> {
    const link = `${window.location.origin}/join/${this.ADSQuizMaster.joinCode()}`;
    try {
      await navigator.clipboard.writeText(link);
      this.flash(`Copied participant join link: ${link}`);
    } catch {
      this.flash(`Share link: ${link}`);
    }
  }

  async createPoll(): Promise<void> {
    if (!this.pollQuestion.trim()) return;
    this.creatingPoll.set(true);
    try {
      const options = (this.pollType === 'multiple_choice' || this.pollType === 'ranking')
        ? this.optionsText
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean)
            .map((text) => ({ _id: '', text, isCorrect: false, votes: 0 }))
        : [];

      await this.ADSQuizMaster.createPoll({
        type: this.pollType,
        question: this.pollQuestion.trim(),
        showResults: true,
        options,
        source: 'manual'
      });
      this.pollQuestion = '';
      this.optionsText = '';
      this.flash('Poll added to your room.');
    } catch (err: any) {
      this.ADSQuizMaster.errorBanner.set(err?.error?.error || 'Could not create poll.');
    } finally {
      this.creatingPoll.set(false);
    }
  }

  async saveSettings(): Promise<void> {
    this.savingSettings.set(true);
    try {
      const payload: Record<string, unknown> = {
        moderationEnabled: this.settingsForm.moderationEnabled,
        isLocked: this.settingsForm.isLocked,
        allowAnonymousQa: this.settingsForm.allowAnonymousQa,
        profanityFilter: this.settingsForm.profanityFilter,
        reactionsEnabled: this.settingsForm.reactionsEnabled
      };
      if (this.ADSQuizMaster.ownerPlan()?.features.branding) {
        payload['brandColor'] = this.settingsForm.brandColor;
        payload['brandLogoUrl'] = this.settingsForm.brandLogoUrl;
        payload['themeMode'] = this.settingsForm.themeMode;
        payload['welcomeMessage'] = this.settingsForm.welcomeMessage;
      }
      if (this.settingsForm.passcode.trim() !== '') {
        payload['passcode'] = this.settingsForm.passcode.trim();
      }
      await this.ADSQuizMaster.updateEventSettings(payload);
      this.settingsForm.passcode = '';
      this.flash('Settings saved and pushed live to all connected devices.');
    } catch (err: any) {
      this.ADSQuizMaster.errorBanner.set(err?.error?.error || 'Could not save settings.');
    } finally {
      this.savingSettings.set(false);
    }
  }

  async clearPasscode(): Promise<void> {
    try {
      await this.ADSQuizMaster.updateEventSettings({ passcode: '' });
      this.flash('Room passcode removed.');
    } catch (err: any) {
      this.ADSQuizMaster.errorBanner.set(err?.error?.error || 'Could not remove passcode.');
    }
  }

  async toggleEventEnded(): Promise<void> {
    const next = this.ADSQuizMaster.currentEvent()?.status === 'ended' ? 'live' : 'ended';
    try {
      await this.ADSQuizMaster.updateEventSettings({ status: next });
      this.flash(next === 'ended' ? 'Room ended (active room slot freed).' : 'Room re-opened.');
    } catch (err: any) {
      this.ADSQuizMaster.errorBanner.set(err?.error?.error || 'Could not update room status.');
    }
  }

  async addCoHost(): Promise<void> {
    if (!this.cohostEmail.trim()) return;
    try {
      const added = await this.ADSQuizMaster.inviteCoHost(this.cohostEmail.trim());
      this.cohosts.update((list) => [...list, { ...added, createdAt: '' }]);
      this.cohostEmail = '';
      this.flash(`Invited ${added.email} as Co-Host.`);
    } catch (err: any) {
      this.ADSQuizMaster.errorBanner.set(err?.error?.error || 'Could not invite co-host.');
    }
  }

  async deleteCoHost(id: string): Promise<void> {
    try {
      await this.ADSQuizMaster.removeCoHost(id);
      this.cohosts.update((list) => list.filter((c) => c.id !== id));
    } catch (err: any) {
      this.ADSQuizMaster.errorBanner.set(err?.error?.error || 'Could not remove co-host.');
    }
  }

  async exportQa(): Promise<void> {
    try {
      await this.ADSQuizMaster.downloadQaCsv();
    } catch (err: any) {
      this.ADSQuizMaster.errorBanner.set(err?.error?.error || 'Q&A CSV export requires a paid plan.');
    }
  }

  async exportPolls(): Promise<void> {
    try {
      await this.ADSQuizMaster.downloadPollsCsv();
    } catch (err: any) {
      this.ADSQuizMaster.errorBanner.set(err?.error?.error || 'Polls CSV export requires a paid plan.');
    }
  }

  async copyEmbed(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.embedSnippet());
      this.flash('Embed iframe snippet copied to clipboard.');
    } catch {
      this.flash('Copy the snippet from the box above.');
    }
  }

  private flash(msg: string): void {
    this.consoleNotice.set(msg);
    setTimeout(() => {
      if (this.consoleNotice() === msg) this.consoleNotice.set(null);
    }, 4000);
  }
}
