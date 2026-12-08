import { Component, OnDestroy, OnInit, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { BRAND } from '../brand.config';
import { ADSQuizMasterSocketService, PollOption } from '../services/ADSQuizMaster-socket.service';
import { BrandFooterComponent } from './brand-footer.component';

@Component({
  selector: 'app-participant-room',
  standalone: true,
  imports: [FormsModule, RouterLink, BrandFooterComponent],
  template: `
    <div
      class="room-backdrop"
      [class.dark-theme]="isDarkTheme()"
      [class.join-hero]="!ADSQuizMaster.joinCode()"
      [style.--accent]="brandColor()">

      <div class="room-shell">
        @if (!ADSQuizMaster.joinCode()) {
          <!-- Attractive Entry / Join Screen -->
          <div class="join-screen">
            <div class="join-brand">
              <div class="join-logo">
                <svg viewBox="0 0 36 36" width="26" height="26" fill="none">
                  <path d="M4 19h6l3.5-9 5 16 4-10 3 3h6.5" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" />
                </svg>
              </div>
              <h1>{{ brand.productName }}</h1>
              <p>{{ brand.tagline }}</p>
            </div>

            @if (ADSQuizMaster.errorBanner(); as err) {
              <div class="error-toast">{{ err }}</div>
            }

            <form (ngSubmit)="joinByCode()" class="card join-box">
              @if (ADSQuizMaster.roomBlockCode() === 'PASSCODE_REQUIRED') {
                <div class="gate-banner">🔒 This room is protected. Enter the host's passcode to join.</div>
              } @else if (ADSQuizMaster.roomBlockCode() === 'ROOM_FULL') {
                <div class="gate-banner warn">Room is at live capacity. Wait for an open seat or ask the host.</div>
              } @else if (ADSQuizMaster.roomBlockCode() === 'ROOM_LOCKED') {
                <div class="gate-banner warn">The host has locked this room to new participants.</div>
              }

              <label class="code-label">
                <span>Joining as a participant?</span>
                <input
                  [(ngModel)]="codeInput"
                  name="code"
                  maxlength="10"
                  class="code-input"
                  placeholder="# ENTER ROOM CODE"
                  required />
              </label>

              @if (ADSQuizMaster.roomBlockCode() === 'PASSCODE_REQUIRED' || passcodeInput) {
                <input
                  [(ngModel)]="passcodeInput"
                  name="passcode"
                  type="password"
                  placeholder="Enter room passcode"
                  required />
              }

              <button type="submit" class="primary-btn big-btn" [disabled]="joining()">
                {{ joining() ? 'Joining Room...' : 'Join Live Session →' }}
              </button>

              <div class="host-cta">
                <span>Hosting an event or workshop?</span>
                <a routerLink="/login">Host Sign In / Free Sign Up →</a>
              </div>
            </form>
          </div>
        } @else {
          <!-- Live Active Participant Room -->
          <header class="room-header">
            <div class="title-wrap">
              @if (ADSQuizMaster.currentEvent()?.brandLogoUrl; as logo) {
                <img [src]="logo" alt="Event logo" class="brand-logo" />
              } @else {
                <div class="mini-logo">
                  <svg viewBox="0 0 36 36" width="18" height="18" fill="none">
                    <path d="M4 19h6l3.5-9 5 16 4-10 3 3h6.5" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" />
                  </svg>
                </div>
              }
              <div>
                <h2>{{ ADSQuizMaster.eventTitle() }}</h2>
                <small>
                  <span class="live-pulse-dot"></span>
                  #{{ ADSQuizMaster.joinCode() }} · {{ ADSQuizMaster.liveParticipants() }} live
                </small>
              </div>
            </div>

            <div class="tabs">
              <button type="button" (click)="tab.set('qa')" [class.active]="tab() === 'qa'">Q&amp;A</button>
              <button type="button" (click)="tab.set('polls')" [class.active]="tab() === 'polls'">
                Polls @if (ADSQuizMaster.activePoll()) { <span class="dot">●</span> }
              </button>
            </div>
          </header>

          @if (ADSQuizMaster.currentEvent()?.welcomeMessage; as welcome) {
            <div class="welcome-bar">{{ welcome }}</div>
          }

          @if (ADSQuizMaster.errorBanner(); as err) {
            <div class="error-toast">{{ err }}</div>
          }

          @if (ADSQuizMaster.currentEvent()?.reactionsEnabled) {
            <div class="reaction-bar">
              <span>React live:</span>
              <div class="emoji-row">
                @for (em of reactionEmojis; track em) {
                  <button type="button" class="emoji-btn" (click)="ADSQuizMaster.sendReaction(em)">{{ em }}</button>
                }
              </div>
            </div>
          }

          @if (tab() === 'qa') {
            <form (ngSubmit)="ask()" class="card ask-box">
              <textarea
                [(ngModel)]="questionText"
                name="q"
                rows="3"
                maxlength="300"
                placeholder="Ask the speaker a question..."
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
                  @if (q.isHighlighted) {
                    <span class="stage-tag">★ ON STAGE NOW</span>
                  }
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
                <div class="empty-state">No questions yet. Be the first to ask!</div>
              }
            </div>
          } @else {
            @if (ADSQuizMaster.quizAutoState().phase === 'finished') {
              <div class="quiz-banner done">
                🏆 Quiz finished! Check the stage screen for the final podium.
              </div>
            } @else if (ADSQuizMaster.quizAutoState().running) {
              <div class="quiz-banner">
                <span>Question {{ ADSQuizMaster.quizAutoState().currentIndex + 1 }} of {{ ADSQuizMaster.quizAutoState().total }}</span>
                @if (ADSQuizMaster.quizAutoState().paused) {
                  <strong>Paused</strong>
                } @else if (ADSQuizMaster.quizAutoState().phase === 'reveal' && phaseSecondsLeft() !== null) {
                  <strong>Next in {{ phaseSecondsLeft() }}s</strong>
                } @else if (ADSQuizMaster.quizAutoState().phase === 'leaderboard' && phaseSecondsLeft() !== null) {
                  <strong>Podium · Next Q in {{ phaseSecondsLeft() }}s</strong>
                }
              </div>
            }

            @if (ADSQuizMaster.activePoll(); as poll) {
              <section class="card poll-card">
                <div class="poll-head">
                  <div>
                    <span class="poll-kicker">{{ poll.type.replace('_', ' ') }}</span>
                    <h3>{{ poll.question }}</h3>
                  </div>
                  @if (secondsLeft() !== null) {
                    <span class="timer-pill">⏱ {{ secondsLeft() }}s</span>
                  }
                </div>

                @if (poll.type === 'multiple_choice' || poll.type === 'quiz') {
                  @if (poll.type === 'quiz') {
                    <div class="player-name-box" [class.missing]="!hasValidQuizName()">
                      <div class="player-name-label">
                        <label for="quizPlayerInput">Your Name <span class="req-star">*</span></label>
                        @if (hasValidQuizName()) {
                          <span class="name-ok">✓ Ready to answer</span>
                        } @else {
                          <span class="name-req">Required to play</span>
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
                        @if (poll.showResults) {
                          <span class="opt-bg-fill" [style.width.%]="votePercent(opt.votes)"></span>
                        }
                        <span class="opt-content">
                          {{ opt.text }}
                          @if (selectedOptionId() === opt._id && !poll.showResults) {
                            <em class="voted-tag">Selected</em>
                          }
                        </span>
                        @if (poll.showResults) {
                          <strong class="opt-pct">{{ votePercent(opt.votes) }}% ({{ opt.votes }})</strong>
                        }
                      </button>
                    }
                  </div>
                }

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
                      {{ votedThisPoll() ? 'Sent ✓' : 'Submit' }}
                    </button>
                  </form>
                  @if (poll.showResults) {
                    <div class="cloud">
                      @for (w of ADSQuizMaster.wordCloud(); track w.word) {
                        <span class="cloud-pill" [style.fontSize.px]="14 + w.count * 3">{{ w.word }} ({{ w.count }})</span>
                      }
                    </div>
                  }
                }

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
                    <span>1 · Strongly Disagree</span>
                    <span>10 · Strongly Agree</span>
                  </div>
                  @if (poll.showResults && ADSQuizMaster.ratingSummary(); as rs) {
                    <p class="rating-meta">Average Score: <strong>{{ rs.average }} / 10</strong> ({{ rs.count }} responses)</p>
                  }
                }

                @if (poll.type === 'ranking') {
                  @if (!votedThisPoll() && poll.status === 'active') {
                    <p class="rank-hint">Order your top choices using ↑ ↓, then submit:</p>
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
                    <div class="rank-sent">✓ Your ranking has been recorded</div>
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
              <div class="empty-state">No active poll right now. Stay tuned!</div>
            }
          }
        }
      </div>

      <app-brand-footer [dark]="isDarkTheme() || !ADSQuizMaster.joinCode()" [compact]="true"></app-brand-footer>
    </div>
  `,
  styles: [`
    .room-backdrop { min-height: 100vh; display: flex; flex-direction: column; justify-content: space-between; padding: 1rem 0 0; background: #f1f5f9; color: #0f172a; }
    .room-backdrop.join-hero { background: radial-gradient(circle at 20% 15%, #1e3a8a 0%, #0f172a 52%, #020617 100%); color: #f8fafc; }
    .room-backdrop.dark-theme { background: #0f172a; color: #f8fafc; }
    .room-shell { max-width: 660px; width: 100%; margin: 0 auto; padding: 0 1rem; flex: 1; display: flex; flex-direction: column; }
    .join-screen { margin: auto 0; padding: 1.5rem 0; }
    .join-brand { text-align: center; margin-bottom: 1.5rem; }
    .join-logo {
      width: 56px;
      height: 56px;
      margin: 0 auto 0.85rem;
      border-radius: 16px;
      background: linear-gradient(135deg, #2563eb 0%, #06b6d4 100%);
      display: flex;
      align-items: center;
      justify-content: center;
      box-shadow: 0 14px 34px rgba(6, 182, 212, 0.35);
    }
    .join-brand h1 { margin: 0; font-size: 2rem; color: #ffffff; }
    .join-brand p { margin: 0.3rem 0 0; color: #94a3b8; font-size: 0.94rem; }
    .code-label { display: flex; flex-direction: column; gap: 0.45rem; font-size: 0.86rem; font-weight: 700; color: #334155; text-align: center; }
    .code-input { text-align: center; font-size: 1.3rem !important; font-weight: 800; letter-spacing: 0.14em; text-transform: uppercase; padding: 0.9rem !important; background: #f8fafc; }
    .big-btn { padding: 0.9rem 1.2rem !important; font-size: 1rem !important; }
    .host-cta { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.4rem; padding-top: 0.8rem; border-top: 1px solid #f1f5f9; font-size: 0.84rem; color: #64748b; }
    .host-cta a { color: #2563eb; text-decoration: none; font-weight: 700; }
    .room-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.95rem; gap: 0.75rem; flex-wrap: wrap; }
    .title-wrap { display: flex; align-items: center; gap: 0.7rem; }
    .mini-logo { width: 36px; height: 36px; border-radius: 10px; background: var(--accent, #2563eb); display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
    .brand-logo { max-height: 38px; max-width: 115px; object-fit: contain; border-radius: 7px; }
    .room-header h2 { margin: 0; font-size: 1.25rem; }
    .room-header small { display: inline-flex; align-items: center; gap: 0.35rem; color: #64748b; font-weight: 700; font-size: 0.8rem; }
    .dark-theme .room-header small { color: #94a3b8; }
    .welcome-bar { background: var(--accent, #2563eb); color: #ffffff; border-radius: 12px; padding: 0.68rem 0.95rem; margin-bottom: 0.9rem; font-size: 0.88rem; font-weight: 600; box-shadow: var(--sp-shadow-sm); }
    .tabs { display: flex; gap: 0.35rem; background: rgba(15, 23, 42, 0.08); padding: 4px; border-radius: 999px; }
    .dark-theme .tabs { background: rgba(255, 255, 255, 0.08); }
    .tabs button { background: transparent; border: none; border-radius: 999px; padding: 0.44rem 1rem; font-weight: 700; color: #475569; font-size: 0.86rem; }
    .dark-theme .tabs button { color: #cbd5e1; }
    .tabs button.active { background: var(--accent, #2563eb); color: #ffffff; box-shadow: 0 3px 10px rgba(0, 0, 0, 0.14); }
    .dot { color: #4ade80; margin-left: 0.2rem; }
    .reaction-bar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0.45rem; margin-bottom: 0.9rem; background: #ffffff; padding: 0.5rem 0.8rem; border-radius: 14px; box-shadow: var(--sp-shadow-sm); }
    .dark-theme .reaction-bar { background: #1e293b; border: 1px solid #334155; }
    .reaction-bar span { font-size: 0.78rem; font-weight: 700; color: #64748b; }
    .emoji-row { display: flex; gap: 0.32rem; flex-wrap: wrap; }
    .emoji-btn { background: #f1f5f9; border: none; border-radius: 999px; padding: 0.32rem 0.62rem; font-size: 1.1rem; }
    .emoji-btn:hover { transform: scale(1.14); background: #e2e8f0; }
    .dark-theme .emoji-btn { background: #334155; }
    .gate-banner { background: #eff6ff; color: #1d4ed8; padding: 0.65rem 0.85rem; border-radius: 10px; font-size: 0.86rem; font-weight: 600; }
    .gate-banner.warn { background: #fef3c7; color: #92400e; }
    .quiz-banner { background: #0f172a; color: #f8fafc; border-radius: 12px; padding: 0.75rem 1rem; margin-bottom: 0.9rem; display: flex; justify-content: space-between; align-items: center; font-size: 0.9rem; }
    .dark-theme .quiz-banner { background: #1e293b; border: 1px solid #334155; }
    .quiz-banner strong { color: #fde68a; }
    .quiz-banner.done { background: linear-gradient(135deg, #065f46, #047857); color: #ecfdf5; justify-content: center; font-weight: 700; }
    .card { background: #ffffff; color: #0f172a; border-radius: 16px; padding: 1.25rem; box-shadow: var(--sp-shadow-md); margin-bottom: 1rem; }
    .dark-theme .card { background: #1e293b; color: #f8fafc; border: 1px solid #334155; }
    .poll-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 0.75rem; }
    .poll-kicker { display: inline-block; font-size: 0.68rem; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; color: var(--accent, #2563eb); margin-bottom: 0.25rem; }
    .poll-head h3 { margin: 0; font-size: 1.18rem; line-height: 1.3; }
    .timer-pill { background: #fef3c7; color: #92400e; font-weight: 800; padding: 0.28rem 0.7rem; border-radius: 999px; white-space: nowrap; font-size: 0.9rem; }
    .join-box { display: flex; flex-direction: column; gap: 0.9rem; }
    .join-box input, .ask-box textarea, .ask-box input, .text-vote-form input, .player-input { width: 100%; padding: 0.74rem 0.9rem; border: 1.5px solid #cbd5e1; border-radius: 10px; background: #ffffff; color: #0f172a; font-size: 0.94rem; }
    .primary-btn { background: var(--accent, #2563eb); color: #ffffff; border: none; border-radius: 10px; padding: 0.74rem 1.25rem; font-weight: 700; font-size: 0.92rem; }
    .primary-btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .full-w { width: 100%; margin-top: 0.8rem; }
    .ask-row { display: flex; gap: 0.6rem; margin-top: 0.65rem; }
    .stage-tag { display: inline-block; background: var(--accent, #2563eb); color: #ffffff; font-size: 0.68rem; font-weight: 800; padding: 0.16rem 0.55rem; border-radius: 999px; margin-bottom: 0.45rem; letter-spacing: 0.04em; }
    .q-card.highlighted { border: 2px solid var(--accent, #2563eb); }
    .q-card p { margin: 0 0 0.75rem; line-height: 1.48; font-weight: 500; }
    .q-card footer { display: flex; justify-content: space-between; align-items: center; }
    .vote-btn { background: #f1f5f9; border: 1px solid #cbd5e1; border-radius: 999px; padding: 0.36rem 0.85rem; font-weight: 800; color: #0f172a; }
    .vote-btn.voted { background: var(--accent, #2563eb); color: #ffffff; border-color: var(--accent, #2563eb); }
    .options-stack { display: flex; flex-direction: column; gap: 0.65rem; margin-top: 1rem; }
    .option-btn { position: relative; overflow: hidden; display: flex; justify-content: space-between; align-items: center; padding: 0.92rem 1.05rem; border-radius: 12px; border: 1.5px solid #cbd5e1; background: #f8fafc; color: #0f172a; text-align: left; font-size: 0.95rem; font-weight: 600; }
    .opt-bg-fill { position: absolute; inset: 0 auto 0 0; background: rgba(37, 99, 235, 0.14); transition: width 0.35s ease; z-index: 0; }
    .option-btn.correct .opt-bg-fill { background: rgba(16, 185, 129, 0.25); }
    .opt-content, .opt-pct { position: relative; z-index: 1; }
    .option-btn.selected { border: 2px solid var(--accent, #2563eb); background: #eff6ff; font-weight: 700; }
    .option-btn.correct { border: 2px solid #10b981; background: #d1fae5; color: #065f46; font-weight: 700; }
    .option-btn.name-locked { opacity: 0.55; cursor: not-allowed; }
    .voted-tag { font-style: normal; font-size: 0.74rem; margin-left: 0.5rem; padding: 0.14rem 0.5rem; border-radius: 999px; background: var(--accent, #2563eb); color: #ffffff; }
    .player-name-box { margin-top: 0.9rem; padding: 0.8rem; border-radius: 12px; border: 1.5px solid #86efac; background: #f0fdf4; color: #0f172a; }
    .player-name-box.missing { border-color: #f59e0b; background: #fffbeb; }
    .player-name-label { display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; margin-bottom: 0.45rem; font-size: 0.84rem; font-weight: 700; }
    .req-star { color: #dc2626; }
    .name-req { color: #b45309; font-size: 0.78rem; font-weight: 700; }
    .name-ok { color: #047857; font-size: 0.78rem; font-weight: 700; }
    .player-input.invalid { border-color: #f59e0b; }
    .name-err { color: #b91c1c; font-size: 0.82rem; font-weight: 600; margin-top: 0.4rem; }
    .text-vote-form { display: flex; gap: 0.6rem; margin-top: 0.9rem; }
    .cloud { display: flex; flex-wrap: wrap; gap: 0.55rem; margin-top: 1rem; align-items: center; }
    .cloud-pill { background: #eff6ff; color: #1d4ed8; padding: 0.25rem 0.65rem; border-radius: 999px; font-weight: 700; }
    .stars { display: flex; gap: 0.5rem; flex-wrap: wrap; margin-top: 0.9rem; }
    .star-btn { padding: 0.7rem 1.05rem; border-radius: 11px; border: 1.5px solid #cbd5e1; background: #ffffff; color: #0f172a; font-weight: 800; font-size: 0.96rem; }
    .star-btn.picked, .scale-btn.picked { background: var(--accent, #2563eb); color: #ffffff; border-color: var(--accent, #2563eb); }
    .scale-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 0.45rem; margin-top: 0.9rem; }
    .scale-btn { padding: 0.7rem 0.25rem; border-radius: 10px; border: 1.5px solid #cbd5e1; background: #f8fafc; color: #0f172a; font-weight: 800; font-size: 0.96rem; }
    .scale-legend { display: flex; justify-content: space-between; font-size: 0.74rem; color: #64748b; margin-top: 0.45rem; }
    .rank-hint { margin: 0.8rem 0 0.55rem; font-size: 0.84rem; color: #64748b; }
    .rank-list { display: flex; flex-direction: column; gap: 0.45rem; }
    .rank-row { display: flex; align-items: center; gap: 0.6rem; padding: 0.62rem 0.8rem; border-radius: 10px; border: 1.5px solid #cbd5e1; background: #f8fafc; color: #0f172a; }
    .rank-num { background: #0f172a; color: #ffffff; font-size: 0.78rem; font-weight: 800; padding: 0.18rem 0.48rem; border-radius: 6px; }
    .rank-text { flex: 1; font-weight: 600; }
    .rank-ctrls { display: flex; gap: 0.3rem; }
    .rank-ctrls button { background: #ffffff; border: 1px solid #cbd5e1; border-radius: 7px; padding: 0.28rem 0.58rem; font-weight: 800; }
    .rank-ctrls button:disabled { opacity: 0.35; cursor: not-allowed; }
    .rank-sent { margin-top: 0.85rem; background: #d1fae5; color: #065f46; padding: 0.6rem 0.85rem; border-radius: 9px; font-weight: 700; font-size: 0.86rem; }
    .rank-results { margin-top: 0.9rem; display: flex; flex-direction: column; gap: 0.4rem; }
    .rank-res-row { display: flex; justify-content: space-between; padding: 0.5rem 0.7rem; border-radius: 9px; background: #f8fafc; color: #0f172a; font-size: 0.88rem; }
    .rating-meta { margin-top: 1rem; color: #475569; }
    .dark-theme .rating-meta { color: #cbd5e1; }
    .empty-state { text-align: center; color: #64748b; padding: 2.2rem 1rem; font-size: 0.94rem; }
  `]
})
export class ParticipantRoomComponent implements OnInit, OnDestroy {
  ADSQuizMaster = inject(ADSQuizMasterSocketService);
  private route = inject(ActivatedRoute);

  readonly brand = BRAND;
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
  brandColor = computed(() => this.ADSQuizMaster.currentEvent()?.brandColor || '#2563eb');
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
        if (poll.status === 'active') this.tab.set('polls');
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
      // handled in service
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
