import { config } from "../../../config/index.js";

export class ChatModerationUnavailableError extends Error {
  constructor(reason) {
    super("Chat moderation is temporarily unavailable.");
    this.name = "ChatModerationUnavailableError";
    this.reason = reason;
  }
}

export const MODERATION_DECISION = Object.freeze({
  APPROVED: "approved",
  REJECTED: "rejected",
});

export function createModerationPort(moderator) {
  if (typeof moderator !== "function") {
    throw new ChatModerationUnavailableError("not_configured");
  }
  return Object.freeze({
    async moderate(content) {
      const decision = await moderator(content);
      if (decision?.flagged === true) {
        return { decision: MODERATION_DECISION.REJECTED, flagged: true };
      }
      if (decision?.flagged === false) {
        return { decision: MODERATION_DECISION.APPROVED, flagged: false };
      }
      throw new ChatModerationUnavailableError("invalid_response");
    },
  });
}

export function createChatModerator({
  apiKey = config.moderation.apiKey,
  timeoutMs = config.moderation.timeoutMs,
  fetchImpl = fetch,
} = {}) {
  return async function moderateChat(content) {
    if (!apiKey) throw new ChatModerationUnavailableError("not_configured");

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl("https://api.openai.com/v1/moderations", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ model: "omni-moderation-latest", input: content }),
        signal: controller.signal,
      });
      if (!response.ok) throw new ChatModerationUnavailableError("provider_error");

      let payload;
      try {
        payload = await response.json();
      } catch {
        throw new ChatModerationUnavailableError(
          controller.signal.aborted ? "timeout" : "invalid_response",
        );
      }
      if (
        !Array.isArray(payload?.results) ||
        payload.results.length !== 1 ||
        typeof payload.results[0]?.flagged !== "boolean"
      ) {
        throw new ChatModerationUnavailableError("invalid_response");
      }
      return { flagged: payload.results[0].flagged };
    } catch (error) {
      if (error instanceof ChatModerationUnavailableError) throw error;
      throw new ChatModerationUnavailableError(
        controller.signal.aborted ? "timeout" : "network_error",
      );
    } finally {
      clearTimeout(timeout);
    }
  };
}

export const moderateChat = createChatModerator();
