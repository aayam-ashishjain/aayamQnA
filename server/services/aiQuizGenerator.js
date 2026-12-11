const VALID_DIFFICULTIES = ['Beginner', 'Intermediate', 'Advanced', 'Expert'];

const VALID_MATURITIES = [
  'Students / Freshers',
  'Practitioners / Individual Contributors',
  'Team Leads & Managers',
  'Senior Architects & Directors',
  'C-Suite / Executives',
  'Mixed General Audience'
];

const INTENTION_GUIDES = {
  'Ice Breaker': 'Create light, engaging, relatable, conversation-starting questions with fun or surprising angles that warm up the room and spark smiles. Avoid dry textbook definitions.',
  'Pre-Training Assessment': 'Create diagnostic baseline questions that uncover common misconceptions and gauge existing knowledge gaps before training starts. Keep wording clear and non-tricky.',
  'Post-Training Assessment': 'Create applied, scenario-based verification questions that test true retention, trade-off judgment, and real-world execution after training rather than rote recall.',
  'Mid-Session Pulse Check': 'Create crisp, quick-read comprehension checkpoints designed to re-energize attention midway through a live workshop.',
  'Fun Trivia / Competition': 'Create punchy, fast-paced trivia questions with clear, unmistakable answers built for timed speed-bonus leaderboard play.'
};

function getConfiguredProviders() {
  const providers = [];
  const order = String(process.env.AI_PROVIDER_ORDER || 'gemini,groq')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  for (const name of order) {
    if (name === 'gemini' && String(process.env.GEMINI_API_KEY || '').trim()) {
      providers.push('gemini');
    } else if (name === 'groq' && String(process.env.GROQ_API_KEY || '').trim()) {
      providers.push('groq');
    }
  }
  return Array.from(new Set(providers));
}

function isAiConfigured() {
  return getConfiguredProviders().length > 0;
}

function buildQuizPrompt({
  area,
  difficulty,
  audienceMaturity,
  intention,
  count,
  optionCount,
  timerSeconds,
  language,
  contextNotes
}) {
  const guide = INTENTION_GUIDES[intention] || INTENTION_GUIDES['Post-Training Assessment'];
  const langNote = language && language !== 'English'
    ? `Write the questions, options, and explanations in natural ${language} (keeping technical terms clear and recognizable).`
    : 'Write in crisp, natural English.';

  const contextBlock = contextNotes
    ? `\nWorkshop / Syllabus Context to ground the questions:\n---\n${contextNotes}\n---\n`
    : '';

  return [
    `You are an expert corporate facilitator and instructional designer creating live audience quiz questions for StagePulse.`,
    `Generate exactly ${count} multiple-choice quiz question(s).`,
    ``,
    `PARAMETERS:`,
    `- Topic / Area: ${area}`,
    `- Difficulty Level: ${difficulty}`,
    `- Audience Maturity: ${audienceMaturity}`,
    `- Session Intention: ${intention} — ${guide}`,
    `- Options per question: exactly ${optionCount} concise, distinct options`,
    `- Suggested timer per question: around ${timerSeconds} seconds (adjust slightly if a scenario needs more reading time, between 15 and 60)`,
    `- Language: ${langNote}`,
    contextBlock,
    `STRICT QUALITY RULES:`,
    `1. Every question must be self-contained, factually accurate, and readable on a projector screen in under 8 seconds (max 220 characters).`,
    `2. Exactly ONE option must be indisputably correct. All distractors must be plausible for a "${audienceMaturity}" audience at "${difficulty}" level—never silly or obvious unless Intention is Ice Breaker.`,
    `3. Avoid "All of the above" and "None of the above".`,
    `4. Keep each option concise (under 110 characters).`,
    `5. Include a brief 1-sentence "explanation" (under 200 characters) the host can read aloud when revealing the answer.`,
    ``,
    `OUTPUT FORMAT:`,
    `Return ONLY valid JSON (no markdown fences, no commentary) matching this exact schema:`,
    `{`,
    `  "questions": [`,
    `    {`,
    `      "question": "string",`,
    `      "options": ["option 1", "option 2", "option 3", "option 4"],`,
    `      "correctIndex": 0,`,
    `      "timerSeconds": ${timerSeconds},`,
    `      "explanation": "string"`,
    `    }`,
    `  ]`,
    `}`
  ].join('\n');
}

function extractJsonObject(rawText) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error('AI returned non-JSON output.');
  }
}

function normalizeQuestions(parsed, expectedOptionCount, fallbackTimer) {
  const rawList = Array.isArray(parsed?.questions)
    ? parsed.questions
    : Array.isArray(parsed)
      ? parsed
      : [];

  const valid = [];
  for (const item of rawList) {
    const qText = String(item?.question || '').trim().slice(0, 280);
    if (!qText) continue;

    const rawOpts = Array.isArray(item?.options) ? item.options : [];
    const seen = new Set();
    const opts = [];
    for (const o of rawOpts) {
      const txt = String(o ?? '').trim().slice(0, 180);
      const key = txt.toLowerCase();
      if (txt && !seen.has(key)) {
        seen.add(key);
        opts.push(txt);
      }
      if (opts.length >= Math.min(5, Math.max(2, expectedOptionCount))) break;
    }
    if (opts.length < 2) continue;

    let correctIndex = Number(item?.correctIndex);
    if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= opts.length) {
      correctIndex = 0;
    }

    const rawTimer = Number(item?.timerSeconds);
    const timerSeconds = Number.isFinite(rawTimer) && rawTimer >= 10 && rawTimer <= 120
      ? Math.round(rawTimer)
      : fallbackTimer;

    const explanation = String(item?.explanation || '').trim().slice(0, 220);

    valid.push({
      question: qText,
      options: opts,
      correctIndex,
      timerSeconds,
      explanation
    });
  }

  if (!valid.length) {
    throw new Error('AI generated zero valid multiple-choice questions.');
  }
  return valid;
}

async function fetchWithTimeout(url, options, timeoutMs = 25000) {
  const controller = new AbortController();
  const handle = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(handle);
  }
}

async function callGemini(prompt) {
  const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
  const primaryModel = String(process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
  const candidateModels = Array.from(new Set([primaryModel, 'gemini-3.5-flash-lite', 'gemini-3.8-flash']));

  let lastErr = null;
  for (const model of candidateModels) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      const res = await fetchWithTimeout(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.7,
            responseMimeType: 'application/json'
          }
        })
      });

      if (!res.ok) {
        const body = await res.text().catch(() => '');
        const err = new Error(`Gemini (${model}) HTTP ${res.status}: ${body.slice(0, 180)}`);
        err.status = res.status;
        throw err;
      }

      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts
        ?.map((p) => p.text || '')
        .join('')
        .trim();

      if (!text) {
        throw new Error(`Gemini (${model}) returned an empty candidate.`);
      }

      return { provider: 'gemini', model, rawText: text };
    } catch (err) {
      lastErr = err;
      if (![404, 429, 500, 503].includes(err?.status)) {
        break;
      }
    }
  }
  throw lastErr || new Error('Gemini request failed.');
}

async function callGroq(prompt) {
  const apiKey = String(process.env.GROQ_API_KEY || '').trim();
  const primaryModel = String(process.env.GROQ_MODEL || 'openai/gpt-oss-20b').trim();
  const candidateModels = Array.from(new Set([primaryModel, 'openai/gpt-oss-20b', 'openai/gpt-oss-120b']));

  let lastErr = null;
  for (const model of candidateModels) {
    try {
      const res = await fetchWithTimeout('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model,
          temperature: 0.7,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: 'You output strictly valid JSON matching the requested schema.' },
            { role: 'user', content: prompt }
          ]
        })
      });

      if (!res.ok) {
        const body = await res.text().catch(() => '');
        const err = new Error(`Groq (${model}) HTTP ${res.status}: ${body.slice(0, 180)}`);
        err.status = res.status;
        throw err;
      }

      const data = await res.json();
      const text = String(data?.choices?.[0]?.message?.content || '').trim();
      if (!text) {
        throw new Error(`Groq (${model}) returned empty content.`);
      }

      return { provider: 'groq', model, rawText: text };
    } catch (err) {
      lastErr = err;
      if (![404, 429, 500, 503].includes(err?.status)) {
        break;
      }
    }
  }
  throw lastErr || new Error('Groq request failed.');
}

async function generateQuizWithAi(params) {
  const providers = getConfiguredProviders();
  if (!providers.length) {
    const err = new Error('AI Quiz Generator is not configured on the server yet. Add GEMINI_API_KEY or GROQ_API_KEY in Render Environment Variables.');
    err.statusCode = 503;
    throw err;
  }

  const area = String(params.area || '').trim().slice(0, 140);
  if (area.length < 2) {
    const err = new Error('Enter a topic / area (at least 2 characters).');
    err.statusCode = 400;
    throw err;
  }

  const difficulty = VALID_DIFFICULTIES.includes(params.difficulty) ? params.difficulty : 'Intermediate';
  const audienceMaturity = VALID_MATURITIES.includes(params.audienceMaturity)
    ? params.audienceMaturity
    : 'Practitioners / Individual Contributors';
  const intention = INTENTION_GUIDES[params.intention] ? params.intention : 'Post-Training Assessment';
  const count = Math.min(20, Math.max(1, Math.floor(Number(params.count) || 5)));
  const optionCount = Math.min(5, Math.max(2, Math.floor(Number(params.optionCount) || 4)));
  const timerSeconds = Math.min(120, Math.max(10, Math.floor(Number(params.timerSeconds) || 20)));
  const language = ['English', 'Hinglish', 'Hindi'].includes(params.language) ? params.language : 'English';
  const contextNotes = String(params.contextNotes || '').trim().slice(0, 1200);

  const prompt = buildQuizPrompt({
    area,
    difficulty,
    audienceMaturity,
    intention,
    count,
    optionCount,
    timerSeconds,
    language,
    contextNotes
  });

  const errors = [];
  for (const provider of providers) {
    try {
      const result = provider === 'gemini' ? await callGemini(prompt) : await callGroq(prompt);
      const parsed = extractJsonObject(result.rawText);
      const questions = normalizeQuestions(parsed, optionCount, timerSeconds).slice(0, count);
      return {
        provider: result.provider,
        model: result.model,
        area,
        difficulty,
        audienceMaturity,
        intention,
        questions
      };
    } catch (err) {
      console.warn(`AI provider ${provider} failed:`, err.message);
      errors.push(`${provider}: ${err.message}`);
    }
  }

  const allRateLimited = errors.every((e) => e.includes('429'));
  const finalErr = new Error(
    allRateLimited
      ? 'Free AI engine is momentarily busy (rate limit). Wait 15 seconds and try again.'
      : `AI generation failed across configured providers. (${errors[0] || 'Unknown error'})`
  );
  finalErr.statusCode = allRateLimited ? 429 : 502;
  throw finalErr;
}

module.exports = {
  isAiConfigured,
  getConfiguredProviders,
  generateQuizWithAi,
  VALID_DIFFICULTIES,
  VALID_MATURITIES,
  INTENTION_GUIDES
};
