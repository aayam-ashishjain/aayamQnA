import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PollItem, ADSQuizMasterSocketService } from '../services/ADSQuizMaster-socket.service';

interface DraftOption {
  id: number;
  text: string;
}

interface CsvOptionItem {
  slot: number;
  text: string;
}

interface ParsedCsvQuestion {
  rowId: number;
  sourceRow: number;
  question: string;
  options: CsvOptionItem[];
  correctSlot: number | null;
  timerSeconds: number;
  error: string | null;
}

function parseCsvMatrix(rawText: string): string[][] {
  const text = rawText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field.trim().length === 0) {
      field = '';
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

function normalizeHeader(header: string): string {
  return header.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}

function resolveCorrectSlot(rawCorrect: string, options: CsvOptionItem[]): number | null {
  const raw = rawCorrect.trim();
  if (!raw) return null;

  const numMatch = raw.match(/^(?:opt(?:ion)?\s*)?(\d+)$/i);
  if (numMatch) {
    const slotNum = Number(numMatch[1]);
    return options.some((o) => o.slot === slotNum) ? slotNum : null;
  }

  const lower = raw.toLowerCase();
  const textMatch = options.find((o) => o.text.toLowerCase() === lower);
  if (textMatch) return textMatch.slot;

  if (/^[a-f]$/i.test(raw)) {
    const slotNum = raw.toUpperCase().charCodeAt(0) - 64;
    return options.some((o) => o.slot === slotNum) ? slotNum : null;
  }

  return null;
}

function parseTimerValue(rawTimer: string, fallbackSeconds: number): number {
  const clean = rawTimer.trim();
  if (!clean) return fallbackSeconds;
  const match = clean.match(/^(\d+)\s*(?:s|sec|secs|seconds)?$/i);
  if (!match) return fallbackSeconds;
  const parsed = Number(match[1]);
  if (!Number.isFinite(parsed) || parsed < 0) return fallbackSeconds;
  return Math.min(300, parsed);
}

function validateCsvQuestion(row: ParsedCsvQuestion): string | null {
  if (!row.question.trim()) {
    return 'Question text is empty.';
  }
  if (row.options.length < 2) {
    return 'At least 2 non-empty options are required.';
  }
  if (row.correctSlot === null || !row.options.some((o) => o.slot === row.correctSlot)) {
    return 'Select the correct option below.';
  }
  return null;
}

function parseQuizCsv(
  rawText: string,
  fallbackTimerSeconds: number
): { rows: ParsedCsvQuestion[]; error: string | null } {
  const matrix = parseCsvMatrix(rawText);
  const nonEmptyRows = matrix
    .map((cells, idx) => ({ cells, sourceRow: idx + 1 }))
    .filter((entry) => entry.cells.some((c) => c.trim().length > 0));

  if (!nonEmptyRows.length) {
    return { rows: [], error: 'The uploaded CSV file is empty.' };
  }

  const headerCells = nonEmptyRows[0].cells.map(normalizeHeader);
  const questionIdx = headerCells.findIndex((h) =>
    ['questiontext', 'question', 'prompt', 'title'].includes(h)
  );
  const correctIdx = headerCells.findIndex((h) =>
    ['correctoption', 'correctanswer', 'correct', 'answer'].includes(h)
  );
  const timerIdx = headerCells.findIndex((h) =>
    ['timer', 'timerseconds', 'time', 'duration', 'seconds'].includes(h)
  );

  const optionCols: { slot: number; index: number }[] = [];
  headerCells.forEach((h, index) => {
    const m = h.match(/^option(\d+)$/);
    if (m) {
      const slot = Number(m[1]);
      if (slot >= 1 && slot <= 6) {
        optionCols.push({ slot, index });
      }
    }
  });
  optionCols.sort((a, b) => a.slot - b.slot);

  if (questionIdx === -1 || optionCols.length < 2) {
    return {
      rows: [],
      error:
        'Missing required CSV headers. Expected: Question text, Option1, Option2 (up to Option5), CorrectOption, timer.'
    };
  }

  const dataRows = nonEmptyRows.slice(1);
  if (!dataRows.length) {
    return {
      rows: [],
      error: 'CSV contains only the header row. Add at least one question row below the header.'
    };
  }

  const parsed: ParsedCsvQuestion[] = dataRows.map((entry, idx) => {
    const question = (entry.cells[questionIdx] ?? '').trim();
    const options: CsvOptionItem[] = [];
    for (const col of optionCols) {
      const text = (entry.cells[col.index] ?? '').trim();
      if (text) {
        options.push({ slot: col.slot, text });
      }
    }

    const rawCorrect = correctIdx >= 0 ? (entry.cells[correctIdx] ?? '') : '';
    const rawTimer = timerIdx >= 0 ? (entry.cells[timerIdx] ?? '') : '';

    const item: ParsedCsvQuestion = {
      rowId: idx + 1,
      sourceRow: entry.sourceRow,
      question,
      options,
      correctSlot: resolveCorrectSlot(rawCorrect, options),
      timerSeconds: parseTimerValue(rawTimer, fallbackTimerSeconds),
      error: null
    };
    item.error = validateCsvQuestion(item);
    return item;
  });

  return { rows: parsed, error: null };
}

@Component({
  selector: 'app-quiz-builder',
  standalone: true,
  imports: [FormsModule],
  template: `
    <div class="quiz-studio">
      <div class="runner-bar">
        <div class="runner-top">
          <div class="runner-stats">
            <strong>{{ quizQuestions().length }} Quiz Questions</strong>
            <span>· {{ ADSQuizMaster.leaderboard().length }} Players Scored</span>
          </div>
          <div class="btn-row">
            <button
              type="button"
              class="stage-btn"
              [class.active]="ADSQuizMaster.stageLeaderboard()"
              (click)="ADSQuizMaster.setStageLeaderboard(!ADSQuizMaster.stageLeaderboard())">
              {{ ADSQuizMaster.stageLeaderboard() ? 'Hide Leaderboard' : 'Show Leaderboard' }}
            </button>
            <button
              type="button"
              class="export-btn"
              [disabled]="downloadingScorecard() || !ADSQuizMaster.joinCode()"
              (click)="downloadScorecard()">
              {{ downloadingScorecard() ? 'Downloading...' : '↓ Download Scorecard' }}
            </button>
            <button type="button" class="danger-btn" (click)="resetScores()">Reset Quiz</button>
          </div>
        </div>

        @if (scorecardError()) {
          <div class="inline-err">{{ scorecardError() }}</div>
        }

        @if (ADSQuizMaster.quizAutoState().running) {
          <div class="auto-live-deck">
            <div class="auto-status">
              <span class="live-dot">●</span>
              <strong>
                Q{{ ADSQuizMaster.quizAutoState().currentIndex + 1 }} / {{ ADSQuizMaster.quizAutoState().total }}
              </strong>
              <span>· {{ phaseText() }}</span>
              @if (ADSQuizMaster.quizAutoState().paused) {
                <span class="pause-pill">PAUSED</span>
              } @else if (phaseSecondsLeft() !== null) {
                <span class="clock-pill">⏱ {{ phaseSecondsLeft() }}s</span>
              }
            </div>
            <div class="btn-row">
              @if (ADSQuizMaster.quizAutoState().paused) {
                <button type="button" class="start-auto-btn" (click)="ADSQuizMaster.resumeAutoQuiz()">▶ Resume</button>
              } @else {
                <button type="button" class="warn-btn" (click)="ADSQuizMaster.pauseAutoQuiz()">❚❚ Pause</button>
              }
              <button type="button" class="stage-btn" (click)="ADSQuizMaster.nextAutoQuizStep()">Next Step →</button>
              <button type="button" class="danger-btn" (click)="ADSQuizMaster.stopAutoQuiz()">■ Stop</button>
            </div>
          </div>
        } @else {
          <div class="auto-config-bar">
            <div class="auto-selects">
              <label>
                Reveal pause
                <select [(ngModel)]="revealSeconds" name="revealSec">
                  <option [ngValue]="3">3 sec</option>
                  <option [ngValue]="5">5 sec</option>
                  <option [ngValue]="8">8 sec</option>
                  <option [ngValue]="10">10 sec</option>
                </select>
              </label>
              <label>
                Between questions
                <select [(ngModel)]="leaderboardSeconds" name="lbSec">
                  <option [ngValue]="0">Straight to next</option>
                  <option [ngValue]="5">5s Leaderboard</option>
                  <option [ngValue]="8">8s Leaderboard</option>
                </select>
              </label>
              <label>
                Default timer
                <select [(ngModel)]="defaultTimerSeconds" name="defSec">
                  <option [ngValue]="15">15 sec</option>
                  <option [ngValue]="20">20 sec</option>
                  <option [ngValue]="30">30 sec</option>
                </select>
              </label>
            </div>
            <button
              type="button"
              class="start-auto-btn"
              [disabled]="!quizQuestions().length"
              (click)="startAutoQuiz()">
              ▶ Start Auto-Quiz ({{ quizQuestions().length }} Qs)
            </button>
          </div>
        }
      </div>

      <section class="csv-card">
        <div class="csv-head">
          <div>
            <h4>Bulk Import from CSV</h4>
            <small class="csv-sub">
              Columns: <code>Question text, Option1..Option5, CorrectOption, timer</code>
            </small>
          </div>
          <button type="button" class="csv-template-btn" (click)="downloadCsvTemplate()">
            ↓ Download Template
          </button>
        </div>

        @if (csvError()) {
          <div class="inline-err">{{ csvError() }}</div>
        }
        @if (csvSuccess()) {
          <div class="inline-ok">{{ csvSuccess() }}</div>
        }

        <input
          #csvFileInput
          type="file"
          accept=".csv,text/csv"
          class="file-input-hidden"
          (change)="onCsvFileSelected($event)" />

        <div
          class="csv-dropzone"
          [class.dragging]="csvDragging()"
          (dragover)="onCsvDragOver($event)"
          (dragleave)="onCsvDragLeave($event)"
          (drop)="onCsvDrop($event)"
          (click)="csvFileInput.click()">
          <strong>{{ csvFileName() ? 'Loaded: ' + csvFileName() : 'Drop QuestionImport.csv here or click to browse' }}</strong>
          <span>
            CorrectOption accepts 1–5, Option1–Option5, A–E, or exact option text · Uses Quiz title "{{ quizName.trim() || 'None' }}"
          </span>
        </div>

        @if (csvRows().length) {
          <div class="csv-summary">
            <div class="csv-counts">
              <span class="pill-ready">{{ csvReadyRows().length }} ready</span>
              @if (csvInvalidCount() > 0) {
                <span class="pill-warn">{{ csvInvalidCount() }} need attention</span>
              }
            </div>
            <div class="btn-row">
              <button
                type="button"
                class="primary-btn csv-import-btn"
                [disabled]="csvImporting() || !csvReadyRows().length"
                (click)="importCsvQuestions()">
                @if (csvImporting()) {
                  Importing {{ csvImportProgress().done }} / {{ csvImportProgress().total }}...
                } @else {
                  Import {{ csvReadyRows().length }} Ready Question{{ csvReadyRows().length === 1 ? '' : 's' }}
                }
              </button>
              <button
                type="button"
                class="csv-clear-btn"
                [disabled]="csvImporting()"
                (click)="clearCsvImport()">
                Clear
              </button>
            </div>
          </div>

          <div class="csv-preview-list">
            @for (row of csvRows(); track row.rowId) {
              <article class="csv-row-card" [class.has-error]="row.error">
                <div class="csv-row-head">
                  <div class="csv-row-meta">
                    <span class="q-badge">Row {{ row.sourceRow }}</span>
                    <label class="csv-timer-edit">
                      ⏱
                      <input
                        type="number"
                        min="0"
                        max="300"
                        [value]="row.timerSeconds"
                        (input)="updateCsvTimer(row.rowId, $event)" />
                      <span>s</span>
                    </label>
                    @if (row.error) {
                      <span class="row-err-tag">{{ row.error }}</span>
                    } @else {
                      <span class="row-ok-tag">Ready</span>
                    }
                  </div>
                  <button
                    type="button"
                    class="remove-opt"
                    title="Remove row from import"
                    [disabled]="csvImporting()"
                    (click)="removeCsvRow(row.rowId)">
                    ×
                  </button>
                </div>

                <p class="csv-q-text">{{ row.question || '(Missing question text)' }}</p>

                <div class="csv-options-grid">
                  @for (opt of row.options; track opt.slot) {
                    <button
                      type="button"
                      class="csv-opt-pill"
                      [class.is-correct]="row.correctSlot === opt.slot"
                      [disabled]="csvImporting()"
                      (click)="selectCsvCorrectOption(row.rowId, opt.slot)">
                      <span class="opt-num">{{ opt.slot }}</span>
                      <span>{{ opt.text }}</span>
                      @if (row.correctSlot === opt.slot) {
                        <span class="opt-check">✓</span>
                      }
                    </button>
                  } @empty {
                    <span class="muted">No answer options found on this row.</span>
                  }
                </div>
              </article>
            }
          </div>
        }
      </section>

      <form (ngSubmit)="saveQuestion()" class="builder-card">
        <h4>Add Quiz Question</h4>

        @if (formError()) {
          <div class="inline-err">{{ formError() }}</div>
        }

        <div class="meta-row">
          <input
            [(ngModel)]="quizName"
            name="quizName"
            placeholder="Quiz title (e.g. Architecture Trivia)" />
          <select [(ngModel)]="timerSeconds" name="timerSeconds">
            <option [ngValue]="15">15 sec timer</option>
            <option [ngValue]="20">20 sec timer</option>
            <option [ngValue]="30">30 sec timer</option>
            <option [ngValue]="45">45 sec timer</option>
            <option [ngValue]="60">60 sec timer</option>
            <option [ngValue]="0">Use default timer</option>
          </select>
        </div>

        <textarea
          [(ngModel)]="questionText"
          name="quizQuestion"
          rows="2"
          placeholder="Type your quiz question..."
          required></textarea>

        <div class="options-editor">
          <div class="options-header">
            <span>Answer Options</span>
            <small>Select the correct answer</small>
          </div>

          @for (opt of draftOptions; track opt.id; let idx = $index) {
            <div class="option-row" [class.is-correct]="correctOptionId === opt.id">
              <label class="radio-pick" title="Mark as correct answer">
                <input
                  type="radio"
                  name="correctOption"
                  [value]="opt.id"
                  [(ngModel)]="correctOptionId" />
                <span>Correct</span>
              </label>

              <input
                [(ngModel)]="opt.text"
                [name]="'opt_' + opt.id"
                [placeholder]="'Option ' + (idx + 1)" />

              @if (draftOptions.length > 2) {
                <button type="button" class="remove-opt" (click)="removeOption(opt.id)">×</button>
              }
            </div>
          }

          @if (draftOptions.length < 6) {
            <button type="button" class="add-opt" (click)="addOption()">+ Add Option</button>
          }
        </div>

        <button type="submit" class="primary-btn" [disabled]="saving()">
          {{ saving() ? 'Saving...' : 'Save Quiz Question' }}
        </button>
      </form>

      <section class="queue-list">
        <h4>Configured Quiz Queue</h4>

        @for (q of quizQuestions(); track q._id; let idx = $index) {
          <article class="quiz-item" [class.live]="q.status === 'active'" [class.locked]="q.status === 'locked'">
            <div class="quiz-item-head">
              <div>
                <span class="q-badge">Q{{ idx + 1 }}</span>
                @if (q.surveyGroupId) {
                  <span class="group-tag">{{ q.surveyGroupId }}</span>
                }
                <span class="timer-tag">⏱ {{ q.timerSeconds || defaultTimerSeconds }}s</span>
                <span class="state-tag">{{ q.status }}</span>
              </div>
              <button type="button" class="text-danger" (click)="deleteQuestion(q._id)">Delete</button>
            </div>

            <p class="q-title">{{ q.question }}</p>

            <ul class="answer-preview">
              @for (opt of q.options; track opt._id) {
                <li [class.correct-ans]="opt.isCorrect">
                  <span>{{ opt.isCorrect ? '✓' : '•' }} {{ opt.text }}</span>
                  <strong>{{ opt.votes }} votes</strong>
                </li>
              }
            </ul>

            <div class="btn-row">
              <button type="button" class="go-btn" (click)="startAutoFrom(q)">
                ▶ Auto from Q{{ idx + 1 }}
              </button>
              <button type="button" (click)="startQuestionManual(q)">
                Manual Start
              </button>
              <button type="button" class="reveal-btn" (click)="revealAnswer(q)">
                Lock &amp; Reveal
              </button>
              <button type="button" (click)="ADSQuizMaster.setPollState(q._id, 'draft', false)">
                Hide
              </button>
            </div>
          </article>
        } @empty {
          <p class="muted">No quiz questions configured yet. Add Question 1 above or import a CSV.</p>
        }
      </section>
    </div>
  `,
  styles: [`
    .quiz-studio { display: flex; flex-direction: column; gap: 1rem; }
    .runner-bar {
      background: #0f172a;
      color: #f8fafc;
      border-radius: 12px;
      padding: 0.95rem 1rem;
      display: flex;
      flex-direction: column;
      gap: 0.85rem;
    }
    .runner-top {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.6rem;
    }
    .runner-stats span { color: #94a3b8; font-size: 0.86rem; margin-left: 0.3rem; }
    .auto-config-bar {
      border-top: 1px solid #1e293b;
      padding-top: 0.8rem;
      display: flex;
      flex-direction: column;
      gap: 0.7rem;
    }
    .auto-selects {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 0.5rem;
    }
    .auto-selects label {
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
      font-size: 0.75rem;
      color: #94a3b8;
      font-weight: 600;
    }
    .auto-selects select {
      background: #1e293b;
      color: #f8fafc;
      border: 1px solid #334155;
      border-radius: 6px;
      padding: 0.38rem 0.45rem;
      font-size: 0.82rem;
    }
    .auto-live-deck {
      border-top: 1px solid #1e293b;
      padding-top: 0.8rem;
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.65rem;
    }
    .auto-status { display: flex; align-items: center; gap: 0.45rem; font-size: 0.9rem; }
    .live-dot { color: #22c55e; }
    .clock-pill { background: #78350f; color: #fde68a; padding: 0.15rem 0.5rem; border-radius: 999px; font-weight: 800; font-size: 0.82rem; }
    .pause-pill { background: #475569; color: #f8fafc; padding: 0.15rem 0.5rem; border-radius: 999px; font-weight: 800; font-size: 0.78rem; }
    .start-auto-btn {
      background: #10b981;
      color: #052e16;
      border: none;
      border-radius: 8px;
      padding: 0.62rem 1rem;
      font-weight: 800;
      font-size: 0.92rem;
    }
    .start-auto-btn:disabled { opacity: 0.45; cursor: not-allowed; }
    .warn-btn {
      background: #f59e0b;
      color: #1c1917;
      border: none;
      border-radius: 6px;
      padding: 0.4rem 0.75rem;
      font-size: 0.84rem;
      font-weight: 700;
    }
    .stage-btn {
      background: #1e293b;
      color: #38bdf8;
      border: 1px solid #38bdf8;
      border-radius: 6px;
      padding: 0.4rem 0.75rem;
      font-size: 0.84rem;
      font-weight: 700;
    }
    .stage-btn.active { background: #38bdf8; color: #0f172a; }
    .export-btn {
      background: #064e3b;
      color: #a7f3d0;
      border: 1px solid #10b981;
      border-radius: 6px;
      padding: 0.4rem 0.75rem;
      font-size: 0.84rem;
      font-weight: 700;
      cursor: pointer;
    }
    .export-btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .danger-btn {
      background: #7f1d1d;
      color: #fecaca;
      border: none;
      border-radius: 6px;
      padding: 0.4rem 0.75rem;
      font-size: 0.84rem;
      font-weight: 600;
    }
    .csv-card {
      border: 1px solid #cbd5e1;
      border-radius: 12px;
      padding: 1rem;
      background: #ffffff;
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
    }
    .csv-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      flex-wrap: wrap;
      gap: 0.5rem;
    }
    .csv-head h4 { margin: 0; font-size: 1rem; }
    .csv-sub { color: #64748b; font-size: 0.8rem; }
    .csv-sub code {
      background: #f1f5f9;
      padding: 0.1rem 0.35rem;
      border-radius: 4px;
      color: #0f172a;
      font-size: 0.76rem;
    }
    .csv-template-btn {
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 0.35rem 0.7rem;
      font-size: 0.82rem;
      font-weight: 600;
      color: #0f172a;
      cursor: pointer;
    }
    .file-input-hidden { display: none; }
    .csv-dropzone {
      border: 2px dashed #94a3b8;
      border-radius: 10px;
      padding: 0.9rem 1rem;
      background: #f8fafc;
      text-align: center;
      cursor: pointer;
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
      transition: border-color 0.15s ease, background-color 0.15s ease;
    }
    .csv-dropzone:hover, .csv-dropzone.dragging {
      border-color: #0284c7;
      background: #f0f9ff;
    }
    .csv-dropzone strong { font-size: 0.9rem; color: #0f172a; }
    .csv-dropzone span { font-size: 0.78rem; color: #64748b; }
    .csv-summary {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.6rem;
      padding-top: 0.2rem;
    }
    .csv-counts { display: flex; gap: 0.4rem; flex-wrap: wrap; }
    .pill-ready, .pill-warn, .row-ok-tag, .row-err-tag {
      display: inline-block;
      font-size: 0.76rem;
      font-weight: 700;
      padding: 0.18rem 0.55rem;
      border-radius: 999px;
    }
    .pill-ready, .row-ok-tag { background: #d1fae5; color: #065f46; }
    .pill-warn, .row-err-tag { background: #fee2e2; color: #991b1b; }
    .csv-import-btn { padding: 0.45rem 0.9rem; font-size: 0.84rem; cursor: pointer; }
    .csv-import-btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .csv-clear-btn {
      background: #f1f5f9;
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 0.45rem 0.75rem;
      font-size: 0.84rem;
      font-weight: 600;
      cursor: pointer;
    }
    .csv-preview-list {
      display: flex;
      flex-direction: column;
      gap: 0.55rem;
      max-height: 360px;
      overflow-y: auto;
      padding-right: 0.2rem;
    }
    .csv-row-card {
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 0.7rem 0.8rem;
      background: #f8fafc;
      display: flex;
      flex-direction: column;
      gap: 0.45rem;
    }
    .csv-row-card.has-error { border-color: #f87171; background: #fef2f2; }
    .csv-row-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 0.5rem;
    }
    .csv-row-meta {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.35rem;
    }
    .csv-timer-edit {
      display: inline-flex;
      align-items: center;
      gap: 0.2rem;
      background: #fef3c7;
      color: #92400e;
      padding: 0.12rem 0.45rem;
      border-radius: 999px;
      font-size: 0.76rem;
      font-weight: 700;
    }
    .csv-timer-edit input {
      width: 44px;
      border: 1px solid #fcd34d;
      border-radius: 4px;
      padding: 0.08rem 0.25rem;
      font-size: 0.76rem;
      font-weight: 700;
      background: #ffffff;
      color: #0f172a;
      text-align: center;
    }
    .csv-q-text { margin: 0; font-weight: 700; font-size: 0.92rem; color: #0f172a; }
    .csv-options-grid {
      display: flex;
      flex-wrap: wrap;
      gap: 0.4rem;
    }
    .csv-opt-pill {
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 0.3rem 0.55rem;
      font-size: 0.82rem;
      color: #334155;
      cursor: pointer;
    }
    .csv-opt-pill.is-correct {
      background: #d1fae5;
      border-color: #10b981;
      color: #065f46;
      font-weight: 700;
    }
    .opt-num {
      background: #e2e8f0;
      color: #334155;
      border-radius: 4px;
      padding: 0.05rem 0.32rem;
      font-size: 0.72rem;
      font-weight: 700;
    }
    .csv-opt-pill.is-correct .opt-num {
      background: #10b981;
      color: #ffffff;
    }
    .opt-check { font-weight: 800; }
    .inline-ok {
      background: #d1fae5;
      color: #065f46;
      padding: 0.55rem 0.8rem;
      border-radius: 8px;
      font-size: 0.86rem;
      font-weight: 600;
    }
    .builder-card {
      border: 1px solid #cbd5e1;
      border-radius: 12px;
      padding: 1rem;
      background: #f8fafc;
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
    }
    .builder-card h4, .queue-list h4 { margin: 0; font-size: 1rem; }
    .inline-err {
      background: #fee2e2;
      color: #991b1b;
      padding: 0.55rem 0.8rem;
      border-radius: 8px;
      font-size: 0.86rem;
      font-weight: 600;
    }
    .meta-row { display: grid; grid-template-columns: 1fr 180px; gap: 0.6rem; }
    .builder-card input, .builder-card textarea, .builder-card select {
      padding: 0.6rem 0.75rem;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      background: #ffffff;
    }
    .options-editor { display: flex; flex-direction: column; gap: 0.5rem; }
    .options-header {
      display: flex;
      justify-content: space-between;
      font-size: 0.85rem;
      font-weight: 600;
      color: #475569;
    }
    .option-row {
      display: grid;
      grid-template-columns: 92px 1fr auto;
      gap: 0.5rem;
      align-items: center;
      padding: 0.35rem 0.5rem;
      border-radius: 8px;
      border: 1px solid #e2e8f0;
      background: #ffffff;
    }
    .option-row.is-correct { border-color: #10b981; background: #ecfdf5; }
    .radio-pick {
      display: flex;
      align-items: center;
      gap: 0.35rem;
      font-size: 0.82rem;
      font-weight: 600;
      color: #047857;
      cursor: pointer;
    }
    .remove-opt {
      background: none;
      border: none;
      color: #94a3b8;
      font-size: 1.2rem;
      padding: 0 0.4rem;
      cursor: pointer;
    }
    .add-opt {
      align-self: flex-start;
      background: none;
      border: 1px dashed #94a3b8;
      border-radius: 6px;
      padding: 0.35rem 0.75rem;
      font-size: 0.85rem;
      color: #334155;
      font-weight: 600;
    }
    .primary-btn {
      background: #0284c7;
      color: #ffffff;
      border: none;
      border-radius: 8px;
      padding: 0.7rem;
      font-weight: 700;
    }
    .quiz-item {
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      padding: 0.9rem;
      margin-top: 0.75rem;
      background: #ffffff;
    }
    .quiz-item.live { border: 2px solid #0284c7; background: #f0f9ff; }
    .quiz-item.locked { border: 2px solid #10b981; }
    .quiz-item-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 0.5rem;
    }
    .q-badge, .group-tag, .timer-tag, .state-tag {
      display: inline-block;
      font-size: 0.78rem;
      font-weight: 700;
      padding: 0.18rem 0.5rem;
      border-radius: 999px;
      margin-right: 0.35rem;
    }
    .q-badge { background: #0f172a; color: #ffffff; }
    .group-tag { background: #e0f2fe; color: #0369a1; }
    .timer-tag { background: #fef3c7; color: #92400e; }
    .state-tag { background: #f1f5f9; color: #475569; text-transform: uppercase; }
    .text-danger { background: none; border: none; color: #b91c1c; font-size: 0.82rem; font-weight: 600; }
    .q-title { margin: 0 0 0.6rem; font-weight: 700; font-size: 1rem; }
    .answer-preview {
      list-style: none;
      padding: 0;
      margin: 0 0 0.8rem;
      display: flex;
      flex-direction: column;
      gap: 0.3rem;
      font-size: 0.88rem;
    }
    .answer-preview li {
      display: flex;
      justify-content: space-between;
      padding: 0.3rem 0.55rem;
      border-radius: 6px;
      background: #f8fafc;
    }
    .answer-preview li.correct-ans { background: #d1fae5; color: #065f46; font-weight: 700; }
    .btn-row { display: flex; flex-wrap: wrap; gap: 0.45rem; }
    .btn-row button {
      background: #f1f5f9;
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 0.4rem 0.75rem;
      font-size: 0.84rem;
      font-weight: 600;
    }
    .btn-row .go-btn { background: #0284c7; color: #ffffff; border-color: #0284c7; }
    .btn-row .reveal-btn { background: #059669; color: #ffffff; border-color: #059669; }
    .muted { color: #64748b; font-size: 0.9rem; }
  `]
})
export class QuizBuilderComponent implements OnInit, OnDestroy {
  ADSQuizMaster = inject(ADSQuizMasterSocketService);

  private nextId = 5;
  private tickHandle: ReturnType<typeof setInterval> | null = null;

  quizName = 'Live Quiz';
  questionText = '';
  timerSeconds = 20;
  revealSeconds = 5;
  leaderboardSeconds = 0;
  defaultTimerSeconds = 20;
  correctOptionId = 1;
  draftOptions: DraftOption[] = [
    { id: 1, text: '' },
    { id: 2, text: '' },
    { id: 3, text: '' },
    { id: 4, text: '' }
  ];

  saving = signal(false);
  formError = signal<string | null>(null);
  phaseSecondsLeft = signal<number | null>(null);
  downloadingScorecard = signal(false);
  scorecardError = signal<string | null>(null);

  csvFileName = signal<string | null>(null);
  csvRows = signal<ParsedCsvQuestion[]>([]);
  csvError = signal<string | null>(null);
  csvSuccess = signal<string | null>(null);
  csvDragging = signal(false);
  csvImporting = signal(false);
  csvImportProgress = signal<{ done: number; total: number }>({ done: 0, total: 0 });

  csvReadyRows = computed(() => this.csvRows().filter((r) => !r.error));
  csvInvalidCount = computed(() => this.csvRows().filter((r) => Boolean(r.error)).length);

  quizQuestions = computed(() =>
    this.ADSQuizMaster.polls().filter((p) => p.type === 'quiz')
  );

  phaseText = computed(() => {
    const phase = this.ADSQuizMaster.quizAutoState().phase;
    if (phase === 'question') return 'Answering';
    if (phase === 'reveal') return 'Revealing Answer';
    if (phase === 'leaderboard') return 'Leaderboard Break';
    return 'Running';
  });

  ngOnInit(): void {
    this.tickHandle = setInterval(() => {
      const endsAt = this.ADSQuizMaster.quizAutoState().phaseEndsAt;
      if (!endsAt) {
        this.phaseSecondsLeft.set(null);
        return;
      }
      this.phaseSecondsLeft.set(Math.max(0, Math.ceil((endsAt - Date.now()) / 1000)));
    }, 250);
  }

  ngOnDestroy(): void {
    if (this.tickHandle) clearInterval(this.tickHandle);
  }

  onCsvDragOver(event: DragEvent): void {
    event.preventDefault();
    this.csvDragging.set(true);
  }

  onCsvDragLeave(event: DragEvent): void {
    event.preventDefault();
    this.csvDragging.set(false);
  }

  async onCsvDrop(event: DragEvent): Promise<void> {
    event.preventDefault();
    this.csvDragging.set(false);
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      await this.loadCsvFile(file);
    }
  }

  async onCsvFileSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement | null;
    const file = input?.files?.[0];
    if (!file) return;
    await this.loadCsvFile(file);
    if (input) input.value = '';
  }

  private async loadCsvFile(file: File): Promise<void> {
    this.csvError.set(null);
    this.csvSuccess.set(null);

    if (!file.name.toLowerCase().endsWith('.csv') && file.type && !file.type.includes('csv') && !file.type.includes('text')) {
      this.csvError.set('Please select a valid .csv file.');
      return;
    }

    try {
      const text = await file.text();
      const fallbackTimer = Number(this.timerSeconds) || Number(this.defaultTimerSeconds) || 20;
      const result = parseQuizCsv(text, fallbackTimer);

      if (result.error) {
        this.csvRows.set([]);
        this.csvFileName.set(null);
        this.csvError.set(result.error);
        return;
      }

      this.csvFileName.set(file.name);
      this.csvRows.set(result.rows);
    } catch {
      this.csvError.set('Could not read the selected CSV file.');
    }
  }

  selectCsvCorrectOption(rowId: number, slot: number): void {
    this.csvRows.update((rows) =>
      rows.map((r) => {
        if (r.rowId !== rowId) return r;
        const updated: ParsedCsvQuestion = { ...r, correctSlot: slot };
        updated.error = validateCsvQuestion(updated);
        return updated;
      })
    );
  }

  updateCsvTimer(rowId: number, event: Event): void {
    const raw = (event.target as HTMLInputElement | null)?.value ?? '';
    const parsed = Math.max(0, Math.min(300, Math.floor(Number(raw) || 0)));
    this.csvRows.update((rows) =>
      rows.map((r) => (r.rowId === rowId ? { ...r, timerSeconds: parsed } : r))
    );
  }

  removeCsvRow(rowId: number): void {
    this.csvRows.update((rows) => rows.filter((r) => r.rowId !== rowId));
    if (!this.csvRows().length) {
      this.csvFileName.set(null);
    }
  }

  clearCsvImport(): void {
    this.csvRows.set([]);
    this.csvFileName.set(null);
    this.csvError.set(null);
    this.csvSuccess.set(null);
    this.csvImportProgress.set({ done: 0, total: 0 });
  }

  downloadCsvTemplate(): void {
    const csvContent = [
      'Question text ,Option1,Option2,Option3,Option4,Option5,CorrectOption,timer',
      '"Which HTTP status code means Not Found?",200,301,404,500,,3,20',
      '"Which database hosts this app\'s state?",MySQL,Turso,Oracle DB,MongoDB,Redis,2,25'
    ].join('\r\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'QuestionImport.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  async importCsvQuestions(): Promise<void> {
    if (this.csvImporting()) return;
    if (!this.ADSQuizMaster.joinCode()) {
      this.csvError.set('Open a room first before importing quiz questions.');
      return;
    }

    const ready = this.csvReadyRows();
    if (!ready.length) {
      this.csvError.set('Fix the highlighted rows before importing.');
      return;
    }

    this.csvImporting.set(true);
    this.csvError.set(null);
    this.csvSuccess.set(null);
    this.csvImportProgress.set({ done: 0, total: ready.length });

    const importedIds = new Set<number>();
    const failures: string[] = [];

    try {
      for (let i = 0; i < ready.length; i++) {
        const item = ready[i];
        try {
          await this.ADSQuizMaster.createPoll({
            type: 'quiz',
            question: item.question.trim(),
            timerSeconds: Number(item.timerSeconds),
            surveyGroupId: this.quizName.trim() || null,
            showResults: false,
            options: item.options.map((o) => ({
              _id: '',
              text: o.text,
              isCorrect: o.slot === item.correctSlot,
              votes: 0
            }))
          });
          importedIds.add(item.rowId);
        } catch (err: any) {
          const msg = err?.error?.error || 'Could not save row';
          failures.push(`Row ${item.sourceRow}: ${msg}`);
        }
        this.csvImportProgress.set({ done: i + 1, total: ready.length });
      }

      if (importedIds.size > 0) {
        this.csvRows.update((rows) => rows.filter((r) => !importedIds.has(r.rowId)));
        this.csvSuccess.set(
          `Imported ${importedIds.size} quiz question${importedIds.size === 1 ? '' : 's'} into Quiz Studio.`
        );
      }

      if (failures.length > 0) {
        this.csvError.set(
          `${failures.length} question(s) failed: ${failures.slice(0, 2).join(' | ')}`
        );
      }

      if (!this.csvRows().length) {
        this.csvFileName.set(null);
      }
    } finally {
      this.csvImporting.set(false);
    }
  }

  startAutoQuiz(): void {
    this.ADSQuizMaster.startAutoQuiz({
      revealSeconds: Number(this.revealSeconds),
      leaderboardSeconds: Number(this.leaderboardSeconds),
      defaultTimerSeconds: Number(this.defaultTimerSeconds)
    });
  }

  startAutoFrom(poll: PollItem): void {
    this.ADSQuizMaster.startAutoQuiz({
      revealSeconds: Number(this.revealSeconds),
      leaderboardSeconds: Number(this.leaderboardSeconds),
      defaultTimerSeconds: Number(this.defaultTimerSeconds),
      startPollId: poll._id
    });
  }

  addOption(): void {
    if (this.draftOptions.length >= 6) return;
    this.draftOptions.push({ id: this.nextId++, text: '' });
  }

  removeOption(id: number): void {
    this.draftOptions = this.draftOptions.filter((o) => o.id !== id);
    if (this.correctOptionId === id && this.draftOptions.length) {
      this.correctOptionId = this.draftOptions[0].id;
    }
  }

  async saveQuestion(): Promise<void> {
    this.formError.set(null);
    const cleanQ = this.questionText.trim();
    const filled = this.draftOptions
      .map((o) => ({ id: o.id, text: o.text.trim() }))
      .filter((o) => o.text.length > 0);

    if (!cleanQ) {
      this.formError.set('Enter the quiz question text.');
      return;
    }
    if (filled.length < 2) {
      this.formError.set('Fill in at least 2 answer options.');
      return;
    }
    if (!filled.some((o) => o.id === this.correctOptionId)) {
      this.formError.set('Mark one of the filled options as the correct answer.');
      return;
    }

    this.saving.set(true);
    try {
      await this.ADSQuizMaster.createPoll({
        type: 'quiz',
        question: cleanQ,
        timerSeconds: Number(this.timerSeconds),
        surveyGroupId: this.quizName.trim() || null,
        showResults: false,
        options: filled.map((o) => ({
          _id: '',
          text: o.text,
          isCorrect: o.id === this.correctOptionId,
          votes: 0
        }))
      });

      this.questionText = '';
      this.correctOptionId = this.nextId;
      this.draftOptions = [
        { id: this.nextId++, text: '' },
        { id: this.nextId++, text: '' },
        { id: this.nextId++, text: '' },
        { id: this.nextId++, text: '' }
      ];
    } catch (err: any) {
      this.formError.set(err?.error?.error || 'Could not save quiz question.');
    } finally {
      this.saving.set(false);
    }
  }

  startQuestionManual(poll: PollItem): void {
    this.ADSQuizMaster.setPollState(poll._id, 'active', false);
  }

  revealAnswer(poll: PollItem): void {
    this.ADSQuizMaster.setPollState(poll._id, 'locked', true);
  }

  async deleteQuestion(pollId: string): Promise<void> {
    await this.ADSQuizMaster.deletePoll(pollId);
  }

  async downloadScorecard(): Promise<void> {
    if (this.downloadingScorecard()) return;
    this.scorecardError.set(null);
    this.downloadingScorecard.set(true);
    try {
      await this.ADSQuizMaster.downloadScorecardCsv();
    } catch (err: any) {
      this.scorecardError.set(err?.error?.error || 'Could not download scorecard CSV.');
    } finally {
      this.downloadingScorecard.set(false);
    }
  }

  async resetScores(): Promise<void> {
    if (!confirm('Reset all quiz scores and clear previous quiz votes so you can run a fresh game?')) return;
    await this.ADSQuizMaster.resetQuizScores();
  }
}
