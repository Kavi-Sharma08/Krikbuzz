import { ModerationStatus } from '@prisma/client';
import { env } from '../config/env.js';
import { AppError } from '../utils/errors.js';

const GEMINI_MODERATION_PROMPT = `You are a strict live-sports chat moderator.
Classify the user message for:
1. Abusive language / profanity
2. Personal attacks or harassment
3. Hate speech
4. Threats or encouragement of violence
5. Sexual harassment
6. Spam or repeated disruptive content

Respond ONLY with valid JSON: {"flagged": boolean, "category": string | null}.`;

function resolveProviderConfig(overrides = {}) {
  const provider = overrides.provider ?? env.AI_MODERATION_PROVIDER;
  const timeoutMs = overrides.timeoutMs ?? env.AI_MODERATION_TIMEOUT_MS;
  const model = overrides.model ?? env.AI_MODERATION_MODEL;

  let apiKey = overrides.apiKey ?? env.AI_MODERATION_API_KEY;
  if (!apiKey) {
    if (provider === 'openai') {
      apiKey = process.env.OPENAI_API_KEY || '';
    } else if (provider === 'gemini') {
      apiKey = process.env.GEMINI_API_KEY || '';
    } else if (provider === 'groq') {
      apiKey = process.env.GROQ_API_KEY || '';
    }
  }

  return { provider, apiKey, model, timeoutMs };
}

async function moderateWithOpenAI(text, { apiKey, model, timeoutMs }, fetchImpl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl('https://api.openai.com/v1/moderations', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: model || 'omni-moderation-latest',
        input: text,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new AppError(
        'Moderation service unavailable',
        503,
        'MODERATION_UNAVAILABLE'
      );
    }

    const body = await response.json();
    const result = body?.results?.[0];
    if (typeof result?.flagged !== 'boolean') {
      throw new AppError(
        'Moderation service unavailable',
        503,
        'MODERATION_UNAVAILABLE'
      );
    }

    if (result.flagged) {
      const flaggedCategories = Object.entries(result.categories || {})
        .filter(([, isFlagged]) => Boolean(isFlagged))
        .map(([name]) => name);
      return {
        approved: false,
        status: ModerationStatus.FLAGGED,
        reason: flaggedCategories[0] || 'policy_violation',
      };
    }

    return {
      approved: true,
      status: ModerationStatus.APPROVED,
      reason: null,
    };
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    throw new AppError(
      'Moderation service unavailable',
      503,
      'MODERATION_UNAVAILABLE'
    );
  } finally {
    clearTimeout(timer);
  }
}

async function moderateWithGemini(text, { apiKey, model, timeoutMs }, fetchImpl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const targetModel = model || 'gemini-2.5-flash';

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      targetModel
    )}:generateContent`;
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: GEMINI_MODERATION_PROMPT }],
        },
        contents: [
          {
            role: 'user',
            parts: [{ text }],
          },
        ],
        generationConfig: {
          temperature: 0,
          responseMimeType: 'application/json',
        },
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new AppError(
        'Moderation service unavailable',
        503,
        'MODERATION_UNAVAILABLE'
      );
    }

    const body = await response.json();
    const rawText = body?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      throw new AppError(
        'Moderation service unavailable',
        503,
        'MODERATION_UNAVAILABLE'
      );
    }

    const parsed = JSON.parse(rawText);
    if (typeof parsed?.flagged !== 'boolean') {
      throw new AppError(
        'Moderation service unavailable',
        503,
        'MODERATION_UNAVAILABLE'
      );
    }

    if (parsed.flagged) {
      return {
        approved: false,
        status: ModerationStatus.FLAGGED,
        reason: parsed.category || 'policy_violation',
      };
    }

    return {
      approved: true,
      status: ModerationStatus.APPROVED,
      reason: null,
    };
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    throw new AppError(
      'Moderation service unavailable',
      503,
      'MODERATION_UNAVAILABLE'
    );
  } finally {
    clearTimeout(timer);
  }
}

async function moderateWithGroq(text, { apiKey, model, timeoutMs }, fetchImpl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const targetModel = model || 'llama-3.1-8b-instant';

  try {
    const response = await fetchImpl(
      'https://api.groq.com/openai/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: targetModel,
          temperature: 0,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: GEMINI_MODERATION_PROMPT },
            { role: 'user', content: text },
          ],
        }),
        signal: controller.signal,
      }
    );

    if (!response.ok) {
      throw new AppError(
        'Moderation service unavailable',
        503,
        'MODERATION_UNAVAILABLE'
      );
    }

    const body = await response.json();
    const rawText = body?.choices?.[0]?.message?.content;
    if (!rawText) {
      throw new AppError(
        'Moderation service unavailable',
        503,
        'MODERATION_UNAVAILABLE'
      );
    }

    const parsed = JSON.parse(rawText);
    if (typeof parsed?.flagged !== 'boolean') {
      throw new AppError(
        'Moderation service unavailable',
        503,
        'MODERATION_UNAVAILABLE'
      );
    }

    if (parsed.flagged) {
      return {
        approved: false,
        status: ModerationStatus.FLAGGED,
        reason: parsed.category || 'policy_violation',
      };
    }

    return {
      approved: true,
      status: ModerationStatus.APPROVED,
      reason: null,
    };
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    throw new AppError(
      'Moderation service unavailable',
      503,
      'MODERATION_UNAVAILABLE'
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function moderateChatMessage(text, options = {}) {
  const config = resolveProviderConfig(options);
  const fetchImpl = options.fetchImpl ?? fetch;

  if (config.provider === 'none' || !config.apiKey) {
    throw new AppError(
      'AI moderation provider is not configured',
      503,
      'MODERATION_UNAVAILABLE'
    );
  }

  if (config.provider === 'openai') {
    return moderateWithOpenAI(text, config, fetchImpl);
  }

  if (config.provider === 'gemini') {
    return moderateWithGemini(text, config, fetchImpl);
  }

  if (config.provider === 'groq') {
    return moderateWithGroq(text, config, fetchImpl);
  }

  throw new AppError(
    'Unsupported AI moderation provider',
    503,
    'MODERATION_UNAVAILABLE'
  );
}
