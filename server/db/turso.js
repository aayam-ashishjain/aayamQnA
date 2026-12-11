const { createClient } = require('@libsql/client');

const url = process.env.TURSO_DATABASE_URL || 'file:local-aayamqna.db';
const authToken = process.env.TURSO_AUTH_TOKEN || undefined;

const db = createClient({ url, authToken });

async function safeAlter(sql) {
  try {
    await db.execute(sql);
  } catch (err) {
    const msg = String(err?.message || '').toLowerCase();
    if (!msg.includes('duplicate column') && !msg.includes('already exists')) {
      throw err;
    }
  }
}

async function initDb() {
  const statements = [
    `CREATE TABLE IF NOT EXISTS hosts (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT,
      google_sub TEXT,
      avatar_url TEXT,
      plan_tier TEXT NOT NULL DEFAULT 'free',
      plan_expires_at TEXT,
      is_suspended INTEGER NOT NULL DEFAULT 0,
      signup_ip TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      join_code TEXT NOT NULL UNIQUE,
      host_id TEXT NOT NULL,
      moderation_enabled INTEGER NOT NULL DEFAULT 0,
      active_poll_id TEXT,
      status TEXT NOT NULL DEFAULT 'live',
      passcode_hash TEXT,
      has_passcode INTEGER NOT NULL DEFAULT 0,
      is_locked INTEGER NOT NULL DEFAULT 0,
      allow_anonymous_qa INTEGER NOT NULL DEFAULT 1,
      profanity_filter INTEGER NOT NULL DEFAULT 1,
      reactions_enabled INTEGER NOT NULL DEFAULT 1,
      brand_color TEXT NOT NULL DEFAULT '#0284c7',
      brand_logo_url TEXT,
      theme_mode TEXT NOT NULL DEFAULT 'light',
      welcome_message TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS questions (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      text TEXT NOT NULL,
      author_name TEXT NOT NULL DEFAULT 'Anonymous',
      client_id TEXT NOT NULL,
      upvotes INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'approved',
      is_highlighted INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS question_upvotes (
      question_id TEXT NOT NULL,
      client_id TEXT NOT NULL,
      PRIMARY KEY (question_id, client_id)
    )`,
    `CREATE TABLE IF NOT EXISTS polls (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      type TEXT NOT NULL,
      question TEXT NOT NULL,
      allow_multiple INTEGER NOT NULL DEFAULT 0,
      timer_seconds INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'draft',
      show_results INTEGER NOT NULL DEFAULT 1,
      survey_group_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS poll_options (
      id TEXT PRIMARY KEY,
      poll_id TEXT NOT NULL,
      text TEXT NOT NULL,
      is_correct INTEGER NOT NULL DEFAULT 0,
      votes INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0
    )`,
    `CREATE TABLE IF NOT EXISTS votes (
      id TEXT PRIMARY KEY,
      poll_id TEXT NOT NULL,
      event_id TEXT NOT NULL,
      client_id TEXT NOT NULL,
      option_id TEXT,
      text_value TEXT,
      rating_value REAL,
      ranking_json TEXT,
      response_ms INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (poll_id, client_id)
    )`,
    `CREATE TABLE IF NOT EXISTS quiz_scores (
      event_id TEXT NOT NULL,
      client_id TEXT NOT NULL,
      display_name TEXT NOT NULL,
      score INTEGER NOT NULL DEFAULT 0,
      correct_count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (event_id, client_id)
    )`,
    `CREATE TABLE IF NOT EXISTS event_cohosts (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      email TEXT NOT NULL,
      host_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (event_id, email)
    )`,
    `CREATE TABLE IF NOT EXISTS event_participants (
      event_id TEXT NOT NULL,
      client_id TEXT NOT NULL,
      display_name TEXT,
      first_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (event_id, client_id)
    )`,
    `CREATE TABLE IF NOT EXISTS payment_orders (
      id TEXT PRIMARY KEY,
      host_id TEXT NOT NULL,
      plan_code TEXT NOT NULL,
      amount_paise INTEGER NOT NULL,
      currency TEXT NOT NULL DEFAULT 'INR',
      provider TEXT NOT NULL DEFAULT 'razorpay',
      provider_order_id TEXT UNIQUE,
      provider_payment_id TEXT UNIQUE,
      status TEXT NOT NULL DEFAULT 'created',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      paid_at TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS license_keys (
      code TEXT PRIMARY KEY,
      plan_code TEXT NOT NULL,
      duration_days INTEGER NOT NULL,
      note TEXT,
      redeemed_by_host_id TEXT,
      redeemed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS ai_generation_logs (
      id TEXT PRIMARY KEY,
      host_id TEXT NOT NULL,
      event_id TEXT NOT NULL,
      provider TEXT NOT NULL,
      model TEXT NOT NULL,
      area TEXT NOT NULL,
      difficulty TEXT NOT NULL,
      audience_maturity TEXT NOT NULL,
      intention TEXT NOT NULL,
      question_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`
  ];

  for (const sql of statements) {
    await db.execute(sql);
  }

  // Non-destructive upgrades for existing Turso databases
  const alters = [
    "ALTER TABLE hosts ADD COLUMN google_sub TEXT",
    "ALTER TABLE hosts ADD COLUMN avatar_url TEXT",
    "ALTER TABLE hosts ADD COLUMN plan_tier TEXT NOT NULL DEFAULT 'free'",
    "ALTER TABLE hosts ADD COLUMN plan_expires_at TEXT",
    "ALTER TABLE hosts ADD COLUMN is_suspended INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE hosts ADD COLUMN signup_ip TEXT",
    "ALTER TABLE events ADD COLUMN passcode_hash TEXT",
    "ALTER TABLE events ADD COLUMN has_passcode INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE events ADD COLUMN is_locked INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE events ADD COLUMN allow_anonymous_qa INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE events ADD COLUMN profanity_filter INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE events ADD COLUMN reactions_enabled INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE events ADD COLUMN brand_color TEXT NOT NULL DEFAULT '#0284c7'",
    "ALTER TABLE events ADD COLUMN brand_logo_url TEXT",
    "ALTER TABLE events ADD COLUMN theme_mode TEXT NOT NULL DEFAULT 'light'",
    "ALTER TABLE events ADD COLUMN welcome_message TEXT",
    "ALTER TABLE votes ADD COLUMN ranking_json TEXT"
  ];

  for (const sql of alters) {
    await safeAlter(sql);
  }

  await db.execute('CREATE INDEX IF NOT EXISTS idx_hosts_google_sub ON hosts(google_sub)');
  await db.execute('CREATE INDEX IF NOT EXISTS idx_events_host ON events(host_id)');
  await db.execute('CREATE INDEX IF NOT EXISTS idx_questions_event ON questions(event_id)');
  await db.execute('CREATE INDEX IF NOT EXISTS idx_polls_event ON polls(event_id)');
  await db.execute('CREATE INDEX IF NOT EXISTS idx_cohosts_email ON event_cohosts(email)');
  await db.execute('CREATE INDEX IF NOT EXISTS idx_ai_logs_host_date ON ai_generation_logs(host_id, created_at)');
}

function mapEvent(row) {
  return {
    _id: String(row.id),
    title: String(row.title),
    joinCode: String(row.join_code),
    moderationEnabled: Boolean(Number(row.moderation_enabled)),
    activePollId: row.active_poll_id ? String(row.active_poll_id) : null,
    status: row.status === 'ended' ? 'ended' : 'live',
    hasPasscode: Boolean(Number(row.has_passcode)),
    isLocked: Boolean(Number(row.is_locked)),
    allowAnonymousQa: row.allow_anonymous_qa === undefined ? true : Boolean(Number(row.allow_anonymous_qa)),
    profanityFilter: row.profanity_filter === undefined ? true : Boolean(Number(row.profanity_filter)),
    reactionsEnabled: row.reactions_enabled === undefined ? true : Boolean(Number(row.reactions_enabled)),
    brandColor: String(row.brand_color || '#0284c7'),
    brandLogoUrl: row.brand_logo_url ? String(row.brand_logo_url) : '',
    themeMode: row.theme_mode === 'dark' ? 'dark' : 'light',
    welcomeMessage: row.welcome_message ? String(row.welcome_message) : '',
    createdAt: String(row.created_at || '')
  };
}

function mapQuestion(row) {
  const upvotedBy = row.upvoted_by
    ? String(row.upvoted_by).split(',').map((s) => s.trim()).filter(Boolean)
    : [];
  return {
    _id: String(row.id),
    eventId: String(row.event_id),
    text: String(row.text),
    authorName: String(row.author_name || 'Anonymous'),
    upvotes: Number(row.upvotes || 0),
    upvotedBy,
    status: String(row.status || 'approved'),
    isHighlighted: Boolean(Number(row.is_highlighted)),
    createdAt: String(row.created_at || '')
  };
}

function mapPoll(row, optionRows = []) {
  return {
    _id: String(row.id),
    eventId: String(row.event_id),
    type: String(row.type),
    question: String(row.question),
    allowMultiple: Boolean(Number(row.allow_multiple)),
    timerSeconds: Number(row.timer_seconds || 0),
    status: String(row.status || 'draft'),
    showResults: Boolean(Number(row.show_results)),
    surveyGroupId: row.survey_group_id ? String(row.survey_group_id) : null,
    options: optionRows.map((o) => ({
      _id: String(o.id),
      text: String(o.text),
      isCorrect: Boolean(Number(o.is_correct)),
      votes: Number(o.votes || 0)
    }))
  };
}

module.exports = { db, initDb, mapEvent, mapQuestion, mapPoll };
