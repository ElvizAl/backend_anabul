BEGIN;

ALTER TABLE "sessions"
  ADD COLUMN "deviceName" TEXT,
  ADD COLUMN "ipAddress" TEXT,
  ADD COLUMN "platform" TEXT,
  ADD COLUMN "userAgent" TEXT;

CREATE TABLE "login_attempts" (
    "id" SERIAL NOT NULL,
    "accountKey" TEXT NOT NULL,
    "userId" TEXT,
    "success" BOOLEAN NOT NULL,
    "deviceName" TEXT,
    "platform" TEXT,
    "userAgent" TEXT,
    "ipAddress" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "login_attempts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "login_attempts_userId_fkey" FOREIGN KEY ("userId")
        REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "login_attempts_userId_id_idx" ON "login_attempts"("userId", "id");
CREATE INDEX "login_attempts_accountKey_id_idx" ON "login_attempts"("accountKey", "id");
CREATE INDEX "login_attempts_createdAt_idx" ON "login_attempts"("createdAt");

COMMIT;
