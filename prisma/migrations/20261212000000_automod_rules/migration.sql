-- CreateEnum
CREATE TYPE "SecurityRuleType" AS ENUM ('SPAM_RATE', 'SPAM_DUPLICATE', 'SPAM_EMOJI', 'SPAM_FLOOD', 'SPAM_LINKS', 'INVITES', 'LINK_BLACKLIST', 'LINK_PHISHING', 'MASS_MENTION');

-- CreateEnum
CREATE TYPE "RuleAction" AS ENUM ('OBSERVE', 'DELETE', 'WARN', 'TIMEOUT', 'QUARANTINE');

-- AlterTable
ALTER TABLE "SecurityConfig" ADD COLUMN     "allowedDomains" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "blockedDomains" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "SecurityRule" (
    "id" SERIAL NOT NULL,
    "guildId" TEXT NOT NULL,
    "type" "SecurityRuleType" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "action" "RuleAction" NOT NULL DEFAULT 'DELETE',
    "threshold" INTEGER,
    "windowSeconds" INTEGER,
    "timeoutSeconds" INTEGER NOT NULL DEFAULT 600,
    "exemptRoleIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "ignoredChannelIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SecurityRule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SecurityRule_guildId_type_key" ON "SecurityRule"("guildId", "type");

-- AddForeignKey
ALTER TABLE "SecurityRule" ADD CONSTRAINT "SecurityRule_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "GuildConfig"("guildId") ON DELETE CASCADE ON UPDATE CASCADE;


-- Seuils et durées toujours cohérents.
ALTER TABLE "SecurityRule" ADD CONSTRAINT "SecurityRule_values_check" CHECK (("threshold" IS NULL OR "threshold" BETWEEN 1 AND 1000) AND ("windowSeconds" IS NULL OR "windowSeconds" BETWEEN 1 AND 3600) AND "timeoutSeconds" BETWEEN 60 AND 2419200);
