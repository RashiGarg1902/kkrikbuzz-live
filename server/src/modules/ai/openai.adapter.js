import { config } from "../../config/index.js";

export class OpenAIAdapterError extends Error {
  constructor(message, code = "PROVIDER_ERROR", reason = "provider_error") {
    super(message);
    this.name = "OpenAIAdapterError";
    this.code = code;
    this.reason = reason;
  }
}

export function normalizeOpenAIError(error) {
  if (error instanceof OpenAIAdapterError) return error;
  if (error?.name === "AbortError") {
    return new OpenAIAdapterError("The AI provider timed out.", "PROVIDER_TIMEOUT", "timeout");
  }
  if (typeof error?.code === "string") {
    if (["ECONNRESET", "ENOTFOUND", "EAI_AGAIN", "ETIMEDOUT"].includes(error.code)) {
      return new OpenAIAdapterError("The AI provider is temporarily unavailable.", "NETWORK_ERROR", "network_error");
    }
  }
  return new OpenAIAdapterError("The AI provider request failed.", "PROVIDER_ERROR", "provider_error");
}

export function validateCommentaryText(value, maxLength = 200) {
  if (typeof value !== "string") {
    throw new OpenAIAdapterError("The provider returned invalid commentary.", "INVALID_RESPONSE", "invalid_response");
  }
  const text = value.trim();
  if (
    text.length === 0 ||
    text.length > maxLength ||
    /[\r\n]/.test(text)
  ) {
    throw new OpenAIAdapterError("The provider returned invalid commentary.", "INVALID_RESPONSE", "invalid_response");
  }
  return text;
}

export function createOpenAIAdapter({
  apiKey = config.ai.apiKey,
  timeoutMs = config.ai.timeoutMs,
  model = config.ai.model,
  baseUrl = config.ai.baseUrl,
  commentaryMaxLength = config.ai.commentaryMaxLength,
  fetchImpl = fetch,
} = {}) {
  async function chat(messages, { maxTokens = 200 } = {}) {
    if (!apiKey) {
      throw new OpenAIAdapterError("AI is not configured.", "AI_NOT_CONFIGURED", "not_configured");
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          messages,
          max_tokens: maxTokens,
          temperature: 0,
        }),
        signal: controller.signal,
      });

      if (response.status === 429) {
        throw new OpenAIAdapterError("The AI provider is rate limited.", "PROVIDER_RATE_LIMIT", "rate_limit");
      }
      if (response.status === 408) {
        throw new OpenAIAdapterError("The AI provider timed out.", "PROVIDER_TIMEOUT", "timeout");
      }
      if (response.status >= 500) {
        throw new OpenAIAdapterError("The AI provider is temporarily unavailable.", "PROVIDER_UNAVAILABLE", "provider_error");
      }
      if (response.status === 401 || response.status === 403) {
        throw new OpenAIAdapterError("AI provider authentication failed.", "PROVIDER_CONFIGURATION", "configuration_error");
      }
      if (response.status >= 400) {
        throw new OpenAIAdapterError("The AI provider rejected the request.", "PROVIDER_PERMANENT_ERROR", "permanent_error");
      }

      let payload;
      try {
        payload = await response.json();
      } catch {
        throw new OpenAIAdapterError("The provider returned invalid JSON.", "INVALID_RESPONSE", "invalid_response");
      }
      const text = payload?.choices?.[0]?.message?.content;
      if (typeof text !== "string") {
        throw new OpenAIAdapterError("The provider returned an invalid response.", "INVALID_RESPONSE", "invalid_response");
      }
      return { text: text.trim(), model };
    } catch (error) {
      throw normalizeOpenAIError(error);
    } finally {
      clearTimeout(timeout);
    }
  }

  return Object.freeze({
    async generateCommentary(deliveryFacts) {
      if (!deliveryFacts || typeof deliveryFacts !== "object") {
        throw new OpenAIAdapterError("Delivery facts are required.", "INVALID_PAYLOAD", "invalid_payload");
      }
      const result = await chat([
        {
          role: "system",
          content: "Write one concise cricket commentary line using only the supplied committed delivery facts. Do not invent statistics or context.",
        },
        { role: "user", content: JSON.stringify(deliveryFacts) },
      ], { maxTokens: 80 });
      return {
        ...result,
        text: validateCommentaryText(result.text, commentaryMaxLength),
      };
    },

    async generateAnswer({ question, facts }) {
      if (typeof question !== "string" || !question.trim()) {
        throw new OpenAIAdapterError("A question is required.", "INVALID_PAYLOAD", "invalid_payload");
      }
      const result = await chat([
        {
          role: "system",
          content: "Answer from the supplied match facts only. Never invent unavailable facts. If facts do not support an answer, say that the answer is unavailable.",
        },
        {
          role: "user",
          content: JSON.stringify({ question: question.trim(), facts }),
        },
      ], { maxTokens: 200 });
      return result;
    },
  });
}

export const openAIAdapter = createOpenAIAdapter();

export function createCommentaryPort(adapter) {
  if (!adapter || typeof adapter.generateCommentary !== "function") {
    throw new OpenAIAdapterError("Commentary adapter is required.", "AI_NOT_CONFIGURED", "not_configured");
  }
  return Object.freeze({
    generateCommentary: (deliveryFacts) => adapter.generateCommentary(deliveryFacts),
  });
}

export function createAskPort(adapter) {
  if (!adapter || typeof adapter.generateAnswer !== "function") {
    throw new OpenAIAdapterError("Ask adapter is required.", "AI_NOT_CONFIGURED", "not_configured");
  }
  return Object.freeze({
    generateAnswer: (input) => adapter.generateAnswer(input),
  });
}
