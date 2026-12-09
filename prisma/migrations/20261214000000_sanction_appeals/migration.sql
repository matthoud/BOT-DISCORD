-- CreateEnum
CREATE TYPE "AppealStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED');

-- AlterEnum
ALTER TYPE "CaseType" ADD VALUE 'REVOKE_WARNING';

-- AlterEnum


ALTER TYPE "SanctionAction" ADD VALUE 'WARNING_NOTICE';
ALTER TYPE "SanctionAction" ADD VALUE 'STAFF_ALERT';

-- AlterTable
ALTER TABLE "GuildConfig" ADD COLUMN     "appealChannelId" TEXT,
ADD COLUMN     "appealWindowDays" INTEGER NOT NULL DEFAULT 14,
ADD COLUMN     "warningExpiryDays" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "SanctionAppeal" (
    "id" SERIAL NOT NULL,
    "guildId" TEXT NOT NULL,
    "caseId" INTEGER NOT NULL,
    "userId" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "status" "AppealStatus" NOT NULL DEFAULT 'PENDING',
    "staffChannelId" TEXT,
    "staffMessageId" TEXT,
    "handledById" TEXT,
    "handledAt" TIMESTAMP(3),
    "outcome" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SanctionAppeal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SanctionAppeal_caseId_key" ON "SanctionAppeal"("caseId");

-- CreateIndex
CREATE INDEX "SanctionAppeal_guildId_status_idx" ON "SanctionAppeal"("guildId", "status");

-- AddForeignKey
ALTER TABLE "SanctionAppeal" ADD CONSTRAINT "SanctionAppeal_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "GuildConfig"("guildId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SanctionAppeal" ADD CONSTRAINT "SanctionAppeal_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "ModerationCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Réglages toujours cohérents.
ALTER TABLE "GuildConfig" ADD CONSTRAINT "GuildConfig_sanction_settings_check" CHECK ("warningExpiryDays" BETWEEN 0 AND 3650 AND "appealWindowDays" BETWEEN 1 AND 365);
ALTER TABLE "SanctionAppeal" ADD CONSTRAINT "SanctionAppeal_message_check" CHECK (char_length("message") BETWEEN 1 AND 1000);
