-- KB-03-002: Public match identity and sequence foundations

ALTER TABLE "Match"
  ADD CONSTRAINT "Match_publicId_nonempty"
  CHECK (length(btrim("publicId")) > 0);

ALTER TABLE "Match"
  ADD CONSTRAINT "Match_nextBallSeq_positive"
  CHECK ("nextBallSeq" >= 1);

ALTER TABLE "Match"
  ADD CONSTRAINT "Match_nextChatSeq_positive"
  CHECK ("nextChatSeq" >= 1);
