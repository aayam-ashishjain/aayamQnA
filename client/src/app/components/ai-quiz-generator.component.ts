import { Component, Input, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  ADSQuizMasterSocketService,
  AiGeneratedQuestion
} from '../services/ADSQuizMaster-socket.service';

interface EditableAiDraft {
  id: number;
  question: string;
  options: string[];
  correctIndex: number;
  timerSeconds: number;
  explanation: string;
  added: boolean;
}

interface IntentionOption {
  value: string;
  icon: string;
  label: string;
  desc: string;
}

@Component({
  selector: 'app-ai-quiz-generator',
  standalone: true,
  imports: [FormsModule],
  template: `
    <section class="ai-card">
      <div class="ai-head">
        <div>
          <div class="ai-title-row">
            <span class="ai-badge">✨ AI ENGINE</span>
            <h4>AI Quiz Question Generator</h4>
          </div>
          <p class="ai-sub">
            Generate projector-ready questions tailored by topic area, difficulty, audience maturity, and session intention.
          </p>
        </div>

        @if (ADSQuizMaster.aiStatus(); as st) {
          <div class="quota-pill" [class.off]="!st.enabled" [class.empty]="st.enabled && st.remainingToday <= 0">
            @if (!st.enabled) {
              <span>Not configured (add GEMINI_API_KEY or GROQ_API_KEY)</span>
            } @else {
              <span>{{ st.remainingToday }} / {{ st.dailyLimit }} AI runs left today · max {{ st.maxQuestionsPerCall }} Qs/run</span>
            }
          </div>
        }
      </div>

      @if (error()) {
        <div class="inline-err">{{ error() }}</div>
      }
      @if (success()) {
        <div class="inline-ok">{{ success() }}</div>
      }

      <form (ngSubmit)="generate()" class="ai-form">
        <!-- Row 1: Topic Area + Quick Chips -->
        <div class="field-block">
          <label class="field-lbl" for="aiAreaInput">Topic / Area <span class="req">*</span></label>
          <input
            id="aiAreaInput"
            [(ngModel)]="area"
            name="aiArea"
            maxlength="140"
            placeholder="e.g. Scrum & Agile Delivery, Databricks Medallion Architecture, Cyber Security Awareness"
            required />
          <div class="quick-chips">
            @for (preset of areaPresets; track preset) {
              <button type="button" class="chip-btn" (click)="area = preset">{{ preset }}</button>
            }
          </div>
        </div>

        <!-- Row 2: Intention Selector (5 Visual Cards) -->
        <div class="field-block">
          <span class="field-lbl">Session Intention</span>
          <div class="intention-grid">
            @for (item of intentions; track item.value) {
              <button
                type="button"
                class="intent-card"
                [class.active]="intention === item.value"
                (click)="intention = item.value">
                <span class="intent-ico">{{ item.icon }}</span>
                <div>
                  <strong>{{ item.label }}</strong>
                  <small>{{ item.desc }}</small>
                </div>
              </button>
            }
          </div>
        </div>

        <!-- Row 3: Difficulty + Audience Maturity -->
        <div class="two-col">
          <div class="field-block">
            <span class="field-lbl">Difficulty Level</span>
            <div class="diff-pills">
              @for (d of difficulties; track d) {
                <button
                  type="button"
                  class="diff-btn"
                  [class.active]="difficulty === d"
                  (click)="difficulty = d">
                  {{ d }}
                </button>
              }
            </div>
          </div>

          <label class="field-block">
            <span class="field-lbl">Audience Maturity</span>
            <select [(ngModel)]="audienceMaturity" name="aiMaturity">
              @for (m of maturities; track m) {
                <option [value]="m">{{ m }}</option>
              }
            </select>
          </label>
        </div>

        <!-- Row 4: Count, Options, Timer, Language -->
        <div class="four-col">
          <label class="field-block">
            <span class="field-lbl">Questions (max {{ maxPerCall() }})</span>
            <input
              type="number"
              min="1"
              [max]="maxPerCall()"
              [(ngModel)]="count"
              name="aiCount" />
          </label>
          <label class="field-block">
            <span class="field-lbl">Options / Q</span>
            <select [(ngModel)]="optionCount" name="aiOptCnt">
              <option [ngValue]="3">3 Options</option>
              <option [ngValue]="4">4 Options</option>
              <option [ngValue]="5">5 Options</option>
            </select>
          </label>
          <label class="field-block">
            <span class="field-lbl">Default Timer</span>
            <select [(ngModel)]="timerSeconds" name="aiTimer">
              <option [ngValue]="15">15 sec</option>
              <option [ngValue]="20">20 sec</option>
              <option [ngValue]="30">30 sec</option>
              <option [ngValue]="45">45 sec</option>
            </select>
          </label>
          <label class="field-block">
            <span class="field-lbl">Language</span>
            <select [(ngModel)]="language" name="aiLang">
              <option value="English">English</option>
              <option value="Hinglish">Hinglish</option>
              <option value="Hindi">Hindi</option>
            </select>
          </label>
        </div>

        <!-- Optional Context Toggle -->
        <div class="context-wrap">
          <button type="button" class="link-toggle" (click)="showContext.set(!showContext())">
            {{ showContext() ? '− Hide optional syllabus / agenda notes' : '+ Add optional syllabus, key points, or case study context' }}
          </button>
          @if (showContext()) {
            <textarea
              [(ngModel)]="contextNotes"
              name="aiCtx"
              rows="3"
              maxlength="1200"
              placeholder="Paste key learning objectives, slide bullet points, or a scenario to keep AI questions grounded to your session..."></textarea>
          }
        </div>

        <div class="gen-actions">
          <span class="engine-note">
            @if (lastEngineMeta()) {
              Last run via <strong>{{ lastEngineMeta() }}</strong> · Review drafts below before adding to live room.
            } @else {
              Drafts are never pushed live automatically—you review, edit, and approve every question.
            }
          </span>
          <button
            type="submit"
            class="ai-generate-btn"
            [disabled]="generating() || !area.trim()">
            {{ generating() ? '✨ Generating Questions...' : '✨ Generate ' + effectiveCount() + ' Quiz Question' + (effectiveCount() === 1 ? '' : 's') }}
          </button>
        </div>
      </form>

      <!-- Generated Draft Review Queue -->
      @if (drafts().length) {
        <div class="drafts-box">
          <div class="drafts-head">
            <div>
              <strong>Generated Drafts ({{ pendingDrafts().length }} ready to add)</strong>
              <small>Click any option to change the correct answer or edit wording inline.</small>
            </div>
            <div class="btn-row">
              <button
                type="button"
                class="add-all-btn"
                [disabled]="importingAll() || !pendingDrafts().length"
                (click)="addAllDrafts()">
                {{ importingAll() ? 'Adding to Queue...' : '+ Add All ' + pendingDrafts().length + ' to Quiz Queue' }}
              </button>
              <button type="button" class="clear-btn" [disabled]="importingAll()" (click)="clearDrafts()">
                Clear Drafts
              </button>
            </div>
          </div>

          <div class="drafts-list">
            @for (d of drafts(); track d.id; let idx = $index) {
              <article class="draft-item" [class.added]="d.added">
                <div class="draft-top">
                  <div class="draft-badges">
                    <span class="q-num">Draft {{ idx + 1 }}</span>
                    <label class="timer-edit">
                      ⏱
                      <input
                        type="number"
                        min="10"
                        max="120"
                        [(ngModel)]="d.timerSeconds"
                        [name]="'ai_tm_' + d.id"
                        [disabled]="d.added" />
                      <span>s</span>
                    </label>
                    @if (d.added) {
                      <span class="added-pill">✓ Added to Quiz Queue</span>
                    }
                  </div>
                  <div class="draft-ctrls">
                    @if (!d.added) {
                      <button
                        type="button"
                        class="mini-add-btn"
                        [disabled]="importingAll()"
                        (click)="addSingleDraft(d)">
                        + Add
                      </button>
                    }
                    <button
                      type="button"
                      class="drop-btn"
                      title="Remove draft"
                      [disabled]="importingAll()"
                      (click)="removeDraft(d.id)">
                      ×
                    </button>
                  </div>
                </div>

                <input
                  class="draft-q-input"
                  [(ngModel)]="d.question"
                  [name]="'ai_q_' + d.id"
                  [disabled]="d.added" />

                <div class="draft-opts">
                  @for (opt of d.options; track $index; let oIdx = $index) {
                    <button
                      type="button"
                      class="draft-opt-pill"
                      [class.correct]="d.correctIndex === oIdx"
                      [disabled]="d.added"
                      (click)="setCorrectIndex(d.id, oIdx)">
                      <span class="opt-idx">{{ oIdx + 1 }}</span>
                      <span>{{ opt }}</span>
                      @if (d.correctIndex === oIdx) {
                        <span class="chk">✓</span>
                      }
                    </button>
                  }
                </div>

                @if (d.explanation) {
                  <div class="rationale">
                    <strong>Host note:</strong> {{ d.explanation }}
                  </div>
                }
              </article>
            }
          </div>
        </div>
      }
    </section>
  `,
  styles: [`
    .ai-card {
      border: 1.5px solid #bfdbfe;
      border-radius: 16px;
      padding: 1.15rem;
      background: linear-gradient(180deg, #f8fbff 0%, #ffffff 120px);
      display: flex;
      flex-direction: column;
      gap: 0.9rem;
      box-shadow: var(--sp-shadow-sm);
    }
    .ai-head { display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 0.65rem; }
    .ai-title-row { display: flex; align-items: center; gap: 0.5rem; }
    .ai-badge {
      background: linear-gradient(135deg, #6366f1 0%, #0284c7 100%);
      color: #ffffff;
      font-size: 0.68rem;
      font-weight: 800;
      letter-spacing: 0.06em;
      padding: 0.2rem 0.55rem;
      border-radius: 999px;
    }
    .ai-head h4 { margin: 0; font-size: 1.06rem; color: #0f172a; }
    .ai-sub { margin: 0.22rem 0 0; font-size: 0.82rem; color: #64748b; }
    .quota-pill {
      background: #eff6ff;
      color: #1d4ed8;
      border: 1px solid #bfdbfe;
      padding: 0.28rem 0.7rem;
      border-radius: 999px;
      font-size: 0.76rem;
      font-weight: 700;
    }
    .quota-pill.off, .quota-pill.empty { background: #fef3c7; color: #92400e; border-color: #fde68a; }
    .inline-err { background: #fee2e2; color: #991b1b; padding: 0.6rem 0.85rem; border-radius: 9px; font-size: 0.85rem; font-weight: 600; }
    .inline-ok { background: #d1fae5; color: #065f46; padding: 0.6rem 0.85rem; border-radius: 9px; font-size: 0.85rem; font-weight: 600; }
    .ai-form { display: flex; flex-direction: column; gap: 0.85rem; }
    .field-block { display: flex; flex-direction: column; gap: 0.3rem; }
    .field-lbl { font-size: 0.78rem; font-weight: 700; color: #334155; }
    .req { color: #dc2626; }
    .ai-form input, .ai-form select, .ai-form textarea {
      padding: 0.6rem 0.78rem;
      border: 1.5px solid #cbd5e1;
      border-radius: 9px;
      font-size: 0.88rem;
      background: #ffffff;
      color: #0f172a;
    }
    .quick-chips { display: flex; flex-wrap: wrap; gap: 0.35rem; margin-top: 0.15rem; }
    .chip-btn {
      background: #f1f5f9;
      border: 1px solid #e2e8f0;
      border-radius: 999px;
      padding: 0.2rem 0.6rem;
      font-size: 0.74rem;
      font-weight: 600;
      color: #475569;
    }
    .chip-btn:hover { background: #e0f2fe; border-color: #7dd3fc; color: #0369a1; }
    .intention-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(175px, 1fr)); gap: 0.5rem; }
    .intent-card {
      display: flex;
      align-items: flex-start;
      gap: 0.5rem;
      padding: 0.55rem 0.68rem;
      border-radius: 10px;
      border: 1.5px solid #e2e8f0;
      background: #f8fafc;
      text-align: left;
    }
    .intent-card.active { border-color: #4f46e5; background: #eef2ff; box-shadow: 0 4px 12px rgba(79, 70, 229, 0.14); }
    .intent-ico { font-size: 1.1rem; line-height: 1; margin-top: 0.1rem; }
    .intent-card strong { display: block; font-size: 0.8rem; color: #0f172a; }
    .intent-card small { display: block; font-size: 0.7rem; color: #64748b; }
    .two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 0.75rem; }
    .four-col { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0.6rem; }
    @media (max-width: 720px) {
      .two-col, .four-col { grid-template-columns: 1fr 1fr; }
    }
    @media (max-width: 480px) {
      .two-col, .four-col { grid-template-columns: 1fr; }
    }
    .diff-pills { display: grid; grid-template-columns: repeat(4, 1fr); gap: 0.35rem; }
    .diff-btn {
      padding: 0.55rem 0.35rem;
      border: 1.5px solid #cbd5e1;
      border-radius: 9px;
      background: #f8fafc;
      font-size: 0.78rem;
      font-weight: 700;
      color: #475569;
    }
    .diff-btn.active { background: #0f172a; border-color: #0f172a; color: #ffffff; }
    .context-wrap { display: flex; flex-direction: column; gap: 0.45rem; }
    .link-toggle { align-self: flex-start; background: none; border: none; color: #2563eb; font-size: 0.8rem; font-weight: 700; padding: 0; }
    .gen-actions { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.65rem; padding-top: 0.25rem; }
    .engine-note { font-size: 0.78rem; color: #64748b; }
    .ai-generate-btn {
      background: linear-gradient(135deg, #4f46e5 0%, #2563eb 100%);
      color: #ffffff;
      border: none;
      border-radius: 10px;
      padding: 0.72rem 1.2rem;
      font-weight: 800;
      font-size: 0.88rem;
      box-shadow: 0 8px 20px rgba(79, 70, 229, 0.28);
    }
    .ai-generate-btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .drafts-box { border-top: 1px solid #e2e8f0; padding-top: 0.9rem; display: flex; flex-direction: column; gap: 0.7rem; }
    .drafts-head { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.55rem; }
    .drafts-head strong { display: block; font-size: 0.94rem; color: #0f172a; }
    .drafts-head small { color: #64748b; font-size: 0.78rem; }
    .btn-row { display: flex; gap: 0.45rem; flex-wrap: wrap; }
    .add-all-btn { background: #059669; color: #ffffff; border: none; border-radius: 8px; padding: 0.48rem 0.9rem; font-size: 0.82rem; font-weight: 700; }
    .add-all-btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .clear-btn { background: #f1f5f9; border: 1px solid #cbd5e1; border-radius: 8px; padding: 0.48rem 0.78rem; font-size: 0.82rem; font-weight: 600; }
    .drafts-list { display: flex; flex-direction: column; gap: 0.65rem; max-height: 440px; overflow-y: auto; }
    .draft-item { border: 1px solid #cbd5e1; border-radius: 12px; padding: 0.85rem; background: #f8fafc; display: flex; flex-direction: column; gap: 0.55rem; }
    .draft-item.added { border-color: #6ee7b7; background: #ecfdf5; opacity: 0.85; }
    .draft-top { display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; }
    .draft-badges { display: flex; align-items: center; flex-wrap: wrap; gap: 0.4rem; }
    .q-num { background: #0f172a; color: #ffffff; font-size: 0.74rem; font-weight: 800; padding: 0.16rem 0.5rem; border-radius: 999px; }
    .timer-edit { display: inline-flex; align-items: center; gap: 0.2rem; background: #fef3c7; color: #92400e; padding: 0.12rem 0.45rem; border-radius: 999px; font-size: 0.76rem; font-weight: 700; }
    .timer-edit input { width: 44px; border: 1px solid #fcd34d; border-radius: 4px; padding: 0.08rem 0.22rem; font-size: 0.76rem; font-weight: 700; text-align: center; }
    .added-pill { background: #d1fae5; color: #065f46; font-size: 0.74rem; font-weight: 800; padding: 0.16rem 0.55rem; border-radius: 999px; }
    .draft-ctrls { display: flex; align-items: center; gap: 0.35rem; }
    .mini-add-btn { background: #2563eb; color: #ffffff; border: none; border-radius: 6px; padding: 0.26rem 0.6rem; font-size: 0.76rem; font-weight: 700; }
    .drop-btn { background: none; border: none; color: #94a3b8; font-size: 1.25rem; padding: 0 0.35rem; }
    .drop-btn:hover { color: #dc2626; }
    .draft-q-input { width: 100%; padding: 0.5rem 0.7rem; border: 1px solid #cbd5e1; border-radius: 8px; font-weight: 700; font-size: 0.9rem; background: #ffffff; color: #0f172a; }
    .draft-opts { display: flex; flex-wrap: wrap; gap: 0.4rem; }
    .draft-opt-pill { display: inline-flex; align-items: center; gap: 0.35rem; background: #ffffff; border: 1px solid #cbd5e1; border-radius: 7px; padding: 0.34rem 0.6rem; font-size: 0.82rem; color: #334155; }
    .draft-opt-pill.correct { background: #d1fae5; border-color: #10b981; color: #065f46; font-weight: 700; }
    .opt-idx { background: #e2e8f0; color: #334155; border-radius: 4px; padding: 0.05rem 0.32rem; font-size: 0.72rem; font-weight: 800; }
    .draft-opt-pill.correct .opt-idx { background: #10b981; color: #ffffff; }
    .chk { font-weight: 800; }
    .rationale { font-size: 0.78rem; color: #475569; background: #ffffff; border-left: 3px solid #6366f1; padding: 0.38rem 0.6rem; border-radius: 6px; }
  `]
})
export class AiQuizGeneratorComponent {
  ADSQuizMaster = inject(ADSQuizMasterSocketService);

  @Input() quizName = 'Live Quiz';

  readonly areaPresets = [
    'Agile & Scrum Delivery',
    'Databricks & Data Engineering',
    'Generative AI in Enterprise',
    'Cyber Security Awareness',
    'Leadership & People Management'
  ];

  readonly difficulties = ['Beginner', 'Intermediate', 'Advanced', 'Expert'];

  readonly maturities = [
    'Students / Freshers',
    'Practitioners / Individual Contributors',
    'Team Leads & Managers',
    'Senior Architects & Directors',
    'C-Suite / Executives',
    'Mixed General Audience'
  ];

  readonly intentions: IntentionOption[] = [
    { value: 'Ice Breaker', icon: '🎉', label: 'Ice Breaker', desc: 'Light, energizing room warmer' },
    { value: 'Pre-Training Assessment', icon: '🧭', label: 'Pre-Training', desc: 'Baseline & misconception check' },
    { value: 'Post-Training Assessment', icon: '🎯', label: 'Post-Training', desc: 'Applied retention check' },
    { value: 'Mid-Session Pulse Check', icon: '⚡', label: 'Mid-Session Pulse', desc: 'Quick energy checkpoint' },
    { value: 'Fun Trivia / Competition', icon: '🏆', label: 'Fun Trivia', desc: 'Fast leaderboard battle' }
  ];

  area = '';
  difficulty = 'Intermediate';
  audienceMaturity = 'Practitioners / Individual Contributors';
  intention = 'Pre-Training Assessment';
  count = 3;
  optionCount = 4;
  timerSeconds = 20;
  language = 'English';
  contextNotes = '';

  showContext = signal(false);
  generating = signal(false);
  importingAll = signal(false);
  error = signal<string | null>(null);
  success = signal<string | null>(null);
  lastEngineMeta = signal<string | null>(null);
  drafts = signal<EditableAiDraft[]>([]);

  private nextDraftId = 1;

  maxPerCall = computed(() => this.ADSQuizMaster.aiStatus()?.maxQuestionsPerCall || 3);
  pendingDrafts = computed(() => this.drafts().filter((d) => !d.added));

  effectiveCount(): number {
    const cap = this.maxPerCall();
    const raw = Math.floor(Number(this.count) || 1);
    return Math.max(1, Math.min(cap, raw));
  }

  async generate(): Promise<void> {
    if (!this.area.trim() || this.generating()) return;
    this.error.set(null);
    this.success.set(null);
    this.generating.set(true);

    try {
      const res = await this.ADSQuizMaster.generateAiQuiz({
        area: this.area.trim(),
        difficulty: this.difficulty,
        audienceMaturity: this.audienceMaturity,
        intention: this.intention,
        count: this.effectiveCount(),
        optionCount: Number(this.optionCount) || 4,
        timerSeconds: Number(this.timerSeconds) || 20,
        language: this.language,
        contextNotes: this.contextNotes.trim() || undefined
      });

      const mapped: EditableAiDraft[] = (res.questions || []).map((q: AiGeneratedQuestion) => ({
        id: this.nextDraftId++,
        question: q.question,
        options: [...q.options],
        correctIndex: q.correctIndex,
        timerSeconds: q.timerSeconds,
        explanation: q.explanation || '',
        added: false
      }));

      this.drafts.set(mapped);
      this.lastEngineMeta.set(`${res.provider.toUpperCase()} (${res.model})`);
      this.success.set(`Generated ${mapped.length} draft question(s). Review below and click Add to push them into your Quiz Queue.`);
    } catch (err: any) {
      this.error.set(err?.error?.error || 'Could not generate AI questions.');
    } finally {
      this.generating.set(false);
    }
  }

  setCorrectIndex(draftId: number, idx: number): void {
    this.drafts.update((list) =>
      list.map((d) => (d.id === draftId ? { ...d, correctIndex: idx } : d))
    );
  }

  removeDraft(draftId: number): void {
    this.drafts.update((list) => list.filter((d) => d.id !== draftId));
  }

  clearDrafts(): void {
    this.drafts.set([]);
    this.error.set(null);
    this.success.set(null);
  }

  async addSingleDraft(draft: EditableAiDraft): Promise<void> {
    if (draft.added || this.importingAll()) return;
    this.error.set(null);
    this.importingAll.set(true);
    try {
      await this.saveDraftToRoom(draft);
      this.drafts.update((list) => list.map((d) => (d.id === draft.id ? { ...d, added: true } : d)));
      this.success.set('Added 1 question to your Quiz Queue.');
    } catch (err: any) {
      this.error.set(err?.error?.error || 'Could not add question to room.');
    } finally {
      this.importingAll.set(false);
    }
  }

  async addAllDrafts(): Promise<void> {
    const queue = this.pendingDrafts();
    if (!queue.length || this.importingAll()) return;
    this.error.set(null);
    this.success.set(null);
    this.importingAll.set(true);

    let addedCount = 0;
    try {
      for (const d of queue) {
        try {
          await this.saveDraftToRoom(d);
          addedCount++;
          this.drafts.update((list) => list.map((item) => (item.id === d.id ? { ...item, added: true } : item)));
        } catch (err: any) {
          this.error.set(err?.error?.error || 'Stopped importing due to room limit.');
          break;
        }
      }
      if (addedCount > 0) {
        this.success.set(`Added ${addedCount} AI-generated question(s) into your Quiz Queue.`);
      }
    } finally {
      this.importingAll.set(false);
    }
  }

  private saveDraftToRoom(d: EditableAiDraft): Promise<unknown> {
    return this.ADSQuizMaster.createPoll({
      type: 'quiz',
      source: 'ai',
      question: d.question.trim(),
      timerSeconds: Math.max(10, Math.min(120, Math.floor(Number(d.timerSeconds) || 20))),
      surveyGroupId: (this.quizName || '').trim() || this.area.trim() || 'AI Quiz',
      showResults: false,
      options: d.options.map((text, idx) => ({
        _id: '',
        text: text.trim(),
        isCorrect: idx === d.correctIndex,
        votes: 0
      }))
    });
  }
}
