ALTER TABLE "Refund" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "RefundStatusChange" (
  "refundId" TEXT NOT NULL REFERENCES "Refund"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "version" INTEGER NOT NULL,
  "from" "RefundStatus" NOT NULL,
  "to" "RefundStatus" NOT NULL,
  "actorId" TEXT NOT NULL,
  "reason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("refundId", "version")
);
