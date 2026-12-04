ALTER TABLE "Service"
    ADD COLUMN "availabilityTargetBps" INTEGER NOT NULL DEFAULT 9990,
    ADD CONSTRAINT "Service_availabilityTargetBps_check"
        CHECK ("availabilityTargetBps" BETWEEN 1 AND 10000);
