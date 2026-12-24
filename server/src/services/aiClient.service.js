import { env } from '../config/env.js';
import { AppError } from '../utils/errors.js';

export function resolveAiProviderConfig(overrides = {}) {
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

export function isAiProviderConfigured(overrides = {}) {
  const { provider, apiKey } = resolveAiProviderConfig(overrides);
  return provider !== 'none' && Boolean(apiKey);
}

async function generateWithOpenAICompatible(
  endpoint,
  defaultModel,
  { systemPrompt, userPrompt, temperature = 0.3, maxTokens = 160 },
  { apiKey, model, timeoutMs },
  fetchImpl
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: model || defaultModel,
        temperature,
        max_tokens: maxTokens,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new AppError(
        `AI provider request failed (HTTP ${response.status})`,
        503,
        'AI_UNAVAILABLE'
      );
    }

    const body = await response.json();
    const choice = body?.choices?.[0];
    const content = choice?.message?.content;
    if (typeof content !== 'string' || !content.trim()) {
      const reason = choice?.finish_reason || 'empty';
      throw new AppError(
        `AI provider returned an empty response (${reason})`,
        503,
        'AI_INVALID_RESPONSE'
      );
    }

    return content.trim();
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    throw new AppError('AI provider request failed', 503, 'AI_UNAVAILABLE');
  } finally {
    clearTimeout(timer);
  }
}

async function generateWithGemini(
  { systemPrompt, userPrompt, temperature = 0.3, maxTokens = 160 },
  { apiKey, model, timeoutMs },
  fetchImpl
) {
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
          parts: [{ text: systemPrompt }],
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: userPrompt }],
          },
        ],
        generationConfig: {
          temperature,
          maxOutputTokens: maxTokens,
        },
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new AppError(
        `AI provider request failed (HTTP ${response.status})`,
        503,
        'AI_UNAVAILABLE'
      );
    }

    const body = await response.json();
    const candidate = body?.candidates?.[0];
    const content = candidate?.content?.parts?.[0]?.text;
    if (typeof content !== 'string' || !content.trim()) {
      const reason = candidate?.finishReason || 'empty';
      throw new AppError(
        `AI provider returned an empty response (${reason})`,
        503,
        'AI_INVALID_RESPONSE'
      );
    }

    return content.trim();
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    throw new AppError('AI provider request failed', 503, 'AI_UNAVAILABLE');
  } finally {
    clearTimeout(timer);
  }
}

export async function generateAiText(
  { systemPrompt, userPrompt, temperature = 0.3, maxTokens = 160 },
  options = {}
) {
  const config = resolveAiProviderConfig(options);
  const fetchImpl = options.fetchImpl ?? fetch;

  if (config.provider === 'none' || !config.apiKey) {
    throw new AppError('AI provider is not configured', 503, 'AI_UNAVAILABLE');
  }

  if (config.provider === 'groq') {
    return generateWithOpenAICompatible(
      'https://api.groq.com/openai/v1/chat/completions',
      'llama-3.1-8b-instant',
      { systemPrompt, userPrompt, temperature, maxTokens },
      config,
      fetchImpl
    );
  }

  if (config.provider === 'openai') {
    return generateWithOpenAICompatible(
      'https://api.openai.com/v1/chat/completions',
      'gpt-4o-mini',
      { systemPrompt, userPrompt, temperature, maxTokens },
      config,
      fetchImpl
    );
  }

  if (config.provider === 'gemini') {
    return generateWithGemini(
      { systemPrompt, userPrompt, temperature, maxTokens },
      config,
      fetchImpl
    );
  }

  throw new AppError('Unsupported AI provider', 503, 'AI_UNAVAILABLE');
}
