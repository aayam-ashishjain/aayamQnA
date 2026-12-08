import { Component, OnDestroy, OnInit, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ADSQuizMasterSocketService, PollOption } from '../services/ADSQuizMaster-socket.service';

@Component({
  selector: 'app-participant-room',
  standalone: true,
  imports: [FormsModule, RouterLink],
  template: `
    <div
      class="room-backdrop"
      [class.dark-theme]="isDarkTheme()"
      [style.--accent]="brandColor()">
      <div class="room-shell">
        <header class="room-header">
          <div class="title-wrap">
            @if (ADSQuizMaster.currentEvent()?.brandLogoUrl; as logo) {
              <img [src]="logo" alt="Event logo" class="brand-logo" />
            }
            <div>
              <h2>{{ ADSQuizMaster.eventTitle() || 'Join Live Session' }}</h2>
              @if (ADSQuizMaster.joinCode()) {
                <small>#{{ ADSQuizMaster.joinCode() }} · {{ ADSQuizMaster.liveParticipants() }} live</small>
              }
            </div>
          </div>
          @if (ADSQuizMaster.joinCode()) {
            <div class="tabs">
              <button type="button" (click)="tab.set('qa')" [class.active]="tab() === 'qa'">Q&amp;A</button>
              <button type="button" (click)="tab.set('polls')" [class.active]="tab() === 'polls'">
                Polls @if (ADSQuizMaster.activePoll()) { <span class="dot">●</span> }
              </button>
            </div>
          }
        </header>

        @if (ADSQuizMaster.currentEvent()?.welcomeMessage; as welcome) {
          <div class="welcome-bar">{{ welcome }}</div>
        }

        @if (ADSQuizMaster.errorBanner(); as err) {
          <div class="error-toast">{{ err }}</div>
        }

        @if (!ADSQuizMaster.joinCode()) {
          <form (ngSubmit)="joinByCode()" class="card join-box">
            @if (ADSQuizMaster.roomBlockCode() === 'PASSCODE_REQUIRED') {
              <div class="gate-banner">This room is protected. Enter the host's passcode to join.</div>
            } @else if (ADSQuizMaster.roomBlockCode() === 'ROOM_FULL') {
              <div class="gate-banner warn">Room is at live capacity. Wait for a spot or ask the host.</div>
            } @else if (ADSQuizMaster.roomBlockCode() === 'ROOM_LOCKED') {
              <div class="gate-banner warn">The host has locked this room to new joins.</div>
            }

            <input [(ngModel)]="codeInput" name="code" placeholder="Enter 6-character room code" required />
            @if (ADSQuizMaster.roomBlockCode() === 'PASSCODE_REQUIRED' || passcodeInput) {
              <input
                [(ngModel)]="passcodeInput"
                name="passcode"
                type="password"
                placeholder="Enter room passcode"
                required />
            }
            <button type="submit" class="primary-btn" [disabled]="joining()">
              {{ joining() ? 'Joining...' : 'Join Room' }}
            </button>
            <a routerLink="/login" class="host-link">Host sign in / sign up →</a>
          </form>
        } @else {
          @if (ADSQuizMaster.currentEvent()?.reactionsEnabled) {
            <div class="reaction-bar">
              <span>Live reactions:</span>
              @for (em of reactionEmojis; track em) {
                <button type="button" class="emoji-btn" (click)="ADSQuizMaster.sendReaction(em)">{{ em }}</button>
              }
            </div>
          }

          @if (tab() === 'qa') {
            <form (ngSubmit)="ask()" class="card ask-box">
              <textarea
                [(ngModel)]="questionText"
                name="q"
                rows="3"
                maxlength="300"
                placeholder="Ask the speaker..."
                required></textarea>
              <div class="ask-row">
                <input
                  [(ngModel)]="authorName"
                  (ngModelChange)="onAuthorNameChange($event)"
                  name="author"
                  maxlength="40"
                  [required]="!allowAnonymousQa()"
                  [placeholder]="allowAnonymousQa() ? 'Your name (optional)' : 'Your name (required)'" />
                <button type="submit" class="primary-btn">Send</button>
              </div>
            </form>

            <div class="q-list">
              @for (q of visibleQuestions(); track q._id) {
                <article class="card q-card" [class.highlighted]="q.isHighlighted">
                  <p>{{ q.text }}</p>
                  <footer>
                    <small>{{ q.authorName }} · {{ q.status }}</small>
                    <button
                      type="button"
                      class="vote-btn"
                      (click)="ADSQuizMaster.toggleUpvote(q._id)"
                      [class.voted]="q.upvotedBy.includes(ADSQuizMaster.clientId)">
                      ▲ {{ q.upvotes }}
                    </button>
                  </footer>
                </article>
              } @empty {
                <p class="empty">No questions yet. Be the first to ask.</p>
              }
            </div>
          } @else {
            @if (ADSQuizMaster.quizAutoState().phase === 'finished') {
              <div class="quiz-banner done">
                Quiz finished! Check the main screen for the final leaderboard.
              </div>
            } @else if (ADSQuizMaster.quizAutoState().running) {
              <div class="quiz-banner">
                <span>Question {{ ADSQuizMaster.quizAutoState().currentIndex + 1 }} of {{ ADSQuizMaster.quizAutoState().total }}</span>
                @if (ADSQuizMaster.quizAutoState().paused) {
                  <strong>Paused</strong>
                } @else if (ADSQuizMaster.quizAutoState().phase === 'reveal' && phaseSecondsLeft() !== null) {
                  <strong>Next in {{ phaseSecondsLeft() }}s</strong>
                } @else if (ADSQuizMaster.quizAutoState().phase === 'leaderboard' && phaseSecondsLeft() !== null) {
                  <strong>Leaderboard · Next Q in {{ phaseSecondsLeft() }}s</strong>
                }
              </div>
            }

            @if (ADSQuizMaster.activePoll(); as poll) {
              <section class="card poll-card">
                <div class="poll-head">
                  <h3>{{ poll.question }}</h3>
                  @if (secondsLeft() !== null) {
                    <span class="timer-pill">⏱ {{ secondsLeft() }}s</span>
                  }
                </div>

                <!-- MCQ & QUIZ -->
                @if (poll.type === 'multiple_choice' || poll.type === 'quiz') {
                  @if (poll.type === 'quiz') {
                    <div class="player-name-box" [class.missing]="!hasValidQuizName()">
                      <div class="player-name-label">
                        <label for="quizPlayerInput">Your Name <span class="req-star">*</span></label>
                        @if (hasValidQuizName()) {
                          <span class="name-ok">✓ Ready to answer</span>
                        } @else {
                          <span class="name-req">Required to take the quiz</span>
                        }
                      </div>
                      <input
                        id="quizPlayerInput"
                        [(ngModel)]="authorName"
                        (ngModelChange)="onAuthorNameChange($event)"
                        name="quizPlayer"
                        maxlength="40"
                        class="player-input"
                        [class.invalid]="!hasValidQuizName()"
                        placeholder="Enter your name to unlock quiz answers"
                        required />
                      @if (quizNameError()) {
                        <div class="name-err">{{ quizNameError() }}</div>
                      }
                    </div>
                  }
                  <div class="options-stack">
                    @for (opt of poll.options; track opt._id) {
                      <button
                        type="button"
                        class="option-btn"
                        [class.selected]="selectedOptionId() === opt._id"
                        [class.correct]="poll.type === 'quiz' && poll.status === 'locked' && opt.isCorrect"
                        [class.name-locked]="poll.type === 'quiz' && !hasValidQuizName() && poll.status !== 'locked'"
                        [disabled]="poll.status === 'locked' || !!selectedOptionId() || (poll.type === 'quiz' && !hasValidQuizName())"
                        (click)="voteOption(poll._id, opt._id)">
                        <span>
                          {{ opt.text }}
                          @if (selectedOptionId() === opt._id && !poll.showResults) {
                            <em class="voted-tag">Selected</em>
                          }
                        </span>
                        @if (poll.showResults) {
                          <strong>{{ votePercent(opt.votes) }}% ({{ opt.votes }})</strong>
                        }
                      </button>
                    }
                  </div>
                }

                <!-- WORD CLOUD & OPEN TEXT -->
                @if (poll.type === 'word_cloud' || poll.type === 'open_text') {
                  <form (ngSubmit)="voteText(poll._id)" class="text-vote-form">
                    <input
                      [(ngModel)]="textVote"
                      name="textVote"
                      maxlength="200"
                      placeholder="Type a word or short answer"
                      [disabled]="poll.status === 'locked' || votedThisPoll()"
                      required />
                    <button type="submit" class="primary-btn" [disabled]="poll.status === 'locked' || votedThisPoll()">
                      {{ votedThisPoll() ? 'Sent' : 'Submit' }}
                    </button>
                  </form>
                  @if (poll.showResults) {
                    <div class="cloud">
                      @for (w of ADSQuizMaster.wordCloud(); track w.word) {
                        <span [style.fontSize.px]="14 + w.count * 4">{{ w.word }} ({{ w.count }})</span>
                      }
                    </div>
                  }
                }

                <!-- 1-5 STAR RATING -->
                @if (poll.type === 'rating') {
                  <div class="stars">
                    @for (star of [1, 2, 3, 4, 5]; track star) {
                      <button
                        type="button"
                        class="star-btn"
                        [class.picked]="selectedRating() === star"
                        [disabled]="poll.status === 'locked' || votedThisPoll()"
                        (click)="voteRating(poll._id, star)">
                        {{ star }} ★
                      </button>
                    }
                  </div>
                  @if (poll.showResults && ADSQuizMaster.ratingSummary(); as rs) {
                    <p class="rating-meta">Average: <strong>{{ rs.average }} / 5</strong> ({{ rs.count }} votes)</p>
                  }
                }

                <!-- 1-10 AGREEMENT / NPS SCALE -->
                @if (poll.type === 'scale') {
                  <div class="scale-grid">
                    @for (val of scaleValues; track val) {
                      <button
                        type="button"
                        class="scale-btn"
                        [class.picked]="selectedRating() === val"
                        [disabled]="poll.status === 'locked' || votedThisPoll()"
                        (click)="voteRating(poll._id, val)">
                        {{ val }}
                      </button>
                    }
                  </div>
                  <div class="scale-legend">
                    <span>1 · Strongly Disagree / Low</span>
                    <span>10 · Strongly Agree / High</span>
                  </div>
                  @if (poll.showResults && ADSQuizMaster.ratingSummary(); as rs) {
                    <p class="rating-meta">Average Score: <strong>{{ rs.average }} / 10</strong> ({{ rs.count }} responses)</p>
                  }
                }

                <!-- PRIORITY RANKING -->
                @if (poll.type === 'ranking') {
                  @if (!votedThisPoll() && poll.status === 'active') {
                    <p class="rank-hint">Move your top choices up, then click Submit Ranking:</p>
                    <div class="rank-list">
                      @for (item of rankingDraft(); track item._id; let idx = $index) {
                        <div class="rank-row">
                          <span class="rank-num">#{{ idx + 1 }}</span>
                          <span class="rank-text">{{ item.text }}</span>
                          <div class="rank-ctrls">
                            <button type="button" [disabled]="idx === 0" (click)="moveRank(idx, -1)">↑</button>
                            <button type="button" [disabled]="idx === rankingDraft().length - 1" (click)="moveRank(idx, 1)">↓</button>
                          </div>
                        </div>
                      }
                    </div>
                    <button type="button" class="primary-btn full-w" (click)="submitRanking(poll._id)">
                      Submit Priority Ranking
                    </button>
                  } @else {
                    <div class="rank-sent">✓ Ranking submitted</div>
                  }

                  @if (poll.showResults && ADSQuizMaster.rankingSummary(); as rsum) {
                    <div class="rank-results">
                      @for (r of rsum.items; track r.optionId; let idx = $index) {
                        <div class="rank-res-row">
                          <span><strong>#{{ idx + 1 }}</strong> {{ r.text }}</span>
                          <small>{{ r.points }} pts · Avg #{{ r.averageRank }}</small>
                        </div>
                      }
                    </div>
                  }
                }
              </section>
            } @else {
              <p class="empty">No active poll right now.</p>
            }
          }
        }
      </div>
    </div>
  `,
  styles: [`
    .room-backdrop { min-height: 100vh; padding: 1rem 0 2.5rem; background: #f1f5f9; color: #0f172a; }
    .room-backdrop.dark-theme { background: #0f172a; color: #f8fafc; }
    .room-shell { max-width: 660px; margin: 0 auto; padding: 0 1rem; }
    .room-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.9rem; gap: 0.75rem; flex-wrap: wrap; }
    .title-wrap { display: flex; align-items: center; gap: 0.7rem; }
    .brand-logo { max-height: 36px; max-width: 110px; object-fit: contain; border-radius: 6px; }
    .room-header h2 { margin: 0; font-size: 1.3rem; }
    .room-header small { color: #64748b; font-weight: 700; }
    .dark-theme .room-header small { color: #94a3b8; }
    .welcome-bar { background: var(--accent, #0284c7); color: #ffffff; border-radius: 10px; padding: 0.6rem 0.9rem; margin-bottom: 0.9rem; font-size: 0.88rem; font-weight: 600; }
    .tabs { display: flex; gap: 0.4rem; }
    .tabs button { background: #e2e8f0; border: none; border-radius: 999px; padding: 0.45rem 0.95rem; font-weight: 700; color: #0f172a; }
    .tabs button.active { background: var(--accent, #0284c7); color: #ffffff; }
    .dot { color: #22c55e; margin-left: 0.2rem; }
    .reaction-bar { display: flex; align-items: center; flex-wrap: wrap; gap: 0.4rem; margin-bottom: 0.9rem; background: #ffffff; padding: 0.5rem 0.75rem; border-radius: 12px; box-shadow: 0 2px 8px rgba(15, 23, 42, 0.05); }
    .dark-theme .reaction-bar { background: #1e293b; color: #e2e8f0; }
    .reaction-bar span { font-size: 0.78rem; font-weight: 700; color: #64748b; margin-right: 0.2rem; }
    .emoji-btn { background: #f1f5f9; border: none; border-radius: 999px; padding: 0.3rem 0.6rem; font-size: 1.05rem; transition: transform 0.1s ease; }
    .emoji-btn:active { transform: scale(1.22); }
    .dark-theme .emoji-btn { background: #334155; }
    .gate-banner { background: #e0f2fe; color: #0369a1; padding: 0.6rem 0.85rem; border-radius: 8px; font-size: 0.86rem; font-weight: 600; }
    .gate-banner.warn { background: #fef3c7; color: #92400e; }
    .quiz-banner { background: #0f172a; color: #f8fafc; border-radius: 12px; padding: 0.7rem 1rem; margin-bottom: 0.85rem; display: flex; justify-content: space-between; align-items: center; font-size: 0.9rem; }
    .dark-theme .quiz-banner { background: #1e293b; border: 1px solid #334155; }
    .quiz-banner strong { color: #fde68a; }
    .quiz-banner.done { background: #065f46; color: #ecfdf5; justify-content: center; font-weight: 700; }
    .card { background: #ffffff; color: #0f172a; border-radius: 14px; padding: 1.15rem; box-shadow: 0 4px 16px rgba(15, 23, 42, 0.06); margin-bottom: 1rem; }
    .dark-theme .card { background: #1e293b; color: #f8fafc; border: 1px solid #334155; }
    .poll-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 0.75rem; }
    .poll-head h3 { margin: 0; }
    .timer-pill { background: #fef3c7; color: #92400e; font-weight: 800; padding: 0.25rem 0.65rem; border-radius: 999px; white-space: nowrap; font-size: 0.9rem; }
    .join-box { display: flex; flex-direction: column; gap: 0.85rem; }
    .join-box input, .ask-box textarea, .ask-box input, .text-vote-form input, .player-input { width: 100%; padding: 0.7rem 0.85rem; border: 1px solid #cbd5e1; border-radius: 8px; background: #ffffff; color: #0f172a; }
    .primary-btn { background: var(--accent, #0284c7); color: #ffffff; border: none; border-radius: 8px; padding: 0.7rem 1.2rem; font-weight: 700; }
    .primary-btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .full-w { width: 100%; margin-top: 0.75rem; }
    .host-link { text-align: center; color: #475569; font-size: 0.9rem; text-decoration: none; }
    .dark-theme .host-link { color: #94a3b8; }
    .ask-row { display: flex; gap: 0.6rem; margin-top: 0.6rem; }
    .q-card.highlighted { border: 2px solid var(--accent, #0284c7); }
    .q-card p { margin: 0 0 0.75rem; line-height: 1.45; }
    .q-card footer { display: flex; justify-content: space-between; align-items: center; }
    .vote-btn { background: #f1f5f9; border: 1px solid #cbd5e1; border-radius: 999px; padding: 0.35rem 0.8rem; font-weight: 700; color: #0f172a; }
    .vote-btn.voted { background: var(--accent, #0284c7); color: #ffffff; border-color: var(--accent, #0284c7); }
    .options-stack { display: flex; flex-direction: column; gap: 0.65rem; margin-top: 1rem; }
    .option-btn { display: flex; justify-content: space-between; align-items: center; padding: 0.85rem 1rem; border-radius: 10px; border: 1px solid #cbd5e1; background: #f8fafc; color: #0f172a; text-align: left; }
    .option-btn.selected { border: 2px solid var(--accent, #0284c7); background: #e0f2fe; font-weight: 700; }
    .option-btn.correct { border: 2px solid #10b981; background: #d1fae5; color: #065f46; font-weight: 700; }
    .option-btn.name-locked { opacity: 0.55; cursor: not-allowed; }
    .voted-tag { font-style: normal; font-size: 0.78rem; margin-left: 0.5rem; padding: 0.12rem 0.45rem; border-radius: 999px; background: var(--accent, #0284c7); color: #ffffff; }
    .player-name-box { margin-top: 0.85rem; padding: 0.75rem; border-radius: 10px; border: 1px solid #bbf7d0; background: #f0fdf4; color: #0f172a; }
    .player-name-box.missing { border-color: #f59e0b; background: #fffbeb; }
    .player-name-label { display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; margin-bottom: 0.4rem; font-size: 0.84rem; font-weight: 700; }
    .req-star { color: #dc2626; }
    .name-req { color: #b45309; font-size: 0.78rem; font-weight: 700; }
    .name-ok { color: #047857; font-size: 0.78rem; font-weight: 700; }
    .player-input.invalid { border-color: #f59e0b; }
    .name-err { color: #b91c1c; font-size: 0.82rem; font-weight: 600; margin-top: 0.4rem; }
    .text-vote-form { display: flex; gap: 0.6rem; margin-top: 0.85rem; }
    .cloud { display: flex; flex-wrap: wrap; gap: 0.75rem; margin-top: 1rem; align-items: center; }
    .stars { display: flex; gap: 0.5rem; flex-wrap: wrap; margin-top: 0.85rem; }
    .star-btn { padding: 0.65rem 1rem; border-radius: 10px; border: 1px solid #cbd5e1; background: #ffffff; color: #0f172a; font-weight: 700; }
    .star-btn.picked, .scale-btn.picked { background: var(--accent, #0284c7); color: #ffffff; border-color: var(--accent, #0284c7); }
    .scale-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 0.45rem; margin-top: 0.9rem; }
    .scale-btn { padding: 0.65rem 0.25rem; border-radius: 8px; border: 1px solid #cbd5e1; background: #f8fafc; color: #0f172a; font-weight: 800; font-size: 0.95rem; }
    .scale-legend { display: flex; justify-content: space-between; font-size: 0.75rem; color: #64748b; margin-top: 0.4rem; }
    .rank-hint { margin: 0.75rem 0 0.5rem; font-size: 0.84rem; color: #64748b; }
    .rank-list { display: flex; flex-direction: column; gap: 0.45rem; }
    .rank-row { display: flex; align-items: center; gap: 0.6rem; padding: 0.6rem 0.75rem; border-radius: 9px; border: 1px solid #cbd5e1; background: #f8fafc; color: #0f172a; }
    .rank-num { background: #0f172a; color: #ffffff; font-size: 0.78rem; font-weight: 800; padding: 0.16rem 0.45rem; border-radius: 6px; }
    .rank-text { flex: 1; font-weight: 600; }
    .rank-ctrls { display: flex; gap: 0.3rem; }
    .rank-ctrls button { background: #ffffff; border: 1px solid #cbd5e1; border-radius: 6px; padding: 0.25rem 0.55rem; font-weight: 800; }
    .rank-ctrls button:disabled { opacity: 0.35; cursor: not-allowed; }
    .rank-sent { margin-top: 0.8rem; background: #d1fae5; color: #065f46; padding: 0.55rem 0.8rem; border-radius: 8px; font-weight: 700; font-size: 0.86rem; }
    .rank-results { margin-top: 0.9rem; display: flex; flex-direction: column; gap: 0.4rem; }
    .rank-res-row { display: flex; justify-content: space-between; padding: 0.45rem 0.65rem; border-radius: 8px; background: #f8fafc; color: #0f172a; font-size: 0.88rem; }
    .rating-meta { margin-top: 1rem; color: #475569; }
    .dark-theme .rating-meta { color: #cbd5e1; }
    .empty { text-align: center; color: #64748b; padding: 2rem; }
  `]
})
export class ParticipantRoomComponent implements OnInit, OnDestroy {
  ADSQuizMaster = inject(ADSQuizMasterSocketService);
  private route = inject(ActivatedRoute);

  private readonly playerNameStorageKey = 'ADSQuizMaster_player_name';
  readonly reactionEmojis = ['👍', '❤️', '🔥', '👏', '🎉', '🤔'];
  readonly scaleValues = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

  tab = signal<'qa' | 'polls'>('qa');
  joining = signal(false);
  secondsLeft = signal<number | null>(null);
  phaseSecondsLeft = signal<number | null>(null);
  selectedOptionId = signal<string | null>(null);
  selectedRating = signal<number | null>(null);
  votedThisPoll = signal(false);
  rankingDraft = signal<PollOption[]>([]);
  quizNameError = signal<string | null>(null);

  codeInput = '';
  passcodeInput = '';
  questionText = '';
  authorName = localStorage.getItem(this.playerNameStorageKey) || '';
  textVote = '';

  private pollShownAt = Date.now();
  private lastPollId: string | null = null;
  private tickHandle: ReturnType<typeof setInterval> | null = null;

  isDarkTheme = computed(() => this.ADSQuizMaster.currentEvent()?.themeMode === 'dark');
  brandColor = computed(() => this.ADSQuizMaster.currentEvent()?.brandColor || '#0284c7');
  allowAnonymousQa = computed(() => this.ADSQuizMaster.currentEvent()?.allowAnonymousQa !== false);

  constructor() {
    effect(() => {
      const poll = this.ADSQuizMaster.activePoll();
      if (poll && poll._id !== this.lastPollId) {
        this.lastPollId = poll._id;
        this.pollShownAt = Date.now();
        this.selectedOptionId.set(null);
        this.selectedRating.set(null);
        this.votedThisPoll.set(false);
        this.rankingDraft.set(poll.type === 'ranking' ? [...poll.options] : []);
        if (poll.status === 'active') {
          this.tab.set('polls');
        }
      } else if (!poll) {
        this.lastPollId = null;
        this.selectedOptionId.set(null);
        this.selectedRating.set(null);
        this.votedThisPoll.set(false);
        this.rankingDraft.set([]);
      }
    }, { allowSignalWrites: true });
  }

  ngOnInit(): void {
    const code = this.route.snapshot.paramMap.get('code');
    if (code) {
      this.codeInput = code.toUpperCase();
      this.ADSQuizMaster.joinRoom(code, 'participant').catch(() => {});
    }

    this.tickHandle = setInterval(() => {
      const now = Date.now();
      const endsAt = this.ADSQuizMaster.pollEndsAt();
      this.secondsLeft.set(endsAt ? Math.max(0, Math.ceil((endsAt - now) / 1000)) : null);

      const phaseEnd = this.ADSQuizMaster.quizAutoState().phaseEndsAt;
      this.phaseSecondsLeft.set(phaseEnd ? Math.max(0, Math.ceil((phaseEnd - now) / 1000)) : null);
    }, 250);
  }

  ngOnDestroy(): void {
    if (this.tickHandle) clearInterval(this.tickHandle);
  }

  visibleQuestions = computed(() =>
    this.ADSQuizMaster.questions().filter((q) => q.status === 'approved' || q.status === 'answered')
  );

  totalVotes = computed(() =>
    (this.ADSQuizMaster.activePoll()?.options || []).reduce((sum, o) => sum + o.votes, 0)
  );

  async joinByCode(): Promise<void> {
    if (!this.codeInput.trim()) return;
    this.joining.set(true);
    try {
      await this.ADSQuizMaster.joinRoom(this.codeInput, 'participant', this.passcodeInput.trim());
    } catch {
      // Error banner & roomBlockCode handled in service
    } finally {
      this.joining.set(false);
    }
  }

  votePercent(count: number): number {
    const total = this.totalVotes();
    return total ? Math.round((count / total) * 100) : 0;
  }

  ask(): void {
    if (!this.questionText.trim()) return;
    if (!this.allowAnonymousQa() && !this.authorName.trim()) {
      this.ADSQuizMaster.errorBanner.set('Enter your name before submitting a question.');
      return;
    }
    this.ADSQuizMaster.submitQuestion(this.questionText, this.authorName);
    this.questionText = '';
  }

  hasValidQuizName(): boolean {
    return this.authorName.trim().length > 0;
  }

  onAuthorNameChange(value: string): void {
    const trimmed = String(value || '').trim();
    if (trimmed) {
      localStorage.setItem(this.playerNameStorageKey, trimmed.slice(0, 40));
      this.quizNameError.set(null);
    } else {
      localStorage.removeItem(this.playerNameStorageKey);
    }
  }

  voteOption(pollId: string, optionId: string): void {
    if (this.selectedOptionId()) return;

    const isQuiz = this.ADSQuizMaster.activePoll()?.type === 'quiz';
    const cleanName = this.authorName.trim().slice(0, 40);
    if (isQuiz && !cleanName) {
      this.quizNameError.set('Please enter your name before answering the quiz.');
      return;
    }

    this.quizNameError.set(null);
    if (cleanName) localStorage.setItem(this.playerNameStorageKey, cleanName);

    this.selectedOptionId.set(optionId);
    this.votedThisPoll.set(true);
    this.ADSQuizMaster.castVote({
      pollId,
      optionId,
      displayName: cleanName || 'Player',
      responseMs: Date.now() - this.pollShownAt
    });
  }

  voteText(pollId: string): void {
    if (!this.textVote.trim() || this.votedThisPoll()) return;
    this.votedThisPoll.set(true);
    this.ADSQuizMaster.castVote({ pollId, textValue: this.textVote });
    this.textVote = '';
  }

  voteRating(pollId: string, val: number): void {
    if (this.votedThisPoll()) return;
    this.selectedRating.set(val);
    this.votedThisPoll.set(true);
    this.ADSQuizMaster.castVote({ pollId, ratingValue: val });
  }

  moveRank(index: number, delta: number): void {
    const target = index + delta;
    const list = [...this.rankingDraft()];
    if (target < 0 || target >= list.length) return;
    const temp = list[index];
    list[index] = list[target];
    list[target] = temp;
    this.rankingDraft.set(list);
  }

  submitRanking(pollId: string): void {
    if (this.votedThisPoll()) return;
    const order = this.rankingDraft().map((o) => o._id);
    if (!order.length) return;
    this.votedThisPoll.set(true);
    this.ADSQuizMaster.castVote({ pollId, rankingOrder: order });
  }
}
