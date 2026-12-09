-- CreateEnum
CREATE TYPE "SecurityLevel" AS ENUM ('NORMAL', 'VIGILANCE', 'ALERT', 'LOCKDOWN');

-- CreateEnum
CREATE TYPE "AccountRisk" AS ENUM ('LOW', 'MEDIUM', 'HIGH');

-- AlterTable
ALTER TABLE "SecurityConfig" ADD COLUMN     "antiRaidEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "level" "SecurityLevel" NOT NULL DEFAULT 'NORMAL',
ADD COLUMN     "levelSince" TIMESTAMP(3),
ADD COLUMN     "levelUntil" TIMESTAMP(3),
ADD COLUMN     "newAccountAlertRisk" "AccountRisk",
ADD COLUMN     "newAccountMinDays" INTEGER NOT NULL DEFAULT 7,
ADD COLUMN     "newAccountQuarantineRisk" "AccountRisk",
ADD COLUMN     "raidAutoEndMinutes" INTEGER NOT NULL DEFAULT 30,
ADD COLUMN     "raidJoinThreshold" INTEGER NOT NULL DEFAULT 10,
ADD COLUMN     "raidJoinWindowSeconds" INTEGER NOT NULL DEFAULT 30,
ADD COLUMN     "raidLockChannels" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "raidProtectedChannelIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "raidQuarantineNewcomers" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "raidRecentAccountThreshold" INTEGER NOT NULL DEFAULT 5,
ADD COLUMN     "raidSlowmodeSeconds" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "QuarantineRecord" ADD COLUMN     "rule" TEXT;

-- CreateTable
CREATE TABLE "RaidChannelSnapshot" (
    "id" SERIAL NOT NULL,
    "guildId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "previousSlowmode" INTEGER,
    "previousLock" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RaidChannelSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RaidChannelSnapshot_guildId_channelId_key" ON "RaidChannelSnapshot"("guildId", "channelId");

-- AddForeignKey
ALTER TABLE "RaidChannelSnapshot" ADD CONSTRAINT "RaidChannelSnapshot_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "GuildConfig"("guildId") ON DELETE CASCADE ON UPDATE CASCADE;


-- Réglages anti-raid toujours cohérents.
ALTER TABLE "SecurityConfig" ADD CONSTRAINT "SecurityConfig_raid_check" CHECK ("raidJoinThreshold" >= 2 AND "raidJoinWindowSeconds" BETWEEN 5 AND 3600 AND "raidRecentAccountThreshold" >= 0 AND "raidSlowmodeSeconds" BETWEEN 0 AND 21600 AND "raidAutoEndMinutes" >= 0 AND "newAccountMinDays" BETWEEN 0 AND 365);
