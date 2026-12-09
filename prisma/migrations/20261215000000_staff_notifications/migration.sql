-- AlterTable
ALTER TABLE "SecurityConfig" ADD COLUMN     "alertRoleId" TEXT,
ADD COLUMN     "alertRoleMinSeverity" "IncidentSeverity" NOT NULL DEFAULT 'IMPORTANT',
ADD COLUMN     "summaryHour" INTEGER,
ADD COLUMN     "summaryLastDate" TEXT;


-- Heure du résumé toujours valide.
ALTER TABLE "SecurityConfig" ADD CONSTRAINT "SecurityConfig_summaryHour_check" CHECK ("summaryHour" IS NULL OR "summaryHour" BETWEEN 0 AND 23);
