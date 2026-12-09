-- AlterEnum
ALTER TYPE "IncidentType" ADD VALUE 'BANNED_CONTENT';

-- AlterEnum


ALTER TYPE "SecurityRuleType" ADD VALUE 'BANNED_WORDS';
ALTER TYPE "SecurityRuleType" ADD VALUE 'FORBIDDEN_FILES';

-- AlterTable
ALTER TABLE "SecurityConfig" ADD COLUMN     "blockedExtensions" TEXT[] DEFAULT ARRAY['exe', 'scr', 'bat', 'cmd', 'com', 'msi', 'vbs', 'jar', 'ps1', 'pif', 'hta', 'lnk', 'reg']::TEXT[];

-- CreateTable
CREATE TABLE "SecurityBannedTerm" (
    "id" SERIAL NOT NULL,
    "guildId" TEXT NOT NULL,
    "term" TEXT NOT NULL,
    "partial" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SecurityBannedTerm_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SecurityBannedTerm_guildId_term_key" ON "SecurityBannedTerm"("guildId", "term");

-- AddForeignKey
ALTER TABLE "SecurityBannedTerm" ADD CONSTRAINT "SecurityBannedTerm_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "GuildConfig"("guildId") ON DELETE CASCADE ON UPDATE CASCADE;


-- Termes non vides et de longueur raisonnable.
ALTER TABLE "SecurityBannedTerm" ADD CONSTRAINT "SecurityBannedTerm_term_check" CHECK (char_length("term") BETWEEN 1 AND 100);
