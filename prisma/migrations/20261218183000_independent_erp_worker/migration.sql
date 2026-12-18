-- Only the dedicated worker may recover jobs which it owns.
ALTER TABLE "ErpSyncLog" ADD COLUMN "managedByWorker" BOOLEAN NOT NULL DEFAULT false;
