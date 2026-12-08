import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ADSQuizMasterSocketService, PollItem } from '../services/ADSQuizMaster-socket.service';
import { QuizBuilderComponent } from './quiz-builder.component';

@Component({
  selector: 'app-host-console',
  standalone: true,
  imports: [FormsModule, RouterLink, QuizBuilderComponent],
  template: `
    <div class="console-shell">
      <header class="console-header">
        <div>
          <a routerLink="/dashboard" class="back-link">← All Events</a>
          <h1>{{ ADSQuizMaster.eventTitle() || 'Host Console' }} <span>#{{ ADSQuizMaster.joinCode() }}</span></h1>
          <div class="meta-bar">
            <span class="occ-pill">
              ● {{ ADSQuizMaster.liveParticipants() }} / {{ ADSQuizMaster.ownerPlan()?.maxParticipants || 50 }} live
            </span>
            <span>Unique Joined: {{ ADSQuizMaster.analytics().uniqueParticipants }}</span>
            <span>· Votes: {{ ADSQuizMaster.analytics().totalVotes }}</span>
            <span>· Plan: {{ ADSQuizMaster.ownerPlan()?.label || 'Free Starter' }}</span>
          </div>
        </div>

        <div class="head-actions">
          <a [routerLink]="['/present', ADSQuizMaster.joinCode()]" target="_blank" class="btn primary">Present Mode ↗</a>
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
          Q&amp;A Moderation ({{ pending().length }} pending · {{ live().length }} live)
        </button>
        <button type="button" [class.active]="tab() === 'polls'" (click)="tab.set('polls')">
          Live Polls ({{ nonQuizPolls().length }})
        </button>
        <button type="button" [class.active]="tab() === 'quiz'" (click)="tab.set('quiz')">
          Quiz Studio ({{ quizCount() }})
        </button>
        <button type="button" [class.active]="tab() === 'settings'" (click)="openSettingsTab()">
          Branding, Co-Hosts &amp; Security
        </button>
      </nav>

      @if (tab() === 'qa') {
        <div class="qa-columns">
          <section class="panel">
            <h3>Pending Approval ({{ pending().length }})</h3>
            @for (q of pending(); track q._id) {
              <article class="q-item pending">
                <p>{{ q.text }}</p>
                <small>{{ q.authorName }}</small>
                <div class="btn-row">
                  <button type="button" class="btn-ok" (click)="ADSQuizMaster.moderateQuestion(q._id, 'approved')">Approve</button>
                  <button type="button" class="btn-del" (click)="ADSQuizMaster.moderateQuestion(q._id, 'archived')">Dismiss</button>
                </div>
              </article>
            } @empty {
              <p class="muted">No questions waiting in moderation queue.</p>
            }
          </section>

          <section class="panel">
            <h3>Live Approved Questions ({{ live().length }})</h3>
            @for (q of live(); track q._id) {
              <article class="q-item" [class.highlighted]="q.isHighlighted">
                <div class="q-top">
                  <p>{{ q.text }}</p>
                  <span class="up-pill">▲ {{ q.upvotes }}</span>
                </div>
                <small>{{ q.authorName }}</small>
                <div class="btn-row">
                  <button type="button" (click)="ADSQuizMaster.moderateQuestion(q._id, undefined, !q.isHighlighted)">
                    {{ q.isHighlighted ? 'Unhighlight' : '★ Highlight on Stage' }}
                  </button>
                  <button type="button" (click)="ADSQuizMaster.moderateQuestion(q._id, 'answered', false)">Mark Answered</button>
                  <button type="button" class="btn-del" (click)="ADSQuizMaster.moderateQuestion(q._id, 'archived', false)">Archive</button>
                </div>
              </article>
            } @empty {
              <p class="muted">No live audience questions yet.</p>
            }
          </section>
        </div>
      }

      @if (tab() === 'polls') {
        <div class="polls-grid">
          <form (ngSubmit)="createPoll()" class="panel poll-form">
            <h3>Create Live Poll</h3>
            <label>
              <span>Poll Format</span>
              <select [(ngModel)]="pollType" name="pollType">
                <option value="multiple_choice">Multiple Choice</option>
                <option value="word_cloud">Word Cloud</option>
                <option value="rating">Star Rating (1–5)</option>
                <option value="scale">NPS / Agreement Scale (1–10) · Pro</option>
                <option value="ranking">Priority Ranking (1st/2nd/3rd) · Pro</option>
                <option value="open_text">Open Text Responses</option>
              </select>
            </label>

            <label>
              <span>Question</span>
              <textarea [(ngModel)]="pollQuestion" name="pq" rows="2" placeholder="Ask your audience..." required></textarea>
            </label>

            @if (pollType === 'multiple_choice' || pollType === 'ranking') {
              <label>
                <span>Options (one per line)</span>
                <textarea
                  [(ngModel)]="optionsText"
                  name="opts"
                  rows="4"
                  placeholder="Option A&#10;Option B&#10;Option C"></textarea>
              </label>
            }

            <button type="submit" class="btn primary" [disabled]="creatingPoll()">
              {{ creatingPoll() ? 'Saving...' : 'Create Poll' }}
            </button>
          </form>

          <section class="panel">
            <h3>Configured Polls ({{ nonQuizPolls().length }})</h3>
            @for (p of nonQuizPolls(); track p._id) {
              <article class="poll-row" [class.live]="p.status === 'active'">
                <div class="poll-row-head">
                  <div>
                    <span class="type-tag">{{ p.type }}</span>
                    <span class="state-tag">{{ p.status }}</span>
                  </div>
                  <button type="button" class="text-danger" (click)="ADSQuizMaster.deletePoll(p._id)">Delete</button>
                </div>
                <p class="poll-q">{{ p.question }}</p>
                <div class="btn-row">
                  <button type="button" class="btn-ok" (click)="ADSQuizMaster.setPollState(p._id, 'active', true)">Launch Live</button>
                  <button type="button" (click)="ADSQuizMaster.setPollState(p._id, 'active', false)">Live (Hide Results)</button>
                  <button type="button" (click)="ADSQuizMaster.setPollState(p._id, 'locked', true)">Lock &amp; Show</button>
                  <button type="button" (click)="ADSQuizMaster.setPollState(p._id, 'draft', false)">Hide</button>
                </div>
              </article>
            } @empty {
              <p class="muted">No polls yet. Create one on the left.</p>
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
                <input type="color" [(ngModel)]="settingsForm.brandColor" name="bColor" />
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
              <input [(ngModel)]="settingsForm.welcomeMessage" name="wMsg" maxlength="180" placeholder="Welcome to our Q4 Engineering Town Hall!" />
            </label>

            <label>
              <span>Room Passcode (leave blank to keep current · Pro)</span>
              <input [(ngModel)]="settingsForm.passcode" name="rPass" maxlength="12" placeholder="Optional 4-8 character passcode" />
            </label>

            <div class="toggles">
              <label class="chk"><input type="checkbox" [(ngModel)]="settingsForm.moderationEnabled" name="sMod" /> Pre-moderate Q&amp;A (Pro)</label>
              <label class="chk"><input type="checkbox" [(ngModel)]="settingsForm.isLocked" name="sLock" /> Lock room to new joins (Pro)</label>
              <label class="chk"><input type="checkbox" [(ngModel)]="settingsForm.allowAnonymousQa" name="sAnon" /> Allow anonymous Q&amp;A questions</label>
              <label class="chk"><input type="checkbox" [(ngModel)]="settingsForm.profanityFilter" name="sProf" /> Enable Q&amp;A profanity &amp; spam-link filter</label>
              <label class="chk"><input type="checkbox" [(ngModel)]="settingsForm.reactionsEnabled" name="sReact" /> Enable live emoji reactions on stage</label>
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
              <p class="muted-sm">Invite a colleague by email so they can moderate Q&amp;A and launch polls alongside you.</p>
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
              <p class="muted-sm">Drop this clean borderless URL into OBS, Zoom share, or web slide decks:</p>
              <code class="embed-code">{{ embedSnippet() }}</code>
              <button type="button" class="btn secondary" (click)="copyEmbed()">Copy Embed Snippet</button>
            </section>
          </div>
        </div>
      }
    </div>
  `,
  styles: [`
    .console-shell { max-width: 1180px; margin: 0 auto; padding: 1.25rem; }
    .console-header {
      background: #0f172a;
      color: #f8fafc;
      padding: 1rem 1.25rem;
      border-radius: 14px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.75rem;
      margin-bottom: 1rem;
    }
    .back-link { color: #38bdf8; text-decoration: none; font-size: 0.82rem; font-weight: 700; }
    .console-header h1 { margin: 0.2rem 0 0.35rem; font-size: 1.3rem; }
    .console-header h1 span { color: #38bdf8; font-size: 1rem; }
    .meta-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; font-size: 0.78rem; color: #94a3b8; }
    .occ-pill { background: #064e3b; color: #a7f3d0; padding: 0.16rem 0.55rem; border-radius: 999px; font-weight: 800; }
    .head-actions { display: flex; flex-wrap: wrap; gap: 0.45rem; }
    .btn { border-radius: 8px; padding: 0.5rem 0.85rem; font-size: 0.84rem; font-weight: 700; text-decoration: none; border: none; display: inline-flex; align-items: center; }
    .btn.primary { background: #0284c7; color: #ffffff; }
    .btn.secondary { background: #1e293b; color: #f8fafc; border: 1px solid #334155; }
    .ok-toast { background: #d1fae5; color: #065f46; padding: 0.65rem 0.9rem; border-radius: 10px; font-size: 0.86rem; font-weight: 600; margin-bottom: 0.9rem; }
    .console-tabs { display: flex; gap: 0.4rem; overflow-x: auto; margin-bottom: 1rem; }
    .console-tabs button {
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 10px;
      padding: 0.58rem 0.95rem;
      font-weight: 700;
      font-size: 0.86rem;
      color: #475569;
      white-space: nowrap;
    }
    .console-tabs button.active { background: #0f172a; color: #ffffff; border-color: #0f172a; }
    .qa-columns, .polls-grid, .settings-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; align-items: start; }
    @media (max-width: 820px) { .qa-columns, .polls-grid, .settings-grid { grid-template-columns: 1fr; } }
    .panel { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 1rem; }
    .panel h3 { margin: 0 0 0.75rem; font-size: 1rem; }
    .q-item { border: 1px solid #e2e8f0; border-radius: 10px; padding: 0.75rem; margin-bottom: 0.65rem; background: #f8fafc; }
    .q-item.highlighted { border: 2px solid #0284c7; background: #f0f9ff; }
    .q-item p { margin: 0 0 0.35rem; font-weight: 600; }
    .q-top { display: flex; justify-content: space-between; gap: 0.5rem; }
    .up-pill { background: #e0f2fe; color: #0369a1; font-weight: 800; font-size: 0.78rem; padding: 0.15rem 0.5rem; border-radius: 999px; height: fit-content; }
    .btn-row { display: flex; flex-wrap: wrap; gap: 0.4rem; margin-top: 0.55rem; }
    .btn-row button { background: #ffffff; border: 1px solid #cbd5e1; border-radius: 6px; padding: 0.35rem 0.65rem; font-size: 0.8rem; font-weight: 600; }
    .btn-row .btn-ok { background: #059669; color: #ffffff; border-color: #059669; }
    .btn-row .btn-del { background: #fef2f2; color: #b91c1c; border-color: #fca5a5; }
    .poll-form, .settings-form { display: flex; flex-direction: column; gap: 0.75rem; }
    .poll-form label, .settings-form label { display: flex; flex-direction: column; gap: 0.25rem; font-size: 0.82rem; font-weight: 700; color: #334155; }
    .poll-form input, .poll-form select, .poll-form textarea, .settings-form input, .settings-form select {
      padding: 0.55rem 0.7rem;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      font-size: 0.88rem;
    }
    .poll-row { border: 1px solid #e2e8f0; border-radius: 10px; padding: 0.75rem; margin-bottom: 0.65rem; }
    .poll-row.live { border: 2px solid #0284c7; background: #f0f9ff; }
    .poll-row-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.35rem; }
    .type-tag, .state-tag { display: inline-block; font-size: 0.74rem; font-weight: 700; padding: 0.15rem 0.5rem; border-radius: 999px; margin-right: 0.35rem; background: #f1f5f9; color: #334155; text-transform: uppercase; }
    .poll-q { margin: 0 0 0.5rem; font-weight: 700; }
    .text-danger { background: none; border: none; color: #b91c1c; font-size: 0.8rem; font-weight: 700; }
    .two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 0.65rem; }
    .toggles { display: flex; flex-direction: column; gap: 0.45rem; }
    .chk { flex-direction: row !important; align-items: center; gap: 0.45rem !important; font-weight: 600 !important; }
    .right-col { display: flex; flex-direction: column; gap: 1rem; }
    .cohost-add { display: flex; gap: 0.5rem; margin-bottom: 0.75rem; }
    .cohost-add input { flex: 1; padding: 0.5rem 0.7rem; border: 1px solid #cbd5e1; border-radius: 8px; }
    .cohost-list { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 0.4rem; }
    .cohost-list li { display: flex; justify-content: space-between; align-items: center; padding: 0.4rem 0.55rem; background: #f8fafc; border-radius: 7px; font-size: 0.86rem; }
    .embed-code { display: block; background: #0f172a; color: #38bdf8; padding: 0.7rem; border-radius: 8px; font-size: 0.76rem; word-break: break-all; margin: 0.5rem 0 0.65rem; }
    .muted, .muted-sm { color: #64748b; font-size: 0.86rem; margin: 0; }
    .muted-sm { font-size: 0.8rem; margin-bottom: 0.5rem; }
  `]
})
export class HostConsoleComponent implements OnInit {
  ADSQuizMaster = inject(ADSQuizMasterSocketService);
  private route = inject(ActivatedRoute);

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
    brandColor: '#0284c7',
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
      brandColor: ev.brandColor || '#0284c7',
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

  async createPoll(): Promise<void> {
    if (!this.pollQuestion.trim()) return;
    this.creatingPoll.set(true);
    try {
      const options = (this.pollType === 'multiple_choice' || this.pollType === 'ranking')
        ? this.optionsText
            .split(/\r?\n/)
            .map((s: string) => s.trim())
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
      this.flash('Poll created.');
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
      this.flash('Event settings saved and pushed live to all participants.');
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
      this.flash(next === 'ended' ? 'Room marked ended (active slot freed).' : 'Room re-opened.');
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
      this.flash('Copy the snippet from the dark box above.');
    }
  }

  private flash(msg: string): void {
    this.consoleNotice.set(msg);
    setTimeout(() => {
      if (this.consoleNotice() === msg) this.consoleNotice.set(null);
    }, 4000);
  }
}
