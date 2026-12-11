const { db } = require('../db/turso');

const PLANS = {
  free: {
    code: 'free',
    label: 'Free Starter',
    priceInr: 0,
    durationDays: 0,
    maxParticipants: 50,
    maxActiveEvents: 2,
    maxPollsPerEvent: 3,
    maxCoHosts: 0,
    aiGenerationsPerDay: 2,
    maxAiQuestionsPerCall: 3,
    features: {
      moderation: false,
      autoQuiz: false,
      csvImport: false,
      csvExport: false,
      branding: false,
      passcodeLock: false,
      coHosts: false,
      advancedPollTypes: false
    }
  },
  event_pass: {
    code: 'event_pass',
    label: '7-Day Event Pass',
    priceInr: 999,
    durationDays: 7,
    maxParticipants: 150,
    maxActiveEvents: 3,
    maxPollsPerEvent: 100,
    maxCoHosts: 2,
    aiGenerationsPerDay: 25,
    maxAiQuestionsPerCall: 15,
    features: {
      moderation: true,
      autoQuiz: true,
      csvImport: true,
      csvExport: true,
      branding: true,
      passcodeLock: true,
      coHosts: true,
      advancedPollTypes: true
    }
  },
  trainer_monthly: {
    code: 'trainer_monthly',
    label: 'Trainer Monthly',
    priceInr: 499,
    durationDays: 30,
    maxParticipants: 150,
    maxActiveEvents: 25,
    maxPollsPerEvent: 150,
    maxCoHosts: 3,
    aiGenerationsPerDay: 50,
    maxAiQuestionsPerCall: 15,
    features: {
      moderation: true,
      autoQuiz: true,
      csvImport: true,
      csvExport: true,
      branding: true,
      passcodeLock: true,
      coHosts: true,
      advancedPollTypes: true
    }
  },
  trainer_yearly: {
    code: 'trainer_yearly',
    label: 'Trainer Annual',
    priceInr: 4499,
    durationDays: 365,
    maxParticipants: 150,
    maxActiveEvents: 100,
    maxPollsPerEvent: 200,
    maxCoHosts: 5,
    aiGenerationsPerDay: 100,
    maxAiQuestionsPerCall: 15,
    features: {
      moderation: true,
      autoQuiz: true,
      csvImport: true,
      csvExport: true,
      branding: true,
      passcodeLock: true,
      coHosts: true,
      advancedPollTypes: true
    }
  },
  business: {
    code: 'business',
    label: 'Business / White-Label',
    priceInr: 25000,
    durationDays: 365,
    maxParticipants: 500,
    maxActiveEvents: 500,
    maxPollsPerEvent: 500,
    maxCoHosts: 10,
    aiGenerationsPerDay: 250,
    maxAiQuestionsPerCall: 20,
    features: {
      moderation: true,
      autoQuiz: true,
      csvImport: true,
      csvExport: true,
      branding: true,
      passcodeLock: true,
      coHosts: true,
      advancedPollTypes: true
    }
  }
};

function getOwnerEmailSet() {
  return new Set(
    String(process.env.OWNER_EMAILS || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
}

function resolvePlanForHostRow(row) {
  if (!row) {
    return {
      tier: 'free',
      plan: PLANS.free,
      expiresAt: null,
      isExpired: false,
      isOwnerOverride: false,
      isSuspended: false
    };
  }

  const email = String(row.email || '').toLowerCase();
  const isSuspended = Boolean(Number(row.is_suspended));

  if (getOwnerEmailSet().has(email)) {
    return {
      tier: 'business',
      plan: PLANS.business,
      expiresAt: null,
      isExpired: false,
      isOwnerOverride: true,
      isSuspended
    };
  }

  const storedTier = String(row.plan_tier || 'free');
  const expiresAt = row.plan_expires_at ? String(row.plan_expires_at) : null;

  if (storedTier !== 'free' && PLANS[storedTier]) {
    if (!expiresAt) {
      return { tier: storedTier, plan: PLANS[storedTier], expiresAt: null, isExpired: false, isOwnerOverride: false, isSuspended };
    }
    const expMs = new Date(expiresAt).getTime();
    if (!Number.isNaN(expMs) && expMs > Date.now()) {
      return { tier: storedTier, plan: PLANS[storedTier], expiresAt, isExpired: false, isOwnerOverride: false, isSuspended };
    }
    return { tier: 'free', plan: PLANS.free, expiresAt, isExpired: true, isOwnerOverride: false, isSuspended };
  }

  return { tier: 'free', plan: PLANS.free, expiresAt: null, isExpired: false, isOwnerOverride: false, isSuspended };
}

async function getHostEntitlement(hostId) {
  const res = await db.execute({
    sql: 'SELECT id, email, name, avatar_url, plan_tier, plan_expires_at, is_suspended FROM hosts WHERE id = ?',
    args: [hostId]
  });
  const row = res.rows[0];
  if (!row) return null;
  const resolved = resolvePlanForHostRow(row);
  return {
    host: {
      id: String(row.id),
      email: String(row.email),
      name: String(row.name),
      avatarUrl: row.avatar_url ? String(row.avatar_url) : null
    },
    ...resolved
  };
}

async function grantPlanToHost(hostId, planCode, customDays = null) {
  const plan = PLANS[planCode];
  if (!plan || planCode === 'free') {
    throw new Error('Invalid paid plan code');
  }

  const days = customDays && customDays > 0 ? Number(customDays) : plan.durationDays;
  const curRes = await db.execute({
    sql: 'SELECT plan_tier, plan_expires_at FROM hosts WHERE id = ?',
    args: [hostId]
  });
  const cur = curRes.rows[0];
  const nowMs = Date.now();
  let baseMs = nowMs;

  if (cur && cur.plan_tier === planCode && cur.plan_expires_at) {
    const existingExp = new Date(String(cur.plan_expires_at)).getTime();
    if (!Number.isNaN(existingExp) && existingExp > nowMs) {
      baseMs = existingExp;
    }
  }

  const nextExpiryIso = new Date(baseMs + days * 24 * 60 * 60 * 1000).toISOString();
  await db.execute({
    sql: 'UPDATE hosts SET plan_tier = ?, plan_expires_at = ? WHERE id = ?',
    args: [planCode, nextExpiryIso, hostId]
  });

  return { planCode, expiresAt: nextExpiryIso };
}

function getPublicCatalog() {
  return Object.values(PLANS).map((p) => ({
    code: p.code,
    label: p.label,
    priceInr: p.priceInr,
    durationDays: p.durationDays,
    maxParticipants: p.maxParticipants,
    maxActiveEvents: p.maxActiveEvents,
    maxPollsPerEvent: p.maxPollsPerEvent,
    maxCoHosts: p.maxCoHosts,
    aiGenerationsPerDay: p.aiGenerationsPerDay,
    maxAiQuestionsPerCall: p.maxAiQuestionsPerCall,
    features: p.features
  }));
}

async function getHostAiUsageToday(hostId) {
  const res = await db.execute({
    sql: `SELECT COUNT(*) AS cnt FROM ai_generation_logs WHERE host_id = ? AND created_at >= datetime('now', 'start of day')`,
    args: [hostId]
  });
  return Number(res.rows[0]?.cnt || 0);
}

module.exports = {
  PLANS,
  getHostEntitlement,
  grantPlanToHost,
  getPublicCatalog,
  getHostAiUsageToday
};
