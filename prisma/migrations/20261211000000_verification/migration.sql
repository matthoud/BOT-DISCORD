-- CreateTable
CREATE TABLE "VerificationConfig" (
    "guildId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "channelId" TEXT,
    "messageId" TEXT,
    "verifiedRoleId" TEXT,
    "unverifiedRoleId" TEXT,
    "timeoutMinutes" INTEGER NOT NULL DEFAULT 0,
    "kickOnTimeout" BOOLEAN NOT NULL DEFAULT false,
    "method" TEXT NOT NULL DEFAULT 'button',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VerificationConfig_pkey" PRIMARY KEY ("guildId")
);

-- CreateTable
CREATE TABLE "MemberVerification" (
    "id" SERIAL NOT NULL,
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),
    "verifiedAt" TIMESTAMP(3),
    "expiredAt" TIMESTAMP(3),
    "kicked" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "MemberVerification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MemberVerification_verifiedAt_expiredAt_expiresAt_idx" ON "MemberVerification"("verifiedAt", "expiredAt", "expiresAt");

-- CreateIndex
CREATE INDEX "MemberVerification_guildId_joinedAt_idx" ON "MemberVerification"("guildId", "joinedAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "MemberVerification_guildId_userId_key" ON "MemberVerification"("guildId", "userId");

-- AddForeignKey
ALTER TABLE "VerificationConfig" ADD CONSTRAINT "VerificationConfig_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "GuildConfig"("guildId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MemberVerification" ADD CONSTRAINT "MemberVerification_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "GuildConfig"("guildId") ON DELETE CASCADE ON UPDATE CASCADE;


-- Délai de vérification entre 0 et 30 jours.
ALTER TABLE "VerificationConfig" ADD CONSTRAINT "VerificationConfig_timeout_check" CHECK ("timeoutMinutes" BETWEEN 0 AND 43200);
