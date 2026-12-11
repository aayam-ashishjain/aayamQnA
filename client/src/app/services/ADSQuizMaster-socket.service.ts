import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { io, Socket } from 'socket.io-client';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';
import { HostAuthService, PlanFeatures } from './host-auth.service';

export interface EventItem {
  _id: string;
  title: string;
  joinCode: string;
  moderationEnabled: boolean;
  activePollId: string | null;
  status: 'live' | 'ended';
  hasPasscode: boolean;
  isLocked: boolean;
  allowAnonymousQa: boolean;
  profanityFilter: boolean;
  reactionsEnabled: boolean;
  brandColor: string;
  brandLogoUrl: string;
  themeMode: 'light' | 'dark';
  welcomeMessage: string;
  createdAt: string;
  accessRole?: 'owner' | 'cohost';
  liveParticipants?: number;
}

export interface QuestionItem {
  _id: string;
  text: string;
  authorName: string;
  upvotes: number;
  upvotedBy: string[];
  status: 'pending' | 'approved' | 'answered' | 'archived';
  isHighlighted: boolean;
}

export interface PollOption {
  _id: string;
  text: string;
  isCorrect: boolean;
  votes: number;
}

export interface PollItem {
  _id: string;
  type: 'multiple_choice' | 'word_cloud' | 'rating' | 'scale' | 'ranking' | 'open_text' | 'quiz';
  question: string;
  options: PollOption[];
  status: 'draft' | 'active' | 'locked';
  showResults: boolean;
  timerSeconds?: number;
  surveyGroupId?: string | null;
}

export interface RatingSummary {
  count: number;
  average: number;
  distribution?: { value: number; count: number }[];
}

export interface RankingSummary {
  ballots: number;
  items: {
    optionId: string;
    text: string;
    points: number;
    firstChoices: number;
    averageRank: number;
  }[];
}

export interface QuizAutoState {
  running: boolean;
  paused: boolean;
  phase: 'idle' | 'question' | 'reveal' | 'leaderboard' | 'finished';
  currentIndex: number;
  total: number;
  currentPollId: string | null;
  phaseEndsAt: number | null;
  revealSeconds: number;
  leaderboardSeconds: number;
}

export interface OwnerPlanSnapshot {
  tier: string;
  label: string;
  maxParticipants: number;
  maxPollsPerEvent: number;
  aiGenerationsPerDay?: number;
  maxAiQuestionsPerCall?: number;
  features: PlanFeatures;
}

export interface RoomAnalytics {
  uniqueParticipants: number;
  totalVotes: number;
  totalQuestions: number;
}

export interface AiQuizStatus {
  enabled: boolean;
  providers: string[];
  usedToday: number;
  dailyLimit: number;
  remainingToday: number;
  maxQuestionsPerCall: number;
}

export interface AiGenerateRequest {
  area: string;
  difficulty: string;
  audienceMaturity: string;
  intention: string;
  count: number;
  optionCount: number;
  timerSeconds: number;
  language: string;
  contextNotes?: string;
}

export interface AiGeneratedQuestion {
  question: string;
  options: string[];
  correctIndex: number;
  timerSeconds: number;
  explanation: string;
}

export interface AiGenerateResponse {
  provider: string;
  model: string;
  questions: AiGeneratedQuestion[];
  aiStatus: AiQuizStatus;
}

export interface StageReactionEvent {
  id: string;
  emoji: string;
  leftPct: number;
}

const DEFAULT_AUTO_STATE: QuizAutoState = {
  running: false,
  paused: false,
  phase: 'idle',
  currentIndex: 0,
  total: 0,
  currentPollId: null,
  phaseEndsAt: null,
  revealSeconds: 5,
  leaderboardSeconds: 0
};

@Injectable({ providedIn: 'root' })
export class ADSQuizMasterSocketService {
  private http = inject(HttpClient);
  private auth = inject(HostAuthService);
  private apiUrl = environment.apiUrl;

  private socket: Socket = io(this.apiUrl, {
    auth: (cb) => cb({ token: this.auth.token() })
  });

  readonly clientId = this.getOrCreateClientId();
  readonly currentEvent = signal<EventItem | null>(null);
  readonly eventTitle = signal('');
  readonly joinCode = signal('');
  readonly ownerPlan = signal<OwnerPlanSnapshot | null>(null);
  readonly aiStatus = signal<AiQuizStatus | null>(null);
  readonly liveParticipants = signal(0);
  readonly analytics = signal<RoomAnalytics>({ uniqueParticipants: 0, totalVotes: 0, totalQuestions: 0 });
  readonly questions = signal<QuestionItem[]>([]);
  readonly polls = signal<PollItem[]>([]);
  readonly activePoll = signal<PollItem | null>(null);
  readonly wordCloud = signal<{ word: string; count: number }[]>([]);
  readonly ratingSummary = signal<RatingSummary | null>(null);
  readonly rankingSummary = signal<RankingSummary | null>(null);
  readonly leaderboard = signal<{ displayName: string; score: number; correctCount?: number }[]>([]);
  readonly errorBanner = signal<string | null>(null);
  readonly roomBlockCode = signal<'PASSCODE_REQUIRED' | 'ROOM_FULL' | 'ROOM_LOCKED' | null>(null);
  readonly pollEndsAt = signal<number | null>(null);
  readonly stageLeaderboard = signal(false);
  readonly quizAutoState = signal<QuizAutoState>(DEFAULT_AUTO_STATE);
  readonly floatingReactions = signal<StageReactionEvent[]>([]);

  constructor() {
    this.registerListeners();
  }

  refreshSocketAuth(): void {
    this.socket.disconnect().connect();
  }

  private getOrCreateClientId(): string {
    const key = 'ADSQuizMaster_client_id';
    let id = localStorage.getItem(key);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(key, id);
    }
    return id;
  }

  private flashError(message: string): void {
    this.errorBanner.set(message);
    setTimeout(() => {
      if (this.errorBanner() === message) this.errorBanner.set(null);
    }, 5500);
  }

  private registerListeners(): void {
    this.socket.on('qa:new', (q: QuestionItem) => this.upsertQuestion(q));
    this.socket.on('qa:pending', (q: QuestionItem) => this.upsertQuestion(q));
    this.socket.on('qa:updated', (q: QuestionItem) => this.upsertQuestion(q));

    this.socket.on('poll:created', (poll: PollItem) => {
      this.polls.update((list) => [...list, poll]);
    });

    this.socket.on('poll:deleted', ({ pollId }: { pollId: string }) => {
      this.polls.update((list) => list.filter((p) => p._id !== pollId));
      if (this.activePoll()?._id === pollId) {
        this.activePoll.set(null);
        this.pollEndsAt.set(null);
      }
    });

    this.socket.on('polls:sync', ({ polls, clearActiveQuiz }: { polls: PollItem[]; clearActiveQuiz?: boolean }) => {
      this.polls.set(polls);
      if (clearActiveQuiz && this.activePoll()?.type === 'quiz') {
        this.activePoll.set(null);
        this.pollEndsAt.set(null);
      }
    });

    this.socket.on('poll:state', ({ poll, cloud, rating, ranking, endsAt }: {
      poll: PollItem;
      cloud: { word: string; count: number }[] | null;
      rating: RatingSummary | null;
      ranking: RankingSummary | null;
      endsAt?: number | null;
    }) => {
      this.polls.update((list) => list.map((p) => (p._id === poll._id ? poll : p)));
      this.activePoll.set(poll.status === 'draft' ? null : poll);
      this.pollEndsAt.set(poll.status === 'active' ? (endsAt ?? null) : null);
      if (cloud) this.wordCloud.set(cloud);
      if (rating) this.ratingSummary.set(rating);
      if (ranking) this.rankingSummary.set(ranking);
    });

    this.socket.on('event:settings', (ev: EventItem) => {
      this.currentEvent.set(ev);
      this.eventTitle.set(ev.title);
    });

    this.socket.on('room:occupancy', ({ count }: { count: number }) => {
      this.liveParticipants.set(Number(count || 0));
    });

    this.socket.on('stage:reaction', ({ id, emoji }: { id: string; emoji: string }) => {
      const leftPct = 10 + Math.floor(Math.random() * 80);
      this.floatingReactions.update((list) => [...list.slice(-18), { id, emoji, leftPct }]);
      setTimeout(() => {
        this.floatingReactions.update((list) => list.filter((r) => r.id !== id));
      }, 2600);
    });

    this.socket.on('stage:leaderboard', ({ show }: { show: boolean }) => {
      this.stageLeaderboard.set(Boolean(show));
    });

    this.socket.on('quiz:autoState', (state: QuizAutoState) => {
      this.quizAutoState.set(state || DEFAULT_AUTO_STATE);
      if (state?.paused) {
        this.pollEndsAt.set(null);
      }
    });

    this.socket.on('quiz:leaderboard', (rows) => this.leaderboard.set(rows));

    this.socket.on('qa:error', ({ message }: { message: string }) => this.flashError(message));
    this.socket.on('poll:error', ({ message }: { message: string }) => this.flashError(message));
    this.socket.on('auth:error', ({ message }: { message: string }) => this.flashError(message));
    this.socket.on('room:error', ({ code, message }: { code?: string; message: string }) => {
      if (code === 'PASSCODE_REQUIRED' || code === 'ROOM_FULL' || code === 'ROOM_LOCKED') {
        this.roomBlockCode.set(code);
      }
      this.flashError(message);
    });

    this.socket.on('connect_error', (err) => {
      if (err.message === 'AUTH_INVALID_TOKEN') {
        this.auth.logout();
        this.refreshSocketAuth();
      }
    });
  }

  private upsertQuestion(incoming: QuestionItem): void {
    this.questions.update((list) => {
      const filtered = list.filter((q) => q._id !== incoming._id);
      if (incoming.status === 'archived') return filtered;
      return [...filtered, incoming].sort((a, b) =>
        Number(b.isHighlighted) - Number(a.isHighlighted) || b.upvotes - a.upvotes
      );
    });
  }

  listHostEvents(): Promise<EventItem[]> {
    return firstValueFrom(this.http.get<EventItem[]>(`${this.apiUrl}/api/events`));
  }

  createEvent(title: string, moderationEnabled: boolean, passcode = ''): Promise<EventItem> {
    return firstValueFrom(
      this.http.post<EventItem>(`${this.apiUrl}/api/events`, { title, moderationEnabled, passcode })
    );
  }

  async updateEventSettings(patch: Record<string, unknown>): Promise<EventItem> {
    const updated = await firstValueFrom(
      this.http.patch<EventItem>(`${this.apiUrl}/api/events/${this.joinCode()}/settings`, patch)
    );
    this.currentEvent.set(updated);
    return updated;
  }

  listCoHosts(): Promise<{ id: string; email: string; createdAt: string }[]> {
    return firstValueFrom(
      this.http.get<{ id: string; email: string; createdAt: string }[]>(`${this.apiUrl}/api/events/${this.joinCode()}/cohosts`)
    );
  }

  inviteCoHost(email: string): Promise<{ id: string; email: string }> {
    return firstValueFrom(
      this.http.post<{ id: string; email: string }>(`${this.apiUrl}/api/events/${this.joinCode()}/cohosts`, { email })
    );
  }

  removeCoHost(cohostId: string): Promise<{ deleted: string }> {
    return firstValueFrom(
      this.http.delete<{ deleted: string }>(`${this.apiUrl}/api/events/${this.joinCode()}/cohosts/${cohostId}`)
    );
  }

  async joinRoom(
    code: string,
    role: 'participant' | 'host' | 'present' = 'participant',
    passcode = ''
  ): Promise<void> {
    const clean = code.trim().toUpperCase();
    this.roomBlockCode.set(null);

    const params: Record<string, string> = {};
    if (role === 'participant') params['clientId'] = this.clientId;
    if (passcode) params['passcode'] = passcode;

    try {
      const data: any = await firstValueFrom(
        this.http.get(`${this.apiUrl}/api/events/${clean}`, { params })
      );

      this.joinCode.set(clean);
      this.currentEvent.set(data.event);
      this.eventTitle.set(data.event.title);
      this.ownerPlan.set(data.ownerPlan || null);
      this.aiStatus.set(data.aiStatus || null);
      this.liveParticipants.set(Number(data.liveParticipants || 0));
      this.analytics.set(data.analytics || { uniqueParticipants: 0, totalVotes: 0, totalQuestions: 0 });
      this.questions.set(data.questions || []);
      this.polls.set(data.polls || []);
      this.leaderboard.set(data.leaderboard || []);
      this.wordCloud.set(data.activeCloud || []);
      this.ratingSummary.set(data.activeRating || null);
      this.rankingSummary.set(data.activeRanking || null);
      this.pollEndsAt.set(data.activeEndsAt || null);
      this.stageLeaderboard.set(Boolean(data.stageLeaderboard));
      this.quizAutoState.set(data.quizAutoState || DEFAULT_AUTO_STATE);

      const live = (data.polls || []).find((p: PollItem) => p._id === data.event.activePollId) || null;
      this.activePoll.set(live);

      this.socket.emit('room:join', {
        joinCode: clean,
        role,
        clientId: this.clientId,
        passcode
      });
    } catch (err: any) {
      const errCode = err?.error?.code;
      if (errCode === 'PASSCODE_REQUIRED' || errCode === 'ROOM_FULL' || errCode === 'ROOM_LOCKED') {
        this.roomBlockCode.set(errCode);
      }
      if (err?.error?.eventTitle) {
        this.eventTitle.set(err.error.eventTitle);
      }
      this.flashError(err?.error?.error || 'Could not join room.');
      throw err;
    }
  }

  sendReaction(emoji: string): void {
    if (!this.joinCode()) return;
    this.socket.emit('stage:reaction', {
      joinCode: this.joinCode(),
      emoji,
      clientId: this.clientId
    });
  }

  submitQuestion(text: string, authorName: string): void {
    this.socket.emit('qa:submit', {
      joinCode: this.joinCode(),
      text,
      authorName,
      clientId: this.clientId
    });
  }

  toggleUpvote(questionId: string): void {
    this.socket.emit('qa:upvote', {
      joinCode: this.joinCode(),
      questionId,
      clientId: this.clientId
    });
  }

  moderateQuestion(questionId: string, status?: string, isHighlighted?: boolean): void {
    this.socket.emit('qa:moderate', {
      joinCode: this.joinCode(),
      questionId,
      status,
      isHighlighted
    });
  }

  setPollState(pollId: string, status: 'draft' | 'active' | 'locked', showResults = true): void {
    this.socket.emit('poll:setActive', {
      joinCode: this.joinCode(),
      pollId,
      status,
      showResults
    });
  }

  setStageLeaderboard(show: boolean): void {
    this.socket.emit('stage:leaderboard', {
      joinCode: this.joinCode(),
      show
    });
  }

  startAutoQuiz(options: {
    revealSeconds: number;
    leaderboardSeconds: number;
    defaultTimerSeconds: number;
    startPollId?: string | null;
  }): void {
    this.socket.emit('quiz:startAuto', {
      joinCode: this.joinCode(),
      ...options
    });
  }

  pauseAutoQuiz(): void {
    this.socket.emit('quiz:pauseAuto', { joinCode: this.joinCode() });
  }

  resumeAutoQuiz(): void {
    this.socket.emit('quiz:resumeAuto', { joinCode: this.joinCode() });
  }

  nextAutoQuizStep(): void {
    this.socket.emit('quiz:nextAuto', { joinCode: this.joinCode() });
  }

  stopAutoQuiz(): void {
    this.socket.emit('quiz:stopAuto', { joinCode: this.joinCode() });
  }

  castVote(payload: {
    pollId: string;
    optionId?: string;
    textValue?: string;
    ratingValue?: number;
    rankingOrder?: string[];
    displayName?: string;
    responseMs?: number;
  }): void {
    this.socket.emit('poll:vote', {
      joinCode: this.joinCode(),
      clientId: this.clientId,
      ...payload
    });
  }

  async generateAiQuiz(req: AiGenerateRequest): Promise<AiGenerateResponse> {
    const res = await firstValueFrom(
      this.http.post<AiGenerateResponse>(
        `${this.apiUrl}/api/events/${this.joinCode()}/quiz/ai-generate`,
        req
      )
    );
    if (res.aiStatus) {
      this.aiStatus.set(res.aiStatus);
    }
    return res;
  }

  createPoll(pollBody: Partial<PollItem> & { source?: 'manual' | 'csv' | 'ai' }): Promise<PollItem> {
    return firstValueFrom(
      this.http.post<PollItem>(`${this.apiUrl}/api/events/${this.joinCode()}/polls`, pollBody)
    );
  }

  deletePoll(pollId: string): Promise<{ deleted: string }> {
    return firstValueFrom(
      this.http.delete<{ deleted: string }>(`${this.apiUrl}/api/events/${this.joinCode()}/polls/${pollId}`)
    );
  }

  resetQuizScores(): Promise<{ reset: boolean }> {
    return firstValueFrom(
      this.http.post<{ reset: boolean }>(`${this.apiUrl}/api/events/${this.joinCode()}/quiz/reset`, {})
    );
  }

  private async triggerCsvDownload(path: string, filename: string): Promise<void> {
    const blob = await firstValueFrom(
      this.http.get(`${this.apiUrl}${path}`, { responseType: 'blob' })
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  downloadQaCsv(): Promise<void> {
    return this.triggerCsvDownload(`/api/events/${this.joinCode()}/export/qa`, `${this.joinCode()}-qa.csv`);
  }

  downloadPollsCsv(): Promise<void> {
    return this.triggerCsvDownload(`/api/events/${this.joinCode()}/export/polls`, `${this.joinCode()}-polls.csv`);
  }

  downloadScorecardCsv(): Promise<void> {
    return this.triggerCsvDownload(`/api/events/${this.joinCode()}/export/scorecard`, `${this.joinCode()}-scorecard.csv`);
  }
}
