import { Component, HostListener, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { BRAND } from '../brand.config';
import { ADSQuizMasterSocketService } from '../services/ADSQuizMaster-socket.service';
import { BrandFooterComponent } from './brand-footer.component';

@Component({
  selector: 'app-present-view',
  standalone: true,
  imports: [BrandFooterComponent],
  template: `
    <div
      class="stage-shell"
      [class.dark-stage]="isDark()"
      [class.embed-mode]="embedMode()"
      [style.--accent]="brandColor()">

      <div class="reactions-layer" aria-hidden="true">
        @for (r of ADSQuizMaster.floatingReactions(); track r.id) {
          <span class="float-emoji" [style.left.%]="r.leftPct">{{ r.emoji }}</span>
        }
      </div>

      @if (!embedMode()) {
        <header class="stage-top">
          <div class="stage-brand">
            @if (ADSQuizMaster.currentEvent()?.brandLogoUrl; as logo) {
              <img [src]="logo" alt="Brand logo" class="stage-logo" />
            } @else {
              <div class="stage-mark">
                <svg viewBox="0 0 36 36" width="24" height="24" fill="none">
                  <path d="M4 19h6l3.5-9 5 16 4-10 3 3h6.5" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" />
                </svg>
              </div>
            }
            <div>
              <h1>{{ ADSQuizMaster.eventTitle() || brand.productName }}</h1>
              <small>Join at <strong>{{ joinDisplayUrl() }}</strong> · Code <strong>#{{ ADSQuizMaster.joinCode() }}</strong></small>
            </div>
          </div>

          <div class="stage-meta">
            <span class="live-badge">
              <span class="live-pulse-dot"></span> {{ ADSQuizMaster.liveParticipants() }} Live
            </span>
            <button type="button" class="toggle-btn" (click)="localLeaderboard.set(!showLeaderboard())">
              {{ showLeaderboard() ? 'Hide Podium (L)' : '🏆 Podium (L)' }}
            </button>
          </div>
        </header>
      }

      <div class="stage-body">
        <main class="stage-main">
          <!-- STAGE PODIUM & LEADERBOARD -->
          @if (showLeaderboard()) {
            <section class="stage-card">
              <div class="card-kicker">LIVE QUIZ PODIUM</div>
              <h2>Top Performers</h2>

              @if (topThree().length) {
                <div class="podium-grid">
                  @for (p of topThree(); track $index; let idx = $index) {
                    <div class="podium-card" [class.gold]="idx === 0" [class.silver]="idx === 1" [class.bronze]="idx === 2">
                      <span class="medal">{{ idx === 0 ? '🥇' : idx === 1 ? '🥈' : '🥉' }}</span>
                      <strong>{{ p.displayName }}</strong>
                      <div class="pod-pts">{{ p.score }} pts</div>
                      <small>{{ p.correctCount ?? 0 }} correct</small>
                    </div>
                  }
                </div>
              }

              <div class="lb-list">
                @for (row of restLeaderboard(); track $index; let idx = $index) {
                  <div class="lb-row">
                    <span class="lb-rank">#{{ idx + 4 }}</span>
                    <span class="lb-name">{{ row.displayName }}</span>
                    <span class="lb-right">{{ row.correctCount ?? 0 }} correct</span>
                    <strong class="lb-score">{{ row.score }} pts</strong>
                  </div>
                }
              </div>

              @if (!ADSQuizMaster.leaderboard().length) {
                <p class="empty-stage">No quiz scores recorded yet.</p>
              }
            </section>
          } @else {
            @if (ADSQuizMaster.activePoll(); as poll) {
            <!-- ACTIVE POLL / QUIZ -->
            <section class="stage-card">
              <div class="poll-top">
                <span class="card-kicker">{{ pollTypeLabel(poll.type) }}</span>
                @if (secondsLeft() !== null) {
                  <span class="big-timer">⏱ {{ secondsLeft() }}s</span>
                }
              </div>
              <h2>{{ poll.question }}</h2>

              @if (poll.type === 'multiple_choice' || poll.type === 'quiz') {
                <div class="bars-list">
                  @for (opt of poll.options; track opt._id) {
                    <div
                      class="bar-item"
                      [class.correct-bar]="poll.type === 'quiz' && poll.status === 'locked' && opt.isCorrect">
                      <div class="bar-label-row">
                        <span>
                          @if (poll.type === 'quiz' && poll.status === 'locked' && opt.isCorrect) { ✓ }
                          {{ opt.text }}
                        </span>
                        @if (poll.showResults) {
                          <strong>{{ votePct(opt.votes) }}% ({{ opt.votes }})</strong>
                        }
                      </div>
                      <div class="bar-track">
                        <div class="bar-fill" [style.width.%]="poll.showResults ? votePct(opt.votes) : 0"></div>
                      </div>
                    </div>
                  }
                </div>
              }

              @if (poll.type === 'word_cloud' || poll.type === 'open_text') {
                <div class="stage-cloud">
                  @for (w of ADSQuizMaster.wordCloud(); track w.word) {
                    <span class="cloud-word" [style.fontSize.px]="20 + w.count * 6">
                      {{ w.word }} <small>({{ w.count }})</small>
                    </span>
                  } @empty {
                    <p class="empty-stage">Waiting for audience responses...</p>
                  }
                </div>
              }

              @if ((poll.type === 'rating' || poll.type === 'scale') && ADSQuizMaster.ratingSummary(); as rs) {
                <div class="rating-stage">
                  <div class="avg-hero">
                    <strong>{{ rs.average }}</strong>
                    <span>/ {{ poll.type === 'scale' ? 10 : 5 }}</span>
                    <small>{{ rs.count }} responses</small>
                  </div>
                  @if (rs.distribution?.length) {
                    <div class="dist-bars">
                      @for (d of rs.distribution; track d.value) {
                        <div class="dist-col">
                          <div class="dist-track">
                            <div class="dist-fill" [style.height.%]="distPct(d.count, rs.count)"></div>
                          </div>
                          <span>{{ d.value }}</span>
                        </div>
                      }
                    </div>
                  }
                </div>
              }

              @if (poll.type === 'ranking' && ADSQuizMaster.rankingSummary(); as rsum) {
                <div class="bars-list">
                  @for (item of rsum.items; track item.optionId; let idx = $index) {
                    <div class="bar-item">
                      <div class="bar-label-row">
                        <span><strong>#{{ idx + 1 }}</strong> {{ item.text }}</span>
                        <strong>{{ item.points }} pts · Avg #{{ item.averageRank }}</strong>
                      </div>
                      <div class="bar-track">
                        <div class="bar-fill" [style.width.%]="rankPct(item.points, rsum.items.length ? rsum.items[0].points : 1)"></div>
                      </div>
                    </div>
                  }
                </div>
              }
            </section>
          } @else {
            <!-- LIVE Q&A ON STAGE -->
            <section class="stage-card">
              <div class="card-kicker">AUDIENCE Q&amp;A</div>
              @if (highlightedQuestion(); as hq) {
                <div class="highlight-box">
                  <span class="hq-pill">FEATURED QUESTION</span>
                  <p class="hq-text">{{ hq.text }}</p>
                  <div class="hq-foot">
                    <span>— {{ hq.authorName }}</span>
                    <strong>▲ {{ hq.upvotes }} upvotes</strong>
                  </div>
                </div>
              }

              <div class="stage-qa-list">
                @for (q of topQuestions(); track q._id) {
                  <article class="stage-qa-item">
                    <p>{{ q.text }}</p>
                    <div class="qa-meta">
                      <span>{{ q.authorName }}</span>
                      <strong>▲ {{ q.upvotes }}</strong>
                    </div>
                  </article>
                } @empty {
                  <p class="empty-stage">Scan the QR code to submit the first question.</p>
                }
              </div>
            </section>
            }
          }
        </main>

        @if (!embedMode()) {
          <aside class="qr-rail">
            <div class="qr-card">
              <span class="qr-kicker">SCAN TO PARTICIPATE</span>
              <img [src]="qrImageUrl()" alt="Join room QR code" class="qr-img" />
              <div class="qr-code">#{{ ADSQuizMaster.joinCode() }}</div>
              <small class="qr-url">{{ joinDisplayUrl() }}</small>
            </div>
          </aside>
        }
      </div>

      @if (!embedMode()) {
        <app-brand-footer [dark]="isDark()" [compact]="true"></app-brand-footer>
      }
    </div>
  `,
  styles: [`
    .stage-shell { min-height: 100vh; padding: 1.5rem 2rem 0.75rem; background: linear-gradient(160deg, #eff6ff 0%, #f8fafc 45%, #e2e8f0 100%); color: #0f172a; position: relative; overflow: hidden; display: flex; flex-direction: column; gap: 1.25rem; }
    .stage-shell.dark-stage { background: radial-gradient(circle at 15% 15%, #1e3a8a 0%, #0f172a 50%, #020617 100%); color: #f8fafc; }
    .stage-shell.embed-mode { padding: 0.85rem; }
    .reactions-layer { position: fixed; inset: 0; pointer-events: none; overflow: hidden; z-index: 50; }
    .float-emoji { position: absolute; bottom: 20px; font-size: 2.5rem; animation: riseFade 2.5s ease-out forwards; }
    @keyframes riseFade {
      0% { transform: translateY(0) scale(0.8); opacity: 0.95; }
      100% { transform: translateY(-440px) scale(1.4); opacity: 0; }
    }
    .stage-top { display: flex; justify-content: space-between; align-items: center; gap: 1rem; flex-wrap: wrap; }
    .stage-brand { display: flex; align-items: center; gap: 0.95rem; }
    .stage-mark { width: 48px; height: 48px; border-radius: 14px; background: var(--accent, #2563eb); display: flex; align-items: center; justify-content: center; box-shadow: 0 10px 24px rgba(37, 99, 235, 0.3); }
    .stage-logo { max-height: 50px; max-width: 150px; object-fit: contain; border-radius: 10px; }
    .stage-brand h1 { margin: 0; font-size: 1.8rem; }
    .stage-brand small { color: #64748b; font-size: 0.96rem; }
    .dark-stage .stage-brand small { color: #94a3b8; }
    .stage-meta { display: flex; align-items: center; gap: 0.65rem; }
    .live-badge { display: inline-flex; align-items: center; gap: 0.4rem; background: #064e3b; color: #a7f3d0; padding: 0.38rem 0.82rem; border-radius: 999px; font-weight: 800; font-size: 0.88rem; }
    .toggle-btn { background: #1e293b; color: #f8fafc; border: 1px solid #334155; border-radius: 10px; padding: 0.5rem 0.9rem; font-weight: 700; font-size: 0.86rem; }
    .stage-body { display: grid; grid-template-columns: 1fr 285px; gap: 1.5rem; flex: 1; align-items: start; }
    .embed-mode .stage-body { grid-template-columns: 1fr; }
    @media (max-width: 920px) { .stage-body { grid-template-columns: 1fr; } }
    .stage-card { background: #ffffff; border-radius: 22px; padding: 2rem; box-shadow: var(--sp-shadow-lg); border: 1px solid rgba(255, 255, 255, 0.7); }
    .dark-stage .stage-card { background: rgba(30, 41, 59, 0.88); backdrop-filter: blur(12px); border: 1px solid rgba(255, 255, 255, 0.12); }
    .card-kicker { font-size: 0.78rem; font-weight: 800; letter-spacing: 0.1em; color: var(--accent, #2563eb); margin-bottom: 0.4rem; }
    .stage-card h2 { margin: 0 0 1.35rem; font-size: 1.95rem; line-height: 1.24; }
    .poll-top { display: flex; justify-content: space-between; align-items: center; }
    .big-timer { background: #fef3c7; color: #92400e; font-size: 1.25rem; font-weight: 800; padding: 0.32rem 0.85rem; border-radius: 999px; }
    /* Top-3 Podium */
    .podium-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.9rem; margin-bottom: 1.25rem; }
    @media (max-width: 640px) { .podium-grid { grid-template-columns: 1fr; } }
    .podium-card { border-radius: 16px; padding: 1.15rem 1rem; text-align: center; display: flex; flex-direction: column; align-items: center; gap: 0.25rem; background: #f8fafc; color: #0f172a; border: 2px solid #e2e8f0; }
    .podium-card.gold { background: linear-gradient(135deg, #fef9c3 0%, #fde68a 100%); border-color: #f59e0b; box-shadow: 0 12px 28px rgba(245, 158, 11, 0.25); }
    .podium-card.silver { background: linear-gradient(135deg, #f8fafc 0%, #e2e8f0 100%); border-color: #94a3b8; }
    .podium-card.bronze { background: linear-gradient(135deg, #ffedd5 0%, #fed7aa 100%); border-color: #ea580c; }
    .medal { font-size: 2rem; line-height: 1; }
    .podium-card strong { font-size: 1.18rem; }
    .pod-pts { font-family: var(--sp-font-display); font-size: 1.45rem; font-weight: 800; color: #0f172a; }
    .podium-card small { font-size: 0.82rem; color: #475569; font-weight: 700; }
    .bars-list { display: flex; flex-direction: column; gap: 0.95rem; }
    .bar-item { display: flex; flex-direction: column; gap: 0.4rem; padding: 0.8rem 1rem; border-radius: 14px; background: #f8fafc; color: #0f172a; }
    .dark-stage .bar-item { background: rgba(15, 23, 42, 0.72); color: #f8fafc; }
    .bar-item.correct-bar { border: 2px solid #10b981; background: #d1fae5; color: #065f46; }
    .bar-label-row { display: flex; justify-content: space-between; gap: 0.75rem; font-size: 1.12rem; font-weight: 700; }
    .bar-track { height: 15px; background: #e2e8f0; border-radius: 999px; overflow: hidden; }
    .dark-stage .bar-track { background: #334155; }
    .bar-fill { height: 100%; background: var(--accent, #2563eb); border-radius: 999px; transition: width 0.35s ease; }
    .correct-bar .bar-fill { background: #10b981; }
    .stage-cloud { display: flex; flex-wrap: wrap; gap: 0.9rem; align-items: center; padding: 1rem 0; }
    .cloud-word { font-weight: 800; color: var(--accent, #2563eb); }
    .cloud-word small { font-size: 0.55em; color: #64748b; }
    .rating-stage { display: flex; flex-direction: column; gap: 1.2rem; }
    .avg-hero { display: flex; align-items: baseline; gap: 0.5rem; }
    .avg-hero strong { font-family: var(--sp-font-display); font-size: 3.6rem; color: var(--accent, #2563eb); }
    .avg-hero span { font-size: 1.5rem; color: #64748b; font-weight: 700; }
    .avg-hero small { margin-left: 0.75rem; font-size: 1rem; color: #64748b; }
    .dist-bars { display: flex; gap: 0.65rem; align-items: flex-end; height: 155px; padding-top: 0.5rem; }
    .dist-col { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 0.35rem; height: 100%; }
    .dist-track { flex: 1; width: 100%; max-width: 46px; background: #e2e8f0; border-radius: 9px; display: flex; align-items: flex-end; overflow: hidden; }
    .dark-stage .dist-track { background: #334155; }
    .dist-fill { width: 100%; background: var(--accent, #2563eb); border-radius: 9px 9px 0 0; min-height: 4px; }
    .highlight-box { background: linear-gradient(135deg, var(--accent, #2563eb) 0%, #0284c7 100%); color: #ffffff; border-radius: 16px; padding: 1.45rem 1.65rem; margin-bottom: 1.2rem; box-shadow: 0 14px 32px rgba(37, 99, 235, 0.25); }
    .hq-pill { display: inline-block; background: rgba(255, 255, 255, 0.2); font-size: 0.7rem; font-weight: 800; letter-spacing: 0.08em; padding: 0.16rem 0.55rem; border-radius: 999px; margin-bottom: 0.55rem; }
    .hq-text { margin: 0 0 0.75rem; font-size: 1.58rem; font-weight: 700; line-height: 1.35; }
    .hq-foot { display: flex; justify-content: space-between; font-size: 0.96rem; opacity: 0.95; }
    .stage-qa-list { display: flex; flex-direction: column; gap: 0.75rem; }
    .stage-qa-item { background: #f8fafc; color: #0f172a; border-radius: 14px; padding: 1rem 1.15rem; }
    .dark-stage .stage-qa-item { background: rgba(15, 23, 42, 0.72); color: #f8fafc; }
    .stage-qa-item p { margin: 0 0 0.45rem; font-size: 1.14rem; font-weight: 600; }
    .qa-meta { display: flex; justify-content: space-between; font-size: 0.86rem; color: #64748b; }
    .lb-list { display: flex; flex-direction: column; gap: 0.55rem; }
    .lb-row { display: grid; grid-template-columns: 58px 1fr auto auto; gap: 0.85rem; align-items: center; padding: 0.78rem 1rem; border-radius: 12px; background: #f8fafc; color: #0f172a; font-size: 1.08rem; }
    .dark-stage .lb-row { background: rgba(15, 23, 42, 0.72); color: #f8fafc; }
    .lb-rank { font-weight: 800; color: var(--accent, #2563eb); }
    .lb-name { font-weight: 700; }
    .lb-right { font-size: 0.88rem; color: #64748b; }
    .lb-score { font-weight: 800; }
    .qr-card { background: #ffffff; color: #0f172a; border-radius: 22px; padding: 1.4rem; text-align: center; box-shadow: var(--sp-shadow-lg); display: flex; flex-direction: column; align-items: center; gap: 0.65rem; }
    .qr-kicker { font-size: 0.76rem; font-weight: 800; letter-spacing: 0.1em; color: #64748b; }
    .qr-img { width: 220px; height: 220px; border-radius: 12px; border: 1px solid #e2e8f0; }
    .qr-code { font-family: var(--sp-font-display); font-size: 1.75rem; font-weight: 800; color: var(--accent, #2563eb); letter-spacing: 0.05em; }
    .qr-url { font-size: 0.76rem; color: #64748b; word-break: break-all; }
    .empty-stage { color: #64748b; font-size: 1.12rem; text-align: center; padding: 2rem 0; }
  `]
})
export class PresentViewComponent implements OnInit, OnDestroy {
  ADSQuizMaster = inject(ADSQuizMasterSocketService);
  private route = inject(ActivatedRoute);

  readonly brand = BRAND;

  embedMode = signal(false);
  localLeaderboard = signal(false);
  secondsLeft = signal<number | null>(null);
  private tickHandle: ReturnType<typeof setInterval> | null = null;

  isDark = computed(() => this.ADSQuizMaster.currentEvent()?.themeMode === 'dark');
  brandColor = computed(() => this.ADSQuizMaster.currentEvent()?.brandColor || '#2563eb');
  showLeaderboard = computed(() => this.ADSQuizMaster.stageLeaderboard() || this.localLeaderboard());

  topThree = computed(() => this.ADSQuizMaster.leaderboard().slice(0, 3));
  restLeaderboard = computed(() => this.ADSQuizMaster.leaderboard().slice(3));

  joinFullUrl = computed(() => `${window.location.origin}/join/${this.ADSQuizMaster.joinCode()}`);
  joinDisplayUrl = computed(() => `${window.location.host}/join/${this.ADSQuizMaster.joinCode()}`);
  qrImageUrl = computed(() =>
    `https://api.qrserver.com/v1/create-qr-code/?size=240x240&margin=6&data=${encodeURIComponent(this.joinFullUrl())}`
  );

  highlightedQuestion = computed(() =>
    this.ADSQuizMaster.questions().find((q) => q.isHighlighted && q.status === 'approved') || null
  );

  topQuestions = computed(() =>
    this.ADSQuizMaster.questions()
      .filter((q) => q.status === 'approved' && !q.isHighlighted)
      .slice(0, 6)
  );

  totalVotes = computed(() =>
    (this.ADSQuizMaster.activePoll()?.options || []).reduce((sum, o) => sum + o.votes, 0)
  );

  ngOnInit(): void {
    this.embedMode.set(this.route.snapshot.queryParamMap.get('embed') === '1');
    const code = this.route.snapshot.paramMap.get('code');
    if (code) {
      this.ADSQuizMaster.joinRoom(code, 'present').catch(() => {});
    }

    this.tickHandle = setInterval(() => {
      const endsAt = this.ADSQuizMaster.pollEndsAt();
      this.secondsLeft.set(endsAt ? Math.max(0, Math.ceil((endsAt - Date.now()) / 1000)) : null);
    }, 250);
  }

  ngOnDestroy(): void {
    if (this.tickHandle) clearInterval(this.tickHandle);
  }

  @HostListener('window:keydown', ['$event'])
  onKeyDown(ev: KeyboardEvent): void {
    if (ev.key.toLowerCase() === 'l' && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
      this.localLeaderboard.set(!this.showLeaderboard());
    }
  }

  pollTypeLabel(type: string): string {
    if (type === 'quiz') return 'LIVE QUIZ';
    if (type === 'word_cloud') return 'WORD CLOUD';
    if (type === 'scale') return '1–10 SCALE POLL';
    if (type === 'ranking') return 'PRIORITY RANKING';
    if (type === 'rating') return 'STAR RATING';
    if (type === 'open_text') return 'OPEN RESPONSES';
    return 'LIVE POLL';
  }

  votePct(count: number): number {
    const total = this.totalVotes();
    return total ? Math.round((count / total) * 100) : 0;
  }

  distPct(count: number, total: number): number {
    return total ? Math.max(6, Math.round((count / total) * 100)) : 0;
  }

  rankPct(pts: number, topPts: number): number {
    return topPts > 0 ? Math.max(8, Math.round((pts / topPts) * 100)) : 0;
  }
}
