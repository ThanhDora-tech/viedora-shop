CREATE TABLE "RefundExecution" (
  "id" TEXT PRIMARY KEY,
  "refundId" TEXT NOT NULL UNIQUE REFERENCES "Refund"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "version" INTEGER NOT NULL,
  "orderId" TEXT NOT NULL UNIQUE,
  "allocationId" TEXT NOT NULL UNIQUE,
  "paymentId" TEXT NOT NULL,
  "amount" INTEGER NOT NULL CHECK ("amount" > 0),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "eventId" TEXT UNIQUE,
  "receivedAt" TIMESTAMP(3),
  CHECK (("eventId" IS NULL) = ("receivedAt" IS NULL))
);
