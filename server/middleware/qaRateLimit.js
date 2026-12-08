const clientBuckets = new Map();
const ipBuckets = new Map();
const reactionBuckets = new Map();

const BLOCKED_WORDS = [
  'fuck', 'shit', 'bitch', 'asshole', 'bastard', 'cunt', 'dickhead', 'slut', 'whore'
];

function prune(list, windowMs, now) {
  return list.filter((ts) => now - ts < windowMs);
}

function checkQaRateLimit(clientId, ip) {
  const now = Date.now();
  const windowMs = 60 * 1000;

  const cKey = String(clientId || 'anon');
  const cList = prune(clientBuckets.get(cKey) || [], windowMs, now);
  if (cList.length >= 4) {
    const retrySec = Math.max(1, Math.ceil((windowMs - (now - cList[0])) / 1000));
    return { allowed: false, reason: `Slow down—wait ${retrySec}s before asking another question.`, retrySec };
  }

  const iKey = String(ip || 'unknown');
  const iList = prune(ipBuckets.get(iKey) || [], windowMs, now);
  if (iList.length >= 25) {
    const retrySec = Math.max(1, Math.ceil((windowMs - (now - iList[0])) / 1000));
    return { allowed: false, reason: `Too many questions from this network. Try again in ${retrySec}s.`, retrySec };
  }

  cList.push(now);
  iList.push(now);
  clientBuckets.set(cKey, cList);
  ipBuckets.set(iKey, iList);
  return { allowed: true };
}

function checkReactionRateLimit(clientId) {
  const now = Date.now();
  const windowMs = 10 * 1000;
  const key = String(clientId || 'anon');
  const list = prune(reactionBuckets.get(key) || [], windowMs, now);
  if (list.length >= 5) return false;
  list.push(now);
  reactionBuckets.set(key, list);
  return true;
}

function containsProfanityOrSpam(text) {
  const lower = String(text || '').toLowerCase();
  for (const w of BLOCKED_WORDS) {
    const re = new RegExp(`\\b${w}\\b`, 'i');
    if (re.test(lower)) return { blocked: true, reason: 'Question blocked by room profanity filter.' };
  }
  if (/(https?:\/\/|www\.)/i.test(lower) && lower.length < 40) {
    return { blocked: true, reason: 'Bare promotional links are blocked in Q&A.' };
  }
  return { blocked: false };
}

module.exports = { checkQaRateLimit, checkReactionRateLimit, containsProfanityOrSpam };
