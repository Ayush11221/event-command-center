CREATE TABLE "OrganizerSubscription" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "userId" UUID NOT NULL,
  "planCode" VARCHAR(32) NOT NULL,
  "status" VARCHAR(24) NOT NULL DEFAULT 'ACTIVE',
  "amountInr" INTEGER NOT NULL,
  "currency" VARCHAR(8) NOT NULL DEFAULT 'INR',
  "paymentMethod" VARCHAR(24) NOT NULL,
  "paymentLast4" VARCHAR(32) NOT NULL,
  "receiptNumber" VARCHAR(40) NOT NULL,
  "idempotencyKeyHash" CHAR(64) NOT NULL,
  "workspaceBrandName" VARCHAR(120),
  "defaultSignatoryName" VARCHAR(100),
  "defaultSignatoryRole" VARCHAR(100),
  "activatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OrganizerSubscription_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OrganizerSubscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "OrganizerSubscription_plan_check" CHECK ("planCode" IN ('ORGANIZER_PRO', 'ORGANIZER_CAMPUS')),
  CONSTRAINT "OrganizerSubscription_status_check" CHECK ("status" IN ('ACTIVE')),
  CONSTRAINT "OrganizerSubscription_method_check" CHECK ("paymentMethod" IN ('CARD', 'UPI', 'LEGACY')),
  CONSTRAINT "OrganizerSubscription_amount_check" CHECK ("amountInr" >= 0)
);

CREATE UNIQUE INDEX "OrganizerSubscription_userId_key" ON "OrganizerSubscription"("userId");
CREATE UNIQUE INDEX "OrganizerSubscription_receiptNumber_key" ON "OrganizerSubscription"("receiptNumber");
CREATE INDEX "OrganizerSubscription_userId_idempotency_idx" ON "OrganizerSubscription"("userId", "idempotencyKeyHash");
