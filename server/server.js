require('dotenv').config();
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const { Server } = require('socket.io');
const { OAuth2Client } = require('google-auth-library');
const { db, initDb, mapEvent, mapQuestion, mapPoll } = require('./db/turso');
const { signHostToken, verifyHostToken, requireHost, optionalHost, requireAdmin } = require('./middleware/auth');
const { checkQaRateLimit, checkReactionRateLimit, containsProfanityOrSpam } = require('./middleware/qaRateLimit');
const { getHostEntitlement, grantPlanToHost, getPublicCatalog, getHostAiUsageToday } = require('./services/plans');
const { isAiConfigured, getConfiguredProviders, generateQuizWithAi } = require('./services/aiQuizGenerator');
const {
  isRazorpayConfigured,
  createRazorpayOrder,
  verifyClientCheckoutPayment,
  verifyWebhookSignature,
  markOrderPaidIdempotent,
  generateLicenseKey,
  redeemLicenseKey
} = require('./services/billing');

const app = express();
app.set('trust proxy', 1);
app.use(helmet({ crossOriginOpenerPolicy: false }));

const allowedOrigins = String(process.env.CLIENT_URL || 'http://localhost:4200')
  .split(',')
  .map((o) => o.trim().replace(/\/+$/, ''))
  .filter(Boolean);

const corsOptions = {
  origin: (origin, cb) => {
    if (!origin || allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
      return cb(null, true);
    }
    return cb(new Error(`CORS blocked origin: ${origin}`));
  },
  credentials: true
};

app.use(cors(corsOptions));

// Mount Razorpay raw-body webhook BEFORE express.json() so HMAC-SHA256 verifies exact bytes
app.post('/api/billing/webhook/razorpay', express.raw({ type: 'application/json' }), async (req, res) => {
  try {
    const signature = req.headers['x-razorpay-signature'];
    const rawBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body || ''), 'utf8');
    if (!verifyWebhookSignature(rawBuf, signature)) {
      return res.status(400).json({ error: 'Invalid webhook signature' });
    }

    const payload = JSON.parse(rawBuf.toString('utf8'));
    const eventType = String(payload?.event || '');

    if (eventType === 'payment.captured' || eventType === 'order.paid') {
      const paymentEntity = payload?.payload?.payment?.entity;
      const orderEntity = payload?.payload?.order?.entity;
      const providerOrderId = paymentEntity?.order_id || orderEntity?.id;
      const providerPaymentId = paymentEntity?.id || `order_${providerOrderId}`;

      if (providerOrderId) {
        await markOrderPaidIdempotent(String(providerOrderId), String(providerPaymentId));
      }
    }

    return res.status(200).json({ received: true });
  } catch (err) {
    console.error('Razorpay webhook error:', err.message);
    return res.status(500).json({ error: 'Webhook processing error' });
  }
});

app.use(express.json({ limit: '2mb' }));

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many auth attempts. Try again in 15 minutes.' }
});

const billingLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many billing requests. Try again shortly.' }
});

const aiLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 12,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Slow down—too many AI generation requests. Try again in a minute.' }
});

const googleClientId = String(process.env.GOOGLE_CLIENT_ID || '').trim();
const googleOAuthClient = googleClientId ? new OAuth2Client(googleClientId) : null;

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: allowedOrigins.includes('*') ? '*' : allowedOrigins,
    credentials: true
  }
});

const activePollTimers = new Map();
const activePollEndsAt = new Map();
const activeQuizRuns = new Map();
const activeStageLeaderboard = new Map();
const roomParticipantSockets = new Map();

const ALLOWED_EMOJIS = new Set(['👍', '❤️', '🔥', '👏', '🎉', '🤔']);

function clearEventTimer(eventId) {
  const existing = activePollTimers.get(eventId);
  if (existing) {
    clearTimeout(existing);
    activePollTimers.delete(eventId);
  }
  activePollEndsAt.delete(eventId);
}

function getLiveParticipantCount(eventId) {
  const map = roomParticipantSockets.get(eventId);
  return map ? map.size : 0;
}

function registerParticipantSocket(eventId, clientId, socketId) {
  let map = roomParticipantSockets.get(eventId);
  if (!map) {
    map = new Map();
    roomParticipantSockets.set(eventId, map);
  }
  let sockSet = map.get(clientId);
  if (!sockSet) {
    sockSet = new Set();
    map.set(clientId, sockSet);
  }
  sockSet.add(socketId);
  return map.size;
}

function unregisterParticipantSocket(eventId, clientId, socketId) {
  const map = roomParticipantSockets.get(eventId);
  if (!map) return 0;
  const sockSet = map.get(clientId);
  if (sockSet) {
    sockSet.delete(socketId);
    if (sockSet.size === 0) map.delete(clientId);
  }
  if (map.size === 0) roomParticipantSockets.delete(eventId);
  return map.size;
}

function getAutoStateSnapshot(eventId, overridePhase = null) {
  const run = activeQuizRuns.get(eventId);
  if (!run) {
    return {
      running: false,
      paused: false,
      phase: overridePhase || 'idle',
      currentIndex: 0,
      total: 0,
      currentPollId: null,
      phaseEndsAt: null,
      revealSeconds: 5,
      leaderboardSeconds: 0
    };
  }
  return {
    running: true,
    paused: run.paused,
    phase: run.phase,
    currentIndex: run.currentIndex,
    total: run.pollIds.length,
    currentPollId: run.pollIds[run.currentIndex] || null,
    phaseEndsAt: run.paused ? null : run.phaseEndsAt,
    revealSeconds: run.revealSeconds,
    leaderboardSeconds: run.leaderboardSeconds
  };
}

function stopQuizRun(eventId, joinCode, emitUpdate = true, finalPhase = 'idle') {
  const run = activeQuizRuns.get(eventId);
  if (run?.timerHandle) {
    clearTimeout(run.timerHandle);
  }
  activeQuizRuns.delete(eventId);
  activePollEndsAt.delete(eventId);

  if (emitUpdate && joinCode) {
    io.to(joinCode).emit('quiz:autoState', getAutoStateSnapshot(eventId, finalPhase));
  }
}

const generateCode = () => crypto.randomBytes(3).toString('hex').toUpperCase();
const isUniqueViolation = (err) =>
  String(err?.code || '').includes('SQLITE_CONSTRAINT') ||
  String(err?.message || '').includes('UNIQUE constraint failed');

function getRequestIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length) return fwd.split(',')[0].trim();
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function getSocketIp(socket) {
  const forwarded = socket.handshake.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length) {
    return forwarded.split(',')[0].trim();
  }
  return socket.handshake.address;
}

function sanitizeCsvCell(value) {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

function hashPasscode(code) {
  return crypto.createHash('sha256').update(String(code || '').trim()).digest('hex');
}

function verifyPasscode(raw, hash) {
  if (!hash) return true;
  if (!raw) return false;
  const candidate = hashPasscode(raw);
  if (candidate.length !== String(hash).length) return false;
  return crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(String(hash)));
}

function isValidHexColor(val) {
  return /^#[0-9a-fA-F]{6}$/.test(String(val || '').trim());
}

function isSafeLogoUrl(val) {
  const s = String(val || '').trim();
  if (!s) return true;
  return /^https:\/\/[^\s]+$/i.test(s);
}

async function getEventByCode(code) {
  const res = await db.execute({
    sql: 'SELECT * FROM events WHERE join_code = ?',
    args: [String(code || '').toUpperCase()]
  });
  return res.rows[0] || null;
}

async function canManageEvent(eventRow, hostUser) {
  if (!eventRow || !hostUser) return { allowed: false, role: null };
  if (String(eventRow.host_id) === String(hostUser.sub)) {
    return { allowed: true, role: 'owner' };
  }
  const coRes = await db.execute({
    sql: 'SELECT id FROM event_cohosts WHERE event_id = ? AND (host_id = ? OR LOWER(email) = LOWER(?)) LIMIT 1',
    args: [String(eventRow.id), String(hostUser.sub), String(hostUser.email || '')]
  });
  if (coRes.rows.length > 0) {
    return { allowed: true, role: 'cohost' };
  }
  return { allowed: false, role: null };
}

async function getQuestionById(questionId) {
  const res = await db.execute({
    sql: `SELECT q.*, GROUP_CONCAT(u.client_id) AS upvoted_by
          FROM questions q
          LEFT JOIN question_upvotes u ON u.question_id = q.id
          WHERE q.id = ?
          GROUP BY q.id`,
    args: [questionId]
  });
  return res.rows[0] ? mapQuestion(res.rows[0]) : null;
}

async function getPollWithOptions(pollId) {
  const [pollRes, optRes] = await db.batch([
    { sql: 'SELECT * FROM polls WHERE id = ?', args: [pollId] },
    { sql: 'SELECT * FROM poll_options WHERE poll_id = ? ORDER BY sort_order ASC', args: [pollId] }
  ], 'read');
  return pollRes.rows[0] ? mapPoll(pollRes.rows[0], optRes.rows) : null;
}

async function getAllPollsForEvent(eventId) {
  const [pRes, optRes] = await db.batch([
    { sql: 'SELECT * FROM polls WHERE event_id = ? ORDER BY created_at ASC', args: [eventId] },
    {
      sql: `SELECT o.* FROM poll_options o
            INNER JOIN polls p ON p.id = o.poll_id
            WHERE p.event_id = ?
            ORDER BY o.sort_order ASC`,
      args: [eventId]
    }
  ], 'read');

  const optionsByPoll = new Map();
  for (const opt of optRes.rows) {
    const list = optionsByPoll.get(opt.poll_id) || [];
    list.push(opt);
    optionsByPoll.set(opt.poll_id, list);
  }
  return pRes.rows.map((p) => mapPoll(p, optionsByPoll.get(p.id) || []));
}

async function buildWordCloud(pollId) {
  const res = await db.execute({
    sql: `SELECT LOWER(TRIM(text_value)) AS word, COUNT(*) AS count
          FROM votes
          WHERE poll_id = ? AND text_value IS NOT NULL AND TRIM(text_value) != ''
          GROUP BY LOWER(TRIM(text_value))
          ORDER BY count DESC
          LIMIT 50`,
    args: [pollId]
  });
  return res.rows.map((r) => ({ word: String(r.word), count: Number(r.count) }));
}

async function buildRatingSummary(pollId) {
  const [aggRes, distRes] = await db.batch([
    {
      sql: `SELECT COUNT(*) AS count, COALESCE(AVG(rating_value), 0) AS avg
            FROM votes
            WHERE poll_id = ? AND rating_value IS NOT NULL`,
      args: [pollId]
    },
    {
      sql: `SELECT CAST(rating_value AS INTEGER) AS val, COUNT(*) AS count
            FROM votes
            WHERE poll_id = ? AND rating_value IS NOT NULL
            GROUP BY CAST(rating_value AS INTEGER)
            ORDER BY val ASC`,
      args: [pollId]
    }
  ], 'read');
  const row = aggRes.rows[0] || { count: 0, avg: 0 };
  const distribution = distRes.rows.map((r) => ({ value: Number(r.val), count: Number(r.count) }));
  return {
    count: Number(row.count),
    average: Number(Number(row.avg).toFixed(2)),
    distribution
  };
}

async function buildRankingSummary(poll) {
  const res = await db.execute({
    sql: 'SELECT ranking_json FROM votes WHERE poll_id = ? AND ranking_json IS NOT NULL',
    args: [poll._id]
  });

  const optCount = poll.options.length;
  const scores = new Map();
  const firstPlaces = new Map();
  for (const o of poll.options) {
    scores.set(o._id, 0);
    firstPlaces.set(o._id, 0);
  }

  let ballots = 0;
  for (const r of res.rows) {
    try {
      const order = JSON.parse(String(r.ranking_json));
      if (!Array.isArray(order) || !order.length) continue;
      ballots++;
      order.forEach((optId, idx) => {
        if (!scores.has(optId)) return;
        const pts = Math.max(1, optCount - idx);
        scores.set(optId, scores.get(optId) + pts);
        if (idx === 0) firstPlaces.set(optId, firstPlaces.get(optId) + 1);
      });
    } catch {
      // ignore malformed JSON
    }
  }

  const ranked = poll.options
    .map((o) => ({
      optionId: o._id,
      text: o.text,
      points: scores.get(o._id) || 0,
      firstChoices: firstPlaces.get(o._id) || 0,
      averageRank: ballots > 0 ? Number((((optCount + 1) * ballots - (scores.get(o._id) || 0)) / ballots).toFixed(2)) : 0
    }))
    .sort((a, b) => b.points - a.points);

  return { ballots, items: ranked };
}

async function getLeaderboard(eventId, limit = 10) {
  const res = await db.execute({
    sql: `SELECT display_name, score, correct_count
          FROM quiz_scores
          WHERE event_id = ?
          ORDER BY score DESC
          LIMIT ?`,
    args: [eventId, limit]
  });
  return res.rows.map((r) => ({
    displayName: String(r.display_name),
    score: Number(r.score),
    correctCount: Number(r.correct_count)
  }));
}

async function buildPollPayload(poll) {
  const cloud = poll.type === 'word_cloud' || poll.type === 'open_text'
    ? await buildWordCloud(poll._id)
    : null;
  const rating = poll.type === 'rating' || poll.type === 'scale'
    ? await buildRatingSummary(poll._id)
    : null;
  const ranking = poll.type === 'ranking'
    ? await buildRankingSummary(poll)
    : null;
  const endsAt = poll.status === 'active'
    ? (activePollEndsAt.get(poll.eventId) || null)
    : null;
  return { poll, cloud, rating, ranking, endsAt };
}

// ============================================================================
// Server-Driven Auto-Quiz Engine
// ============================================================================

async function runQuestionPhase(run, customDurationMs = null) {
  if (activeQuizRuns.get(run.eventId) !== run) return;

  while (run.currentIndex < run.pollIds.length) {
    const pollId = run.pollIds[run.currentIndex];
    const poll = await getPollWithOptions(pollId);
    if (!poll) {
      run.currentIndex += 1;
      continue;
    }

    const durationMs = customDurationMs ?? ((poll.timerSeconds > 0 ? poll.timerSeconds : run.defaultTimerSeconds) * 1000);
    await db.batch([
      { sql: `UPDATE polls SET status = 'active', show_results = 0 WHERE id = ?`, args: [pollId] },
      { sql: `UPDATE events SET active_poll_id = ? WHERE id = ?`, args: [pollId, run.eventId] }
    ], 'write');

    const freshPoll = await getPollWithOptions(pollId);
    if (!freshPoll || activeQuizRuns.get(run.eventId) !== run) return;

    run.phase = 'question';
    run.paused = false;
    run.remainingMs = null;
    run.phaseEndsAt = Date.now() + durationMs;
    activePollEndsAt.set(run.eventId, run.phaseEndsAt);
    activeStageLeaderboard.set(run.eventId, false);

    io.to(run.joinCode).emit('stage:leaderboard', { show: false });
    io.to(run.joinCode).emit('poll:state', await buildPollPayload(freshPoll));
    io.to(run.joinCode).emit('quiz:autoState', getAutoStateSnapshot(run.eventId));

    run.timerHandle = setTimeout(() => {
      runRevealPhase(run).catch((err) => console.error('Auto-quiz reveal error:', err));
    }, durationMs);
    return;
  }

  await finishQuizRun(run);
}

async function runRevealPhase(run, customDurationMs = null) {
  if (activeQuizRuns.get(run.eventId) !== run) return;

  const pollId = run.pollIds[run.currentIndex];
  if (!pollId) {
    await finishQuizRun(run);
    return;
  }

  await db.execute({
    sql: `UPDATE polls SET status = 'locked', show_results = 1 WHERE id = ?`,
    args: [pollId]
  });

  const locked = await getPollWithOptions(pollId);
  if (activeQuizRuns.get(run.eventId) !== run) return;

  const durationMs = customDurationMs ?? (run.revealSeconds * 1000);
  run.phase = 'reveal';
  run.paused = false;
  run.remainingMs = null;
  run.phaseEndsAt = Date.now() + durationMs;
  activePollEndsAt.delete(run.eventId);

  if (locked) {
    io.to(run.joinCode).emit('poll:state', await buildPollPayload(locked));
  }
  io.to(run.joinCode).emit('quiz:leaderboard', await getLeaderboard(run.eventId, 10));
  io.to(run.joinCode).emit('quiz:autoState', getAutoStateSnapshot(run.eventId));

  run.timerHandle = setTimeout(() => {
    afterRevealPhase(run).catch((err) => console.error('Auto-quiz transition error:', err));
  }, durationMs);
}

async function afterRevealPhase(run) {
  if (activeQuizRuns.get(run.eventId) !== run) return;

  const hasNext = run.currentIndex + 1 < run.pollIds.length;
  if (!hasNext) {
    await finishQuizRun(run);
    return;
  }

  if (run.leaderboardSeconds > 0) {
    await runIntermissionLeaderboard(run);
    return;
  }

  run.currentIndex += 1;
  await runQuestionPhase(run);
}

async function runIntermissionLeaderboard(run, customDurationMs = null) {
  if (activeQuizRuns.get(run.eventId) !== run) return;

  const durationMs = customDurationMs ?? (run.leaderboardSeconds * 1000);
  run.phase = 'leaderboard';
  run.paused = false;
  run.remainingMs = null;
  run.phaseEndsAt = Date.now() + durationMs;
  activePollEndsAt.delete(run.eventId);
  activeStageLeaderboard.set(run.eventId, true);

  io.to(run.joinCode).emit('quiz:leaderboard', await getLeaderboard(run.eventId, 10));
  io.to(run.joinCode).emit('stage:leaderboard', { show: true });
  io.to(run.joinCode).emit('quiz:autoState', getAutoStateSnapshot(run.eventId));

  run.timerHandle = setTimeout(() => {
    if (activeQuizRuns.get(run.eventId) !== run) return;
    run.currentIndex += 1;
    runQuestionPhase(run).catch((err) => console.error('Auto-quiz next question error:', err));
  }, durationMs);
}

async function finishQuizRun(run) {
  const { eventId, joinCode } = run;
  stopQuizRun(eventId, joinCode, false, 'finished');
  activeStageLeaderboard.set(eventId, true);

  io.to(joinCode).emit('quiz:leaderboard', await getLeaderboard(eventId, 10));
  io.to(joinCode).emit('stage:leaderboard', { show: true });
  io.to(joinCode).emit('quiz:autoState', getAutoStateSnapshot(eventId, 'finished'));
}

// ============================================================================
// Health & Public Config
// ============================================================================

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'StagePulse', copyright: 'Aayam Design and Solutions', version: '4.1.0', timestamp: new Date().toISOString() });
});

app.get('/api/auth/config', (_req, res) => {
  res.json({
    googleClientId,
    razorpayEnabled: isRazorpayConfigured(),
    aiEnabled: isAiConfigured(),
    plans: getPublicCatalog()
  });
});

// ============================================================================
// Host Auth Routes (Email/Password + Google OAuth2 Sign-Up/Sign-In)
// ============================================================================

app.post('/api/auth/register', authLimiter, async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const name = String(req.body?.name || '').trim();
  const password = String(req.body?.password || '');
  const signupIp = getRequestIp(req);

  if (!name) return res.status(400).json({ error: 'Full Name is required' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'Enter a valid email address' });
  }
  if (password.length < 8) {
    return res.status(400).json({
      error: `Password must be at least 8 characters (received ${password.length})`
    });
  }

  try {
    const ipRes = await db.execute({
      sql: `SELECT COUNT(*) AS cnt FROM hosts WHERE signup_ip = ? AND created_at >= datetime('now', '-1 day')`,
      args: [signupIp]
    });
    if (Number(ipRes.rows[0]?.cnt || 0) >= 3) {
      return res.status(429).json({
        error: 'Account creation limit reached for this network today. Sign in to your existing account or try tomorrow.'
      });
    }

    const id = crypto.randomUUID();
    const passwordHash = await bcrypt.hash(password, 10);

    await db.execute({
      sql: 'INSERT INTO hosts (id, email, name, password_hash, signup_ip) VALUES (?, ?, ?, ?, ?)',
      args: [id, email, name, passwordHash, signupIp]
    });

    await db.execute({
      sql: 'UPDATE event_cohosts SET host_id = ? WHERE LOWER(email) = LOWER(?)',
      args: [id, email]
    });

    const ent = await getHostEntitlement(id);
    const host = { id, email, name };
    res.status(201).json({
      token: signHostToken(host),
      host: ent.host,
      entitlement: {
        tier: ent.tier,
        plan: ent.plan,
        expiresAt: ent.expiresAt,
        isExpired: ent.isExpired,
        isOwnerOverride: ent.isOwnerOverride
      }
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      return res.status(409).json({ error: 'Email already registered' });
    }
    console.error('Register error:', err);
    res.status(500).json({ error: 'Registration failed' });
  }
});

app.post('/api/auth/login', authLimiter, async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');

  const resDb = await db.execute({
    sql: 'SELECT id, email, name, password_hash, is_suspended FROM hosts WHERE email = ?',
    args: [email]
  });
  const row = resDb.rows[0];
  if (!row) return res.status(401).json({ error: 'Invalid credentials' });
  if (Number(row.is_suspended)) {
    return res.status(403).json({ error: 'Account suspended. Contact support.' });
  }
  if (!row.password_hash || String(row.password_hash) === 'GOOGLE_OAUTH_ONLY') {
    return res.status(400).json({ error: 'This account uses Google Sign-In. Click Continue with Google.' });
  }

  const valid = await bcrypt.compare(password, String(row.password_hash));
  if (!valid) return res.status(401).json({ error: 'Invalid credentials' });

  const ent = await getHostEntitlement(String(row.id));
  const host = { id: String(row.id), email: String(row.email), name: String(row.name) };
  res.json({
    token: signHostToken(host),
    host: ent.host,
    entitlement: {
      tier: ent.tier,
      plan: ent.plan,
      expiresAt: ent.expiresAt,
      isExpired: ent.isExpired,
      isOwnerOverride: ent.isOwnerOverride
    }
  });
});

app.post('/api/auth/google', authLimiter, async (req, res) => {
  if (!googleOAuthClient) {
    return res.status(501).json({ error: 'Google Sign-In is not configured on the server yet (missing GOOGLE_CLIENT_ID).' });
  }
  const credential = String(req.body?.credential || '').trim();
  if (!credential) {
    return res.status(400).json({ error: 'Missing Google ID token.' });
  }

  try {
    const ticket = await googleOAuthClient.verifyIdToken({
      idToken: credential,
      audience: googleClientId
    });
    const payload = ticket.getPayload();
    if (!payload || !payload.email || !payload.email_verified) {
      return res.status(401).json({ error: 'Google account email is not verified.' });
    }

    const email = String(payload.email).toLowerCase();
    const googleSub = String(payload.sub);
    const name = String(payload.name || email.split('@')[0]);
    const avatarUrl = payload.picture ? String(payload.picture) : null;
    const signupIp = getRequestIp(req);

    const existingRes = await db.execute({
      sql: 'SELECT id, email, name, is_suspended FROM hosts WHERE google_sub = ? OR LOWER(email) = LOWER(?) LIMIT 1',
      args: [googleSub, email]
    });

    let hostId;
    if (existingRes.rows[0]) {
      const existing = existingRes.rows[0];
      if (Number(existing.is_suspended)) {
        return res.status(403).json({ error: 'Account suspended. Contact support.' });
      }
      hostId = String(existing.id);
      await db.execute({
        sql: 'UPDATE hosts SET google_sub = COALESCE(google_sub, ?), avatar_url = COALESCE(?, avatar_url) WHERE id = ?',
        args: [googleSub, avatarUrl, hostId]
      });
    } else {
      const ipRes = await db.execute({
        sql: `SELECT COUNT(*) AS cnt FROM hosts WHERE signup_ip = ? AND created_at >= datetime('now', '-1 day')`,
        args: [signupIp]
      });
      if (Number(ipRes.rows[0]?.cnt || 0) >= 5) {
        return res.status(429).json({ error: 'Too many new accounts created from this network today.' });
      }

      hostId = crypto.randomUUID();
      await db.execute({
        sql: 'INSERT INTO hosts (id, email, name, password_hash, google_sub, avatar_url, signup_ip) VALUES (?, ?, ?, ?, ?, ?, ?)',
        args: [hostId, email, name, 'GOOGLE_OAUTH_ONLY', googleSub, avatarUrl, signupIp]
      });
    }

    await db.execute({
      sql: 'UPDATE event_cohosts SET host_id = ? WHERE LOWER(email) = LOWER(?)',
      args: [hostId, email]
    });

    const ent = await getHostEntitlement(hostId);
    res.json({
      token: signHostToken(ent.host),
      host: ent.host,
      entitlement: {
        tier: ent.tier,
        plan: ent.plan,
        expiresAt: ent.expiresAt,
        isExpired: ent.isExpired,
        isOwnerOverride: ent.isOwnerOverride
      }
    });
  } catch (err) {
    console.error('[v4.1.0] Google auth error:', err);
    const isDbError = String(err?.code || '').includes('SQLITE') || String(err?.message || '').includes('SQLITE');
    res.status(isDbError ? 500 : 401).json({
      error: isDbError ? `Database error: ${err.message}` : 'Google Sign-In verification failed.'
    });
  }
});

app.get('/api/auth/me', requireHost, async (req, res) => {
  const ent = await getHostEntitlement(req.hostUser.sub);
  if (!ent) return res.status(401).json({ error: 'Host account not found' });
  if (ent.isSuspended) return res.status(403).json({ error: 'Account suspended' });

  res.json({
    host: ent.host,
    entitlement: {
      tier: ent.tier,
      plan: ent.plan,
      expiresAt: ent.expiresAt,
      isExpired: ent.isExpired,
      isOwnerOverride: ent.isOwnerOverride
    },
    razorpayEnabled: isRazorpayConfigured(),
    plans: getPublicCatalog()
  });
});

// ============================================================================
// Billing, Razorpay Checkout & Single-Use License Key Routes
// ============================================================================

app.post('/api/billing/create-order', requireHost, billingLimiter, async (req, res) => {
  const planCode = String(req.body?.planCode || '').trim();
  try {
    const order = await createRazorpayOrder(req.hostUser.sub, planCode);
    res.status(201).json(order);
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message || 'Could not create order' });
  }
});

app.post('/api/billing/verify-payment', requireHost, billingLimiter, async (req, res) => {
  try {
    const result = await verifyClientCheckoutPayment(req.hostUser.sub, {
      orderId: String(req.body?.orderId || ''),
      razorpayPaymentId: String(req.body?.razorpayPaymentId || ''),
      razorpaySignature: String(req.body?.razorpaySignature || '')
    });
    const ent = await getHostEntitlement(req.hostUser.sub);
    res.json({
      verified: true,
      result,
      entitlement: {
        tier: ent.tier,
        plan: ent.plan,
        expiresAt: ent.expiresAt,
        isExpired: ent.isExpired,
        isOwnerOverride: ent.isOwnerOverride
      }
    });
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message || 'Payment verification failed' });
  }
});

app.post('/api/billing/redeem', requireHost, billingLimiter, async (req, res) => {
  try {
    const grant = await redeemLicenseKey(req.hostUser.sub, req.body?.code);
    const ent = await getHostEntitlement(req.hostUser.sub);
    res.json({
      redeemed: true,
      grant,
      entitlement: {
        tier: ent.tier,
        plan: ent.plan,
        expiresAt: ent.expiresAt,
        isExpired: ent.isExpired,
        isOwnerOverride: ent.isOwnerOverride
      }
    });
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message || 'License key redemption failed' });
  }
});

app.post('/api/admin/licenses', requireAdmin, async (req, res) => {
  try {
    const created = await generateLicenseKey(
      String(req.body?.planCode || 'event_pass'),
      req.body?.durationDays ? Number(req.body.durationDays) : null,
      String(req.body?.note || '')
    );
    res.status(201).json(created);
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

app.post('/api/admin/hosts/plan', requireAdmin, async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const planCode = String(req.body?.planCode || '').trim();
  const days = req.body?.durationDays ? Number(req.body.durationDays) : null;
  const hostRes = await db.execute({ sql: 'SELECT id FROM hosts WHERE LOWER(email) = ?', args: [email] });
  if (!hostRes.rows[0]) return res.status(404).json({ error: 'Host not found' });
  const hostId = String(hostRes.rows[0].id);

  if (planCode === 'free') {
    await db.execute({ sql: "UPDATE hosts SET plan_tier = 'free', plan_expires_at = NULL WHERE id = ?", args: [hostId] });
    return res.json({ updated: email, planCode: 'free' });
  }
  const grant = await grantPlanToHost(hostId, planCode, days);
  res.json({ updated: email, ...grant });
});

app.post('/api/admin/hosts/suspend', requireAdmin, async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const suspended = req.body?.suspended !== false ? 1 : 0;
  const result = await db.execute({
    sql: 'UPDATE hosts SET is_suspended = ? WHERE LOWER(email) = ?',
    args: [suspended, email]
  });
  if (result.rowsAffected === 0) return res.status(404).json({ error: 'Host not found' });
  res.json({ email, suspended: Boolean(suspended) });
});

// ============================================================================
// Event, Branding, Co-Host, Poll, Analytics & Export Routes
// ============================================================================

app.get('/api/events', requireHost, async (req, res) => {
  const [ownedRes, coRes] = await db.batch([
    {
      sql: 'SELECT * FROM events WHERE host_id = ? ORDER BY created_at DESC',
      args: [req.hostUser.sub]
    },
    {
      sql: `SELECT e.* FROM events e
            INNER JOIN event_cohosts c ON c.event_id = e.id
            WHERE c.host_id = ? OR LOWER(c.email) = LOWER(?)
            ORDER BY e.created_at DESC`,
      args: [req.hostUser.sub, String(req.hostUser.email || '')]
    }
  ], 'read');

  const seen = new Set();
  const list = [];
  for (const r of ownedRes.rows) {
    const ev = mapEvent(r);
    seen.add(ev._id);
    list.push({ ...ev, accessRole: 'owner', liveParticipants: getLiveParticipantCount(ev._id) });
  }
  for (const r of coRes.rows) {
    const ev = mapEvent(r);
    if (seen.has(ev._id)) continue;
    list.push({ ...ev, accessRole: 'cohost', liveParticipants: getLiveParticipantCount(ev._id) });
  }
  res.json(list);
});

app.post('/api/events', requireHost, async (req, res) => {
  const ent = await getHostEntitlement(req.hostUser.sub);
  if (!ent || ent.isSuspended) return res.status(403).json({ error: 'Account inactive or suspended.' });

  const title = String(req.body?.title || '').trim();
  if (!title) return res.status(400).json({ error: 'Title is required' });

  const moderationEnabled = Boolean(req.body?.moderationEnabled);
  const passcode = String(req.body?.passcode || '').trim();

  if (moderationEnabled && !ent.plan.features.moderation) {
    return res.status(402).json({
      code: 'PLAN_UPGRADE_REQUIRED',
      feature: 'moderation',
      error: 'Q&A Pre-Moderation requires an Event Pass or Trainer plan. Upgrade in Billing or disable moderation for Free.'
    });
  }
  if (passcode && !ent.plan.features.passcodeLock) {
    return res.status(402).json({
      code: 'PLAN_UPGRADE_REQUIRED',
      feature: 'passcodeLock',
      error: 'Room Passcode protection requires an Event Pass or Trainer plan.'
    });
  }

  const countRes = await db.execute({
    sql: `SELECT COUNT(*) AS cnt FROM events WHERE host_id = ? AND status = 'live'`,
    args: [req.hostUser.sub]
  });
  const activeCount = Number(countRes.rows[0]?.cnt || 0);
  if (activeCount >= ent.plan.maxActiveEvents) {
    return res.status(402).json({
      code: 'PLAN_LIMIT_REACHED',
      error: `Your ${ent.plan.label} plan allows up to ${ent.plan.maxActiveEvents} active room(s). End an older room or upgrade your plan.`
    });
  }

  const id = crypto.randomUUID();
  const joinCode = generateCode();
  const passcodeHash = passcode ? hashPasscode(passcode) : null;

  await db.execute({
    sql: `INSERT INTO events (id, title, join_code, host_id, moderation_enabled, passcode_hash, has_passcode)
          VALUES (?, ?, ?, ?, ?, ?, ?)`,
    args: [id, title.slice(0, 120), joinCode, req.hostUser.sub, moderationEnabled ? 1 : 0, passcodeHash, passcode ? 1 : 0]
  });

  const row = await getEventByCode(joinCode);
  res.status(201).json({ ...mapEvent(row), accessRole: 'owner', liveParticipants: 0 });
});

app.patch('/api/events/:code/settings', requireHost, async (req, res) => {
  const eventRow = await getEventByCode(req.params.code);
  if (!eventRow) return res.status(404).json({ error: 'Room not found' });

  const access = await canManageEvent(eventRow, req.hostUser);
  if (!access.allowed) return res.status(403).json({ error: 'Host privileges required' });

  const ownerEnt = await getHostEntitlement(String(eventRow.host_id));
  if (!ownerEnt) return res.status(403).json({ error: 'Event owner not found' });

  const updates = [];
  const args = [];

  if (typeof req.body?.moderationEnabled === 'boolean') {
    if (req.body.moderationEnabled && !ownerEnt.plan.features.moderation) {
      return res.status(402).json({ code: 'PLAN_UPGRADE_REQUIRED', error: 'Q&A Moderation requires a paid plan.' });
    }
    updates.push('moderation_enabled = ?');
    args.push(req.body.moderationEnabled ? 1 : 0);
  }

  if (typeof req.body?.isLocked === 'boolean') {
    if (req.body.isLocked && !ownerEnt.plan.features.passcodeLock) {
      return res.status(402).json({ code: 'PLAN_UPGRADE_REQUIRED', error: 'Room Lock requires a paid plan.' });
    }
    updates.push('is_locked = ?');
    args.push(req.body.isLocked ? 1 : 0);
  }

  if (req.body?.passcode !== undefined) {
    const rawPass = String(req.body.passcode || '').trim();
    if (rawPass && !ownerEnt.plan.features.passcodeLock) {
      return res.status(402).json({ code: 'PLAN_UPGRADE_REQUIRED', error: 'Room Passcode requires a paid plan.' });
    }
    updates.push('passcode_hash = ?', 'has_passcode = ?');
    args.push(rawPass ? hashPasscode(rawPass) : null, rawPass ? 1 : 0);
  }

  if (typeof req.body?.allowAnonymousQa === 'boolean') {
    updates.push('allow_anonymous_qa = ?');
    args.push(req.body.allowAnonymousQa ? 1 : 0);
  }

  if (typeof req.body?.profanityFilter === 'boolean') {
    updates.push('profanity_filter = ?');
    args.push(req.body.profanityFilter ? 1 : 0);
  }

  if (typeof req.body?.reactionsEnabled === 'boolean') {
    updates.push('reactions_enabled = ?');
    args.push(req.body.reactionsEnabled ? 1 : 0);
  }

  if (req.body?.brandColor !== undefined || req.body?.brandLogoUrl !== undefined || req.body?.themeMode !== undefined || req.body?.welcomeMessage !== undefined) {
    if (!ownerEnt.plan.features.branding) {
      return res.status(402).json({ code: 'PLAN_UPGRADE_REQUIRED', error: 'Custom Event Branding requires an Event Pass or Trainer plan.' });
    }
    if (req.body.brandColor !== undefined) {
      if (!isValidHexColor(req.body.brandColor)) {
        return res.status(400).json({ error: 'Brand color must be a valid hex code like #0284c7.' });
      }
      updates.push('brand_color = ?');
      args.push(String(req.body.brandColor).trim());
    }
    if (req.body.brandLogoUrl !== undefined) {
      if (!isSafeLogoUrl(req.body.brandLogoUrl)) {
        return res.status(400).json({ error: 'Logo URL must start with https:// (or leave blank).' });
      }
      updates.push('brand_logo_url = ?');
      args.push(String(req.body.brandLogoUrl).trim() || null);
    }
    if (req.body.themeMode !== undefined) {
      updates.push('theme_mode = ?');
      args.push(req.body.themeMode === 'dark' ? 'dark' : 'light');
    }
    if (req.body.welcomeMessage !== undefined) {
      updates.push('welcome_message = ?');
      args.push(String(req.body.welcomeMessage || '').trim().slice(0, 180) || null);
    }
  }

  if (req.body?.status === 'ended' || req.body?.status === 'live') {
    updates.push('status = ?');
    args.push(req.body.status);
  }

  if (updates.length) {
    args.push(String(eventRow.id));
    await db.execute({
      sql: `UPDATE events SET ${updates.join(', ')} WHERE id = ?`,
      args
    });
  }

  const fresh = mapEvent(await getEventByCode(req.params.code));
  io.to(fresh.joinCode).emit('event:settings', fresh);
  res.json(fresh);
});

app.get('/api/events/:code/cohosts', requireHost, async (req, res) => {
  const eventRow = await getEventByCode(req.params.code);
  if (!eventRow) return res.status(404).json({ error: 'Room not found' });
  const access = await canManageEvent(eventRow, req.hostUser);
  if (!access.allowed) return res.status(403).json({ error: 'Forbidden' });

  const coRes = await db.execute({
    sql: 'SELECT id, email, created_at FROM event_cohosts WHERE event_id = ? ORDER BY created_at ASC',
    args: [String(eventRow.id)]
  });
  res.json(coRes.rows.map((r) => ({ id: String(r.id), email: String(r.email), createdAt: String(r.created_at) })));
});

app.post('/api/events/:code/cohosts', requireHost, async (req, res) => {
  const eventRow = await getEventByCode(req.params.code);
  if (!eventRow) return res.status(404).json({ error: 'Room not found' });
  if (String(eventRow.host_id) !== String(req.hostUser.sub)) {
    return res.status(403).json({ error: 'Only the primary event owner can invite co-hosts.' });
  }

  const ownerEnt = await getHostEntitlement(String(eventRow.host_id));
  if (!ownerEnt?.plan.features.coHosts) {
    return res.status(402).json({ code: 'PLAN_UPGRADE_REQUIRED', error: 'Co-Host moderators require an Event Pass or Trainer plan.' });
  }

  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'Enter a valid co-host email address.' });
  }

  const curCountRes = await db.execute({
    sql: 'SELECT COUNT(*) AS cnt FROM event_cohosts WHERE event_id = ?',
    args: [String(eventRow.id)]
  });
  if (Number(curCountRes.rows[0]?.cnt || 0) >= ownerEnt.plan.maxCoHosts) {
    return res.status(402).json({
      code: 'PLAN_LIMIT_REACHED',
      error: `Your ${ownerEnt.plan.label} plan allows up to ${ownerEnt.plan.maxCoHosts} co-host(s) per event.`
    });
  }

  const hostLookup = await db.execute({ sql: 'SELECT id FROM hosts WHERE LOWER(email) = ?', args: [email] });
  const coHostId = hostLookup.rows[0] ? String(hostLookup.rows[0].id) : null;
  const id = crypto.randomUUID();

  try {
    await db.execute({
      sql: 'INSERT INTO event_cohosts (id, event_id, email, host_id) VALUES (?, ?, ?, ?)',
      args: [id, String(eventRow.id), email, coHostId]
    });
    res.status(201).json({ id, email });
  } catch (err) {
    if (isUniqueViolation(err)) return res.status(409).json({ error: 'That co-host is already invited.' });
    throw err;
  }
});

app.delete('/api/events/:code/cohosts/:cohostId', requireHost, async (req, res) => {
  const eventRow = await getEventByCode(req.params.code);
  if (!eventRow) return res.status(404).json({ error: 'Room not found' });
  if (String(eventRow.host_id) !== String(req.hostUser.sub)) {
    return res.status(403).json({ error: 'Only the primary event owner can remove co-hosts.' });
  }
  await db.execute({
    sql: 'DELETE FROM event_cohosts WHERE id = ? AND event_id = ?',
    args: [req.params.cohostId, String(eventRow.id)]
  });
  res.json({ deleted: req.params.cohostId });
});

app.get('/api/events/:code', optionalHost, async (req, res) => {
  const eventRow = await getEventByCode(req.params.code);
  if (!eventRow) return res.status(404).json({ error: 'Room not found' });

  const access = await canManageEvent(eventRow, req.hostUser);
  const isVerifiedManager = access.allowed;
  const ownerEnt = await getHostEntitlement(String(eventRow.host_id));
  const maxParticipants = ownerEnt?.plan.maxParticipants || 50;

  if (!isVerifiedManager && Number(eventRow.has_passcode)) {
    const providedPass = String(req.query?.passcode || req.headers['x-room-passcode'] || '').trim();
    if (!verifyPasscode(providedPass, eventRow.passcode_hash)) {
      return res.status(403).json({
        code: 'PASSCODE_REQUIRED',
        eventTitle: String(eventRow.title),
        error: providedPass ? 'Incorrect room passcode.' : 'This room requires a passcode to join.'
      });
    }
  }

  const clientId = String(req.query?.clientId || '').trim();
  if (!isVerifiedManager && Number(eventRow.is_locked)) {
    let alreadyJoined = false;
    if (clientId) {
      const seen = await db.execute({
        sql: 'SELECT 1 FROM event_participants WHERE event_id = ? AND client_id = ?',
        args: [String(eventRow.id), clientId]
      });
      alreadyJoined = seen.rows.length > 0;
    }
    if (!alreadyJoined) {
      return res.status(423).json({
        code: 'ROOM_LOCKED',
        error: 'This room is locked by the host and is not accepting new participants.'
      });
    }
  }

  if (!isVerifiedManager && clientId) {
    const liveMap = roomParticipantSockets.get(String(eventRow.id));
    const alreadyLive = Boolean(liveMap && liveMap.has(clientId));
    const liveCount = getLiveParticipantCount(String(eventRow.id));
    if (!alreadyLive && liveCount >= maxParticipants) {
      return res.status(403).json({
        code: 'ROOM_FULL',
        maxParticipants,
        error: `This session has reached its plan capacity (${maxParticipants} live participants). Ask the host to upgrade.`
      });
    }
    await db.execute({
      sql: `INSERT INTO event_participants (event_id, client_id, first_seen_at, last_seen_at)
            VALUES (?, ?, datetime('now'), datetime('now'))
            ON CONFLICT(event_id, client_id) DO UPDATE SET last_seen_at = datetime('now')`,
      args: [String(eventRow.id), clientId]
    });
  }

  const statusClause = isVerifiedManager
    ? `q.status != 'archived'`
    : `q.status IN ('approved', 'answered')`;

  const [qRes, pRes, optRes, lbRes, statsRes] = await db.batch([
    {
      sql: `SELECT q.*, GROUP_CONCAT(u.client_id) AS upvoted_by
            FROM questions q
            LEFT JOIN question_upvotes u ON u.question_id = q.id
            WHERE q.event_id = ? AND ${statusClause}
            GROUP BY q.id
            ORDER BY q.is_highlighted DESC, q.upvotes DESC, q.created_at DESC`,
      args: [eventRow.id]
    },
    { sql: 'SELECT * FROM polls WHERE event_id = ? ORDER BY created_at ASC', args: [eventRow.id] },
    {
      sql: `SELECT o.* FROM poll_options o
            INNER JOIN polls p ON p.id = o.poll_id
            WHERE p.event_id = ?
            ORDER BY o.sort_order ASC`,
      args: [eventRow.id]
    },
    {
      sql: `SELECT display_name, score, correct_count
            FROM quiz_scores
            WHERE event_id = ?
            ORDER BY score DESC
            LIMIT 20`,
      args: [eventRow.id]
    },
    {
      sql: `SELECT
              (SELECT COUNT(*) FROM event_participants WHERE event_id = ?) AS unique_participants,
              (SELECT COUNT(*) FROM votes WHERE event_id = ?) AS total_votes,
              (SELECT COUNT(*) FROM questions WHERE event_id = ?) AS total_questions`,
      args: [eventRow.id, eventRow.id, eventRow.id]
    }
  ], 'read');

  const optionsByPoll = new Map();
  for (const opt of optRes.rows) {
    const list = optionsByPoll.get(opt.poll_id) || [];
    list.push(opt);
    optionsByPoll.set(opt.poll_id, list);
  }

  const polls = pRes.rows.map((p) => mapPoll(p, optionsByPoll.get(p.id) || []));
  const activePoll = polls.find((p) => p._id === eventRow.active_poll_id) || null;
  const activeCloud = activePoll && (activePoll.type === 'word_cloud' || activePoll.type === 'open_text')
    ? await buildWordCloud(activePoll._id)
    : [];
  const activeRating = activePoll && (activePoll.type === 'rating' || activePoll.type === 'scale')
    ? await buildRatingSummary(activePoll._id)
    : null;
  const activeRanking = activePoll && activePoll.type === 'ranking'
    ? await buildRankingSummary(activePoll)
    : null;
  const activeEndsAt = activePoll && activePoll.status === 'active'
    ? (activePollEndsAt.get(eventRow.id) || null)
    : null;

  const statRow = statsRes.rows[0] || {};

  res.json({
    event: mapEvent(eventRow),
    isOwner: isVerifiedManager,
    accessRole: access.role,
    ownerPlan: ownerEnt ? { tier: ownerEnt.tier, label: ownerEnt.plan.label, maxParticipants, features: ownerEnt.plan.features, maxPollsPerEvent: ownerEnt.plan.maxPollsPerEvent, aiGenerationsPerDay: ownerEnt.plan.aiGenerationsPerDay, maxAiQuestionsPerCall: ownerEnt.plan.maxAiQuestionsPerCall } : null,
    aiStatus: isVerifiedManager && ownerEnt ? await (async () => {
      const usedToday = await getHostAiUsageToday(req.hostUser.sub);
      const dailyLimit = ownerEnt.plan.aiGenerationsPerDay || 2;
      return {
        enabled: isAiConfigured(),
        providers: getConfiguredProviders(),
        usedToday,
        dailyLimit,
        remainingToday: Math.max(0, dailyLimit - usedToday),
        maxQuestionsPerCall: ownerEnt.plan.maxAiQuestionsPerCall || 3
      };
    })() : null,
    liveParticipants: getLiveParticipantCount(String(eventRow.id)),
    analytics: {
      uniqueParticipants: Number(statRow.unique_participants || 0),
      totalVotes: Number(statRow.total_votes || 0),
      totalQuestions: Number(statRow.total_questions || 0)
    },
    questions: qRes.rows.map(mapQuestion),
    polls,
    activeCloud,
    activeRating,
    activeRanking,
    activeEndsAt,
    stageLeaderboard: Boolean(activeStageLeaderboard.get(eventRow.id)),
    quizAutoState: getAutoStateSnapshot(eventRow.id),
    leaderboard: lbRes.rows.map((r) => ({
      displayName: String(r.display_name),
      score: Number(r.score),
      correctCount: Number(r.correct_count)
    }))
  });
});

app.post('/api/events/:code/polls', requireHost, async (req, res) => {
  const eventRow = await getEventByCode(req.params.code);
  if (!eventRow) return res.status(404).json({ error: 'Room not found' });
  const access = await canManageEvent(eventRow, req.hostUser);
  if (!access.allowed) {
    return res.status(403).json({ error: 'Only the event host or co-host can create polls' });
  }

  const ownerEnt = await getHostEntitlement(String(eventRow.host_id));
  const pollType = String(req.body?.type || 'multiple_choice');
  const source = String(req.body?.source || 'manual');

  if (source === 'csv' && !ownerEnt?.plan.features.csvImport) {
    return res.status(402).json({
      code: 'PLAN_UPGRADE_REQUIRED',
      error: 'Bulk CSV Quiz Import requires an Event Pass or Trainer plan.'
    });
  }

  if (['ranking', 'scale'].includes(pollType) && !ownerEnt?.plan.features.advancedPollTypes) {
    return res.status(402).json({
      code: 'PLAN_UPGRADE_REQUIRED',
      error: 'Ranking and 1–10 Scale polls require an Event Pass or Trainer plan.'
    });
  }

  const countRes = await db.execute({
    sql: 'SELECT COUNT(*) AS cnt FROM polls WHERE event_id = ?',
    args: [eventRow.id]
  });
  const currentPolls = Number(countRes.rows[0]?.cnt || 0);
  const maxPolls = ownerEnt?.plan.maxPollsPerEvent || 3;
  if (currentPolls >= maxPolls) {
    return res.status(402).json({
      code: 'PLAN_LIMIT_REACHED',
      error: `Your ${ownerEnt.plan.label} plan allows up to ${maxPolls} polls/quiz questions per room. Upgrade to add more.`
    });
  }

  const pollId = crypto.randomUUID();
  const options = Array.isArray(req.body?.options) ? req.body.options : [];

  await db.batch([
    {
      sql: `INSERT INTO polls (id, event_id, type, question, allow_multiple, timer_seconds, show_results, survey_group_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        pollId,
        eventRow.id,
        pollType,
        String(req.body.question || '').trim().slice(0, 300),
        req.body.allowMultiple ? 1 : 0,
        Number(req.body.timerSeconds || 0),
        req.body.showResults === false ? 0 : 1,
        req.body.surveyGroupId || null
      ]
    },
    ...options.map((opt, idx) => ({
      sql: `INSERT INTO poll_options (id, poll_id, text, is_correct, votes, sort_order)
            VALUES (?, ?, ?, ?, 0, ?)`,
      args: [crypto.randomUUID(), pollId, String(opt.text || '').trim().slice(0, 200), opt.isCorrect ? 1 : 0, idx]
    }))
  ], 'write');

  const poll = await getPollWithOptions(pollId);
  io.to(`host:${eventRow.join_code}`).emit('poll:created', poll);
  res.status(201).json(poll);
});

app.delete('/api/events/:code/polls/:pollId', requireHost, async (req, res) => {
  const eventRow = await getEventByCode(req.params.code);
  if (!eventRow) return res.status(404).json({ error: 'Room not found' });
  const access = await canManageEvent(eventRow, req.hostUser);
  if (!access.allowed) {
    return res.status(403).json({ error: 'Only the event host or co-host can delete questions' });
  }

  const { pollId } = req.params;
  if (eventRow.active_poll_id === pollId) {
    clearEventTimer(eventRow.id);
    stopQuizRun(eventRow.id, eventRow.join_code, true, 'idle');
  }

  await db.batch([
    { sql: 'DELETE FROM votes WHERE poll_id = ?', args: [pollId] },
    { sql: 'DELETE FROM poll_options WHERE poll_id = ?', args: [pollId] },
    { sql: 'DELETE FROM polls WHERE id = ? AND event_id = ?', args: [pollId, eventRow.id] },
    { sql: 'UPDATE events SET active_poll_id = NULL WHERE id = ? AND active_poll_id = ?', args: [eventRow.id, pollId] }
  ], 'write');

  io.to(eventRow.join_code).emit('poll:deleted', { pollId });
  res.json({ deleted: pollId });
});

app.post('/api/events/:code/quiz/ai-generate', requireHost, aiLimiter, async (req, res) => {
  const eventRow = await getEventByCode(req.params.code);
  if (!eventRow) return res.status(404).json({ error: 'Room not found' });

  const access = await canManageEvent(eventRow, req.hostUser);
  if (!access.allowed) {
    return res.status(403).json({ error: 'Only the event host or co-host can generate AI questions.' });
  }

  const ownerEnt = await getHostEntitlement(String(eventRow.host_id));
  if (!ownerEnt || ownerEnt.isSuspended) {
    return res.status(403).json({ error: 'Account inactive or suspended.' });
  }

  const dailyLimit = ownerEnt.plan.aiGenerationsPerDay || 2;
  const maxPerCall = ownerEnt.plan.maxAiQuestionsPerCall || 3;
  const usedToday = await getHostAiUsageToday(req.hostUser.sub);

  if (usedToday >= dailyLimit) {
    return res.status(402).json({
      code: 'PLAN_LIMIT_REACHED',
      error: `Daily AI generation limit reached (${usedToday}/${dailyLimit} on ${ownerEnt.plan.label}). Upgrade your plan for higher daily AI quota.`
    });
  }

  const requestedCount = Math.max(1, Math.floor(Number(req.body?.count) || Math.min(5, maxPerCall)));
  const clampedCount = Math.min(requestedCount, maxPerCall);

  try {
    const result = await generateQuizWithAi({
      area: req.body?.area,
      difficulty: req.body?.difficulty,
      audienceMaturity: req.body?.audienceMaturity,
      intention: req.body?.intention,
      count: clampedCount,
      optionCount: req.body?.optionCount,
      timerSeconds: req.body?.timerSeconds,
      language: req.body?.language,
      contextNotes: req.body?.contextNotes
    });

    await db.execute({
      sql: `INSERT INTO ai_generation_logs (
              id, host_id, event_id, provider, model, area, difficulty, audience_maturity, intention, question_count
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        crypto.randomUUID(),
        req.hostUser.sub,
        String(eventRow.id),
        result.provider,
        result.model,
        result.area,
        result.difficulty,
        result.audienceMaturity,
        result.intention,
        result.questions.length
      ]
    });

    const nextUsed = usedToday + 1;
    res.json({
      provider: result.provider,
      model: result.model,
      questions: result.questions,
      aiStatus: {
        enabled: true,
        providers: getConfiguredProviders(),
        usedToday: nextUsed,
        dailyLimit,
        remainingToday: Math.max(0, dailyLimit - nextUsed),
        maxQuestionsPerCall: maxPerCall
      }
    });
  } catch (err) {
    console.error('AI quiz generation error:', err.message);
    res.status(err.statusCode || 500).json({ error: err.message || 'AI question generation failed.' });
  }
});

app.post('/api/events/:code/quiz/reset', requireHost, async (req, res) => {
  const eventRow = await getEventByCode(req.params.code);
  if (!eventRow) return res.status(404).json({ error: 'Room not found' });
  const access = await canManageEvent(eventRow, req.hostUser);
  if (!access.allowed) {
    return res.status(403).json({ error: 'Only the event host or co-host can reset scores' });
  }

  clearEventTimer(eventRow.id);
  stopQuizRun(eventRow.id, eventRow.join_code, true, 'idle');
  activeStageLeaderboard.set(eventRow.id, false);

  await db.batch([
    { sql: 'DELETE FROM quiz_scores WHERE event_id = ?', args: [eventRow.id] },
    {
      sql: `DELETE FROM votes WHERE poll_id IN (SELECT id FROM polls WHERE event_id = ? AND type = 'quiz')`,
      args: [eventRow.id]
    },
    {
      sql: `UPDATE poll_options SET votes = 0 WHERE poll_id IN (SELECT id FROM polls WHERE event_id = ? AND type = 'quiz')`,
      args: [eventRow.id]
    },
    {
      sql: `UPDATE polls SET status = 'draft', show_results = 0 WHERE event_id = ? AND type = 'quiz'`,
      args: [eventRow.id]
    },
    {
      sql: `UPDATE events SET active_poll_id = NULL
            WHERE id = ? AND active_poll_id IN (SELECT id FROM polls WHERE event_id = ? AND type = 'quiz')`,
      args: [eventRow.id, eventRow.id]
    }
  ], 'write');

  const polls = await getAllPollsForEvent(eventRow.id);
  io.to(eventRow.join_code).emit('polls:sync', { polls, clearActiveQuiz: true });
  io.to(eventRow.join_code).emit('quiz:leaderboard', []);
  io.to(eventRow.join_code).emit('stage:leaderboard', { show: false });
  res.json({ reset: true });
});

app.get('/api/events/:code/export/qa', requireHost, async (req, res) => {
  const eventRow = await getEventByCode(req.params.code);
  if (!eventRow) return res.status(404).json({ error: 'Room not found' });
  const access = await canManageEvent(eventRow, req.hostUser);
  if (!access.allowed) return res.status(403).json({ error: 'Forbidden' });

  const ownerEnt = await getHostEntitlement(String(eventRow.host_id));
  if (!ownerEnt?.plan.features.csvExport) {
    return res.status(402).json({ code: 'PLAN_UPGRADE_REQUIRED', error: 'CSV Exports require an Event Pass or Trainer plan.' });
  }

  const qRes = await db.execute({
    sql: 'SELECT author_name, status, upvotes, text, created_at FROM questions WHERE event_id = ? ORDER BY upvotes DESC',
    args: [eventRow.id]
  });

  const header = 'Author,Status,Upvotes,Question,CreatedAt\r\n';
  const body = qRes.rows.map((q) =>
    [sanitizeCsvCell(q.author_name), sanitizeCsvCell(q.status), Number(q.upvotes), sanitizeCsvCell(q.text), sanitizeCsvCell(q.created_at)].join(',')
  ).join('\r\n');

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${eventRow.join_code}-qa.csv"`);
  res.send('\uFEFF' + header + body);
});

app.get('/api/events/:code/export/polls', requireHost, async (req, res) => {
  const eventRow = await getEventByCode(req.params.code);
  if (!eventRow) return res.status(404).json({ error: 'Room not found' });
  const access = await canManageEvent(eventRow, req.hostUser);
  if (!access.allowed) return res.status(403).json({ error: 'Forbidden' });

  const ownerEnt = await getHostEntitlement(String(eventRow.host_id));
  if (!ownerEnt?.plan.features.csvExport) {
    return res.status(402).json({ code: 'PLAN_UPGRADE_REQUIRED', error: 'CSV Exports require an Event Pass or Trainer plan.' });
  }

  const polls = await getAllPollsForEvent(String(eventRow.id));
  const lines = ['PollType,Question,OptionOrMetric,VotesOrValue,IsCorrect'];

  for (const p of polls) {
    if (p.type === 'multiple_choice' || p.type === 'quiz') {
      for (const o of p.options) {
        lines.push([sanitizeCsvCell(p.type), sanitizeCsvCell(p.question), sanitizeCsvCell(o.text), o.votes, o.isCorrect ? 'Yes' : 'No'].join(','));
      }
    } else if (p.type === 'rating' || p.type === 'scale') {
      const summary = await buildRatingSummary(p._id);
      lines.push([sanitizeCsvCell(p.type), sanitizeCsvCell(p.question), sanitizeCsvCell(`Average (${summary.count} votes)`), summary.average, ''].join(','));
    } else if (p.type === 'ranking') {
      const rank = await buildRankingSummary(p);
      for (const item of rank.items) {
        lines.push([sanitizeCsvCell(p.type), sanitizeCsvCell(p.question), sanitizeCsvCell(item.text), `${item.points} pts (Avg Rank ${item.averageRank})`, ''].join(','));
      }
    } else {
      const cloud = await buildWordCloud(p._id);
      for (const w of cloud) {
        lines.push([sanitizeCsvCell(p.type), sanitizeCsvCell(p.question), sanitizeCsvCell(w.word), w.count, ''].join(','));
      }
    }
  }

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${eventRow.join_code}-polls.csv"`);
  res.send('\uFEFF' + lines.join('\r\n'));
});

app.get('/api/events/:code/export/scorecard', requireHost, async (req, res) => {
  const eventRow = await getEventByCode(req.params.code);
  if (!eventRow) return res.status(404).json({ error: 'Room not found' });
  const access = await canManageEvent(eventRow, req.hostUser);
  if (!access.allowed) return res.status(403).json({ error: 'Forbidden' });

  const ownerEnt = await getHostEntitlement(String(eventRow.host_id));
  if (!ownerEnt?.plan.features.csvExport) {
    return res.status(402).json({ code: 'PLAN_UPGRADE_REQUIRED', error: 'Scorecard CSV Export requires an Event Pass or Trainer plan.' });
  }

  const [countRes, scoreRes] = await db.batch([
    {
      sql: `SELECT COUNT(*) AS total_questions FROM polls WHERE event_id = ? AND type = 'quiz'`,
      args: [eventRow.id]
    },
    {
      sql: `SELECT
              qs.display_name,
              qs.score,
              qs.correct_count,
              (
                SELECT COUNT(*)
                FROM votes v
                INNER JOIN polls p ON p.id = v.poll_id
                WHERE v.event_id = qs.event_id
                  AND v.client_id = qs.client_id
                  AND p.type = 'quiz'
              ) AS questions_attempted
            FROM quiz_scores qs
            WHERE qs.event_id = ?
            ORDER BY qs.score DESC, qs.correct_count DESC, qs.display_name ASC`,
      args: [eventRow.id]
    }
  ], 'read');

  const totalQuestions = Number(countRes.rows[0]?.total_questions || 0);
  const header = 'Rank,Participant Name,Score,Correct Answers,Questions Attempted,Total Quiz Questions,Accuracy (%)\r\n';
  const body = scoreRes.rows.map((row, idx) => {
    const score = Number(row.score || 0);
    const correct = Number(row.correct_count || 0);
    const attempted = Number(row.questions_attempted || 0);
    const accuracy = totalQuestions > 0 ? ((correct / totalQuestions) * 100).toFixed(1) : '0.0';
    return [
      idx + 1,
      sanitizeCsvCell(row.display_name),
      score,
      correct,
      attempted,
      totalQuestions,
      accuracy
    ].join(',');
  }).join('\r\n');

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${eventRow.join_code}-scorecard.csv"`);
  res.send('\uFEFF' + header + body);
});

// ============================================================================
// Socket.IO Auth & Real-Time Handlers
// ============================================================================

io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) {
    socket.data.host = null;
    return next();
  }
  try {
    socket.data.host = verifyHostToken(token);
    return next();
  } catch {
    return next(new Error('AUTH_INVALID_TOKEN'));
  }
});

async function assertHostCanManage(socket, joinCode) {
  const eventRow = await getEventByCode(joinCode);
  if (!eventRow) return null;
  const access = await canManageEvent(eventRow, socket.data.host);
  if (!access.allowed) {
    socket.emit('auth:error', { message: 'Host or Co-Host privileges required for this room.' });
    return null;
  }
  return eventRow;
}

io.on('connection', (socket) => {
  socket.on('room:join', async ({ joinCode, role, clientId, passcode }) => {
    const eventRow = await getEventByCode(joinCode);
    if (!eventRow) return;

    const eventId = String(eventRow.id);
    const code = String(eventRow.join_code);

    if (role === 'host') {
      const access = await canManageEvent(eventRow, socket.data.host);
      if (access.allowed) {
        socket.join(code);
        socket.join(`host:${code}`);
        socket.emit('room:occupancy', { count: getLiveParticipantCount(eventId) });
      } else {
        socket.emit('auth:error', { message: 'Host channel denied: invalid credentials.' });
      }
      return;
    }

    const access = await canManageEvent(eventRow, socket.data.host);
    if (!access.allowed) {
      if (Number(eventRow.has_passcode) && !verifyPasscode(passcode, eventRow.passcode_hash)) {
        socket.emit('room:error', { code: 'PASSCODE_REQUIRED', message: 'Valid room passcode required.' });
        return;
      }

      if (role !== 'present') {
        const ownerEnt = await getHostEntitlement(String(eventRow.host_id));
        const cap = ownerEnt?.plan.maxParticipants || 50;
        const cid = String(clientId || socket.id);
        const liveMap = roomParticipantSockets.get(eventId);
        const alreadyIn = Boolean(liveMap && liveMap.has(cid));
        if (!alreadyIn && getLiveParticipantCount(eventId) >= cap) {
          socket.emit('room:error', {
            code: 'ROOM_FULL',
            message: `Room is full (${cap} live participant limit on host's plan).`
          });
          return;
        }

        const count = registerParticipantSocket(eventId, cid, socket.id);
        socket.data.participantRoom = { eventId, code, clientId: cid };
        io.to(code).emit('room:occupancy', { count });
      }
    }

    socket.join(code);
  });

  socket.on('disconnect', () => {
    const meta = socket.data.participantRoom;
    if (meta) {
      const count = unregisterParticipantSocket(meta.eventId, meta.clientId, socket.id);
      io.to(meta.code).emit('room:occupancy', { count });
    }
  });

  socket.on('stage:reaction', async ({ joinCode, emoji, clientId }) => {
    if (!ALLOWED_EMOJIS.has(String(emoji))) return;
    if (!checkReactionRateLimit(clientId || socket.id)) return;
    const eventRow = await getEventByCode(joinCode);
    if (!eventRow || !Number(eventRow.reactions_enabled)) return;
    io.to(String(eventRow.join_code)).emit('stage:reaction', {
      id: crypto.randomUUID(),
      emoji: String(emoji),
      ts: Date.now()
    });
  });

  socket.on('qa:submit', async ({ joinCode, text, authorName, clientId }) => {
    const cleanText = String(text || '').trim();
    if (!cleanText) return;

    const verdict = checkQaRateLimit(clientId, getSocketIp(socket));
    if (!verdict.allowed) {
      socket.emit('qa:error', { message: verdict.reason, retrySec: verdict.retrySec });
      return;
    }

    const eventRow = await getEventByCode(joinCode);
    if (!eventRow) return;

    const cleanAuthor = String(authorName || '').trim();
    if (!Number(eventRow.allow_anonymous_qa) && !cleanAuthor) {
      socket.emit('qa:error', { message: 'Host requires your name to submit a Q&A question.' });
      return;
    }

    if (Number(eventRow.profanity_filter)) {
      const check = containsProfanityOrSpam(cleanText);
      if (check.blocked) {
        socket.emit('qa:error', { message: check.reason });
        return;
      }
    }

    const ownerEnt = await getHostEntitlement(String(eventRow.host_id));
    const useModeration = Boolean(Number(eventRow.moderation_enabled) && ownerEnt?.plan.features.moderation);
    const id = crypto.randomUUID();
    const status = useModeration ? 'pending' : 'approved';

    await db.execute({
      sql: `INSERT INTO questions (id, event_id, text, author_name, client_id, status)
            VALUES (?, ?, ?, ?, ?, ?)`,
      args: [id, eventRow.id, cleanText.slice(0, 300), (cleanAuthor || 'Anonymous').slice(0, 40), clientId, status]
    });

    const question = await getQuestionById(id);
    if (status === 'approved') {
      io.to(eventRow.join_code).emit('qa:new', question);
    } else {
      io.to(`host:${eventRow.join_code}`).emit('qa:pending', question);
    }
  });

  socket.on('qa:upvote', async ({ joinCode, questionId, clientId }) => {
    const tx = await db.transaction('write');
    try {
      const exists = await tx.execute({ sql: 'SELECT id FROM questions WHERE id = ?', args: [questionId] });
      if (!exists.rows.length) {
        await tx.rollback();
        return;
      }

      const removed = await tx.execute({
        sql: 'DELETE FROM question_upvotes WHERE question_id = ? AND client_id = ?',
        args: [questionId, clientId]
      });

      if (removed.rowsAffected > 0) {
        await tx.execute({ sql: 'UPDATE questions SET upvotes = MAX(0, upvotes - 1) WHERE id = ?', args: [questionId] });
      } else {
        await tx.execute({ sql: 'INSERT INTO question_upvotes (question_id, client_id) VALUES (?, ?)', args: [questionId, clientId] });
        await tx.execute({ sql: 'UPDATE questions SET upvotes = upvotes + 1 WHERE id = ?', args: [questionId] });
      }
      await tx.commit();
    } catch (err) {
      await tx.rollback();
      throw err;
    } finally {
      tx.close();
    }

    const updated = await getQuestionById(questionId);
    if (updated) io.to(String(joinCode).toUpperCase()).emit('qa:updated', updated);
  });

  socket.on('qa:moderate', async ({ joinCode, questionId, status, isHighlighted }) => {
    const eventRow = await assertHostCanManage(socket, joinCode);
    if (!eventRow) return;

    const stmts = [];
    if (isHighlighted === true) {
      stmts.push({ sql: 'UPDATE questions SET is_highlighted = 0 WHERE event_id = ?', args: [eventRow.id] });
    }

    const sets = [];
    const args = [];
    if (status) { sets.push('status = ?'); args.push(status); }
    if (typeof isHighlighted === 'boolean') { sets.push('is_highlighted = ?'); args.push(isHighlighted ? 1 : 0); }

    if (sets.length) {
      args.push(questionId);
      stmts.push({ sql: `UPDATE questions SET ${sets.join(', ')} WHERE id = ?`, args });
      await db.batch(stmts, 'write');
    }

    const updated = await getQuestionById(questionId);
    if (updated) io.to(eventRow.join_code).emit('qa:updated', updated);
  });

  socket.on('poll:setActive', async ({ joinCode, pollId, status, showResults }) => {
    const eventRow = await assertHostCanManage(socket, joinCode);
    if (!eventRow) return;

    clearEventTimer(eventRow.id);
    stopQuizRun(eventRow.id, eventRow.join_code, true, 'idle');

    const sets = [];
    const args = [];
    if (status) { sets.push('status = ?'); args.push(status); }
    if (typeof showResults === 'boolean') { sets.push('show_results = ?'); args.push(showResults ? 1 : 0); }

    const activePollId = status === 'active' || status === 'locked' ? pollId : null;
    const stmts = [];
    if (sets.length) {
      args.push(pollId);
      stmts.push({ sql: `UPDATE polls SET ${sets.join(', ')} WHERE id = ?`, args });
    }
    stmts.push({ sql: 'UPDATE events SET active_poll_id = ? WHERE id = ?', args: [activePollId, eventRow.id] });

    await db.batch(stmts, 'write');

    const poll = await getPollWithOptions(pollId);
    if (!poll) return;

    if (status === 'active' && poll.timerSeconds > 0) {
      const endsAt = Date.now() + poll.timerSeconds * 1000;
      activePollEndsAt.set(eventRow.id, endsAt);

      const timer = setTimeout(async () => {
        clearEventTimer(eventRow.id);
        const current = await getPollWithOptions(poll._id);
        if (!current || current.status !== 'active') return;

        await db.execute({
          sql: `UPDATE polls SET status = 'locked', show_results = 1 WHERE id = ?`,
          args: [poll._id]
        });

        const locked = await getPollWithOptions(poll._id);
        if (locked) {
          io.to(eventRow.join_code).emit('poll:state', await buildPollPayload(locked));
        }
      }, poll.timerSeconds * 1000);

      activePollTimers.set(eventRow.id, timer);
    }

    if (status === 'active') {
      activeStageLeaderboard.set(eventRow.id, false);
      io.to(eventRow.join_code).emit('stage:leaderboard', { show: false });
    }

    io.to(eventRow.join_code).emit('poll:state', await buildPollPayload(poll));
  });

  socket.on('stage:leaderboard', async ({ joinCode, show }) => {
    const eventRow = await assertHostCanManage(socket, joinCode);
    if (!eventRow) return;
    activeStageLeaderboard.set(eventRow.id, Boolean(show));
    io.to(eventRow.join_code).emit('stage:leaderboard', { show: Boolean(show) });
  });

  socket.on('quiz:startAuto', async ({ joinCode, revealSeconds, leaderboardSeconds, defaultTimerSeconds, startPollId }) => {
    const eventRow = await assertHostCanManage(socket, joinCode);
    if (!eventRow) return;

    const ownerEnt = await getHostEntitlement(String(eventRow.host_id));
    if (!ownerEnt?.plan.features.autoQuiz) {
      socket.emit('poll:error', {
        message: 'Hands-Free Auto-Quiz requires an Event Pass or Trainer plan. Use Manual Start on Free or upgrade in Billing.'
      });
      return;
    }

    clearEventTimer(eventRow.id);
    stopQuizRun(eventRow.id, eventRow.join_code, false, 'idle');

    const qRes = await db.execute({
      sql: `SELECT id FROM polls WHERE event_id = ? AND type = 'quiz' ORDER BY created_at ASC`,
      args: [eventRow.id]
    });
    const pollIds = qRes.rows.map((r) => String(r.id));
    if (!pollIds.length) {
      socket.emit('poll:error', { message: 'Add at least one quiz question before starting.' });
      return;
    }

    const requestedIndex = startPollId ? pollIds.indexOf(startPollId) : 0;
    const startIndex = requestedIndex >= 0 ? requestedIndex : 0;

    const run = {
      eventId: eventRow.id,
      joinCode: eventRow.join_code,
      pollIds,
      currentIndex: startIndex,
      phase: 'question',
      paused: false,
      phaseEndsAt: null,
      remainingMs: null,
      revealSeconds: Math.min(30, Math.max(2, Number(revealSeconds ?? 5))),
      leaderboardSeconds: Math.min(30, Math.max(0, Number(leaderboardSeconds ?? 0))),
      defaultTimerSeconds: Math.min(120, Math.max(5, Number(defaultTimerSeconds ?? 20))),
      timerHandle: null
    };

    activeQuizRuns.set(eventRow.id, run);
    await runQuestionPhase(run);
  });

  socket.on('quiz:pauseAuto', async ({ joinCode }) => {
    const eventRow = await assertHostCanManage(socket, joinCode);
    if (!eventRow) return;
    const run = activeQuizRuns.get(eventRow.id);
    if (!run || run.paused) return;
    if (run.timerHandle) {
      clearTimeout(run.timerHandle);
      run.timerHandle = null;
    }
    run.remainingMs = Math.max(1000, (run.phaseEndsAt || Date.now()) - Date.now());
    run.paused = true;
    run.phaseEndsAt = null;
    activePollEndsAt.delete(eventRow.id);
    io.to(eventRow.join_code).emit('quiz:autoState', getAutoStateSnapshot(eventRow.id));
  });

  socket.on('quiz:resumeAuto', async ({ joinCode }) => {
    const eventRow = await assertHostCanManage(socket, joinCode);
    if (!eventRow) return;
    const run = activeQuizRuns.get(eventRow.id);
    if (!run || !run.paused) return;
    const ms = Math.max(1000, run.remainingMs || 3000);
    run.paused = false;
    run.remainingMs = null;
    run.phaseEndsAt = Date.now() + ms;

    if (run.phase === 'question') {
      activePollEndsAt.set(eventRow.id, run.phaseEndsAt);
      const currentPoll = await getPollWithOptions(run.pollIds[run.currentIndex]);
      if (currentPoll) io.to(eventRow.join_code).emit('poll:state', await buildPollPayload(currentPoll));
      run.timerHandle = setTimeout(() => {
        runRevealPhase(run).catch((err) => console.error('Auto-quiz resume reveal error:', err));
      }, ms);
    } else if (run.phase === 'reveal') {
      run.timerHandle = setTimeout(() => {
        afterRevealPhase(run).catch((err) => console.error('Auto-quiz resume next error:', err));
      }, ms);
    } else if (run.phase === 'leaderboard') {
      run.timerHandle = setTimeout(() => {
        if (activeQuizRuns.get(run.eventId) !== run) return;
        run.currentIndex += 1;
        runQuestionPhase(run).catch((err) => console.error('Auto-quiz resume question error:', err));
      }, ms);
    }
    io.to(eventRow.join_code).emit('quiz:autoState', getAutoStateSnapshot(eventRow.id));
  });

  socket.on('quiz:nextAuto', async ({ joinCode }) => {
    const eventRow = await assertHostCanManage(socket, joinCode);
    if (!eventRow) return;
    const run = activeQuizRuns.get(eventRow.id);
    if (!run) return;
    if (run.timerHandle) {
      clearTimeout(run.timerHandle);
      run.timerHandle = null;
    }
    if (run.phase === 'question') await runRevealPhase(run);
    else if (run.phase === 'reveal') await afterRevealPhase(run);
    else if (run.phase === 'leaderboard') {
      run.currentIndex += 1;
      await runQuestionPhase(run);
    }
  });

  socket.on('quiz:stopAuto', async ({ joinCode }) => {
    const eventRow = await assertHostCanManage(socket, joinCode);
    if (!eventRow) return;
    stopQuizRun(eventRow.id, eventRow.join_code, true, 'idle');
  });

  socket.on('poll:vote', async ({ joinCode, pollId, clientId, displayName, optionId, textValue, ratingValue, rankingOrder, responseMs }) => {
    const code = String(joinCode || '').toUpperCase();
    const poll = await getPollWithOptions(pollId);
    if (!poll || poll.status !== 'active') return;

    const cleanDisplayName = String(displayName || '').trim().slice(0, 40);
    if (poll.type === 'quiz' && !cleanDisplayName) {
      socket.emit('poll:error', { message: 'Please enter your name before answering the quiz.' });
      return;
    }

    let safeRankingJson = null;
    if (poll.type === 'ranking') {
      const validIds = new Set(poll.options.map((o) => o._id));
      const cleanOrder = Array.isArray(rankingOrder)
        ? rankingOrder.map(String).filter((id) => validIds.has(id))
        : [];
      if (!cleanOrder.length) {
        socket.emit('poll:error', { message: 'Submit a valid ranking order.' });
        return;
      }
      safeRankingJson = JSON.stringify(Array.from(new Set(cleanOrder)));
    }

    let safeRating = null;
    if (poll.type === 'rating') {
      const rv = Math.round(Number(ratingValue));
      if (!Number.isFinite(rv) || rv < 1 || rv > 5) return;
      safeRating = rv;
    } else if (poll.type === 'scale') {
      const sv = Math.round(Number(ratingValue));
      if (!Number.isFinite(sv) || sv < 1 || sv > 10) return;
      safeRating = sv;
    }

    const stmts = [{
      sql: `INSERT INTO votes (id, poll_id, event_id, client_id, option_id, text_value, rating_value, ranking_json, response_ms)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        crypto.randomUUID(), poll._id, poll.eventId, clientId, optionId || null,
        textValue ? String(textValue).trim().slice(0, 200) : null,
        safeRating,
        safeRankingJson,
        Number(responseMs || 0)
      ]
    }];

    if (optionId && ['multiple_choice', 'quiz'].includes(poll.type)) {
      stmts.push({ sql: 'UPDATE poll_options SET votes = votes + 1 WHERE id = ? AND poll_id = ?', args: [optionId, poll._id] });
    }

    if (poll.type === 'quiz' && optionId) {
      const chosen = poll.options.find((o) => o._id === optionId);
      const isRight = Boolean(chosen?.isCorrect);
      const speedBonus = isRight ? Math.max(100, 1000 - Math.floor(Number(responseMs || 0) / 20)) : 0;

      stmts.push({
        sql: `INSERT INTO quiz_scores (event_id, client_id, display_name, score, correct_count)
              VALUES (?, ?, ?, ?, ?)
              ON CONFLICT(event_id, client_id) DO UPDATE SET
                display_name = excluded.display_name,
                score = score + excluded.score,
                correct_count = correct_count + excluded.correct_count`,
        args: [poll.eventId, clientId, cleanDisplayName, speedBonus, isRight ? 1 : 0]
      });
    }

    try {
      await db.batch(stmts, 'write');
    } catch (err) {
      if (isUniqueViolation(err)) {
        socket.emit('poll:error', { message: 'Already voted on this poll.' });
        return;
      }
      throw err;
    }

    const updatedPoll = await getPollWithOptions(poll._id);
    io.to(code).emit('poll:state', await buildPollPayload(updatedPoll));

    if (poll.type === 'quiz') {
      io.to(code).emit('quiz:leaderboard', await getLeaderboard(poll.eventId, 10));
    }
  });
});

initDb()
  .then(() => {
    const port = process.env.PORT || 3000;
    server.listen(port, () => console.log(`StagePulse (Aayam Design and Solutions) server listening on :${port}`));
  })
  .catch((err) => {
    console.error('Database init failed:', err);
    process.exit(1);
  });
