CREATE TABLE "User" (
 "id" TEXT PRIMARY KEY, "email" TEXT NOT NULL UNIQUE, "passwordHash" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "Session" (
 "tokenHash" TEXT PRIMARY KEY, "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
 "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "Session_expiresAt_idx" ON "Session"("expiresAt");
ALTER TABLE "Service" ALTER COLUMN "status" SET DEFAULT 'unknown';
UPDATE "Service" SET "status" = 'unknown';
ALTER TABLE "Service" ADD COLUMN "ownerId" TEXT REFERENCES "User"("id") ON DELETE CASCADE,
 ADD COLUMN "ingestionKeyHash" TEXT UNIQUE,
 ADD COLUMN "monitoringEnabled" BOOLEAN NOT NULL DEFAULT false,
 ADD COLUMN "intervalSeconds" INTEGER NOT NULL DEFAULT 60,
 ADD COLUMN "latencyThresholdMs" INTEGER NOT NULL DEFAULT 1000,
 ADD COLUMN "lastCheckedAt" TIMESTAMP(3),
 ADD COLUMN "nextCheckAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
CREATE INDEX "Service_ownerId_createdAt_idx" ON "Service"("ownerId", "createdAt");
DROP INDEX "Service_name_key";
CREATE UNIQUE INDEX "Service_ownerId_name_key" ON "Service"("ownerId", "name");
CREATE INDEX "Service_monitoringEnabled_nextCheckAt_idx" ON "Service"("monitoringEnabled", "nextCheckAt");
CREATE TABLE "Incident" (
 "id" TEXT PRIMARY KEY, "serviceId" TEXT NOT NULL REFERENCES "Service"("id") ON DELETE CASCADE,
 "kind" TEXT NOT NULL, "message" TEXT NOT NULL,
 "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "resolvedAt" TIMESTAMP(3), "acknowledgedAt" TIMESTAMP(3)
);
CREATE INDEX "Incident_serviceId_openedAt_idx" ON "Incident"("serviceId", "openedAt");
CREATE INDEX "Incident_resolvedAt_openedAt_idx" ON "Incident"("resolvedAt", "openedAt");
