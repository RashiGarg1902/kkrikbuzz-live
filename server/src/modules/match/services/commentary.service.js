import prisma from "../../../lib/prisma.js";

export class CommentaryPersistenceError extends Error {
  constructor(message, code = "COMMENTARY_PERSISTENCE_ERROR", cause) {
    super(message);
    this.name = "CommentaryPersistenceError";
    this.code = code;
    this.cause = cause;
  }
}

export async function persistAcceptedCommentary(
  { deliveryId, content = null, status = "GENERATED", model = null, errorMessage = null },
  db = prisma,
) {
  if (!deliveryId) {
    throw new CommentaryPersistenceError(
      "A delivery reference is required.",
      "INVALID_COMMENTARY_REFERENCE",
    );
  }
  if (!["GENERATED", "FAILED"].includes(status)) {
    throw new CommentaryPersistenceError(
      "Unsupported commentary status.",
      "INVALID_COMMENTARY_STATUS",
    );
  }
  if (status === "GENERATED" && (
    typeof content !== "string" ||
    content.trim().length === 0 ||
    content.length > 2000 ||
    /[\r\n]/.test(content)
  )) {
    throw new CommentaryPersistenceError(
      "Commentary content must be a single line containing 1-2000 characters.",
      "INVALID_COMMENTARY_CONTENT",
    );
  }

  return db.$transaction(async (tx) => {
    const delivery = await tx.delivery.findUnique({
      where: { id: deliveryId },
      include: { match: true },
    });
    if (!delivery) {
      throw new CommentaryPersistenceError(
        "Delivery not found.",
        "DELIVERY_NOT_FOUND",
      );
    }

    const existing = await tx.commentary.findUnique({
      where: { deliveryId },
    });
    if (existing?.status === "GENERATED") {
      return {
        commentary: existing,
        eventPublished: false,
      };
    }

    const commentary = await tx.commentary.upsert({
      where: { deliveryId },
      create: {
        deliveryId,
        content: status === "GENERATED" ? content.trim() : null,
        status,
        model,
        errorMessage: status === "FAILED"
          ? String(errorMessage ?? "AI commentary generation failed").slice(0, 500)
          : null,
      },
      update: {
        content: status === "GENERATED" ? content.trim() : null,
        status,
        model,
        errorMessage: status === "FAILED"
          ? String(errorMessage ?? "AI commentary generation failed").slice(0, 500)
          : null,
      },
    });

    if (status === "GENERATED") {
      const eventId = commentary.id;
      await tx.outboxEvent.create({
        data: {
          id: eventId,
          matchId: delivery.matchId,
          aggregateType: "Commentary",
          aggregateId: commentary.id,
          eventType: "CommentaryAccepted",
          payload: {
            eventId,
            eventVersion: 1,
            publicMatchId: delivery.match.publicId,
            commentaryId: commentary.id,
            deliveryId,
            deliverySeq: delivery.seq,
            content: commentary.content,
          },
        },
      });
    }

    return {
      commentary,
      eventPublished: status === "GENERATED",
    };
  });
}
