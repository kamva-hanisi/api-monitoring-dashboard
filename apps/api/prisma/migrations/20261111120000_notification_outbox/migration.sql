CREATE TABLE "NotificationDelivery" (
  "id" TEXT NOT NULL,
  "incidentId" TEXT NOT NULL,
  "event" TEXT NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lockUntil" TIMESTAMP(3),
  "deliveredAt" TIMESTAMP(3),
  "lastError" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "NotificationDelivery_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "NotificationDelivery_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "Incident"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "NotificationDelivery_deliveredAt_nextAttemptAt_idx" ON "NotificationDelivery"("deliveredAt", "nextAttemptAt");
CREATE INDEX "NotificationDelivery_lockUntil_idx" ON "NotificationDelivery"("lockUntil");
