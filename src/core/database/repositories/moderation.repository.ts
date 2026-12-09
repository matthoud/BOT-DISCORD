import { Prisma } from '@prisma/client';
import type {
  AppealStatus,
  CaseType,
  ModerationCase,
  SanctionAction,
  SanctionAppeal,
  SanctionRule,
  Warning,
} from '@prisma/client';
import { prisma } from '../prisma';
import { ensureGuild, getGuildConfig, invalidateGuildConfig } from './guild.repository';

export interface CreateCaseInput {
  guildId: string;
  type: CaseType;
  targetId: string;
  targetTag: string;
  moderatorId: string;
  reason: string;
  /** Durée en secondes. */
  duration?: number | null;
  expiresAt?: Date | null;
  /** Faux pour un bannissement temporaire en attente de levée. */
  resolved?: boolean;
}

/** Crée un cas avec un numéro séquentiel propre au serveur (transaction atomique). */
export async function createCase(input: CreateCaseInput): Promise<ModerationCase> {
  await ensureGuild(input.guildId);
  const created = await prisma.$transaction(async (tx) => {
    const guild = await tx.guildConfig.update({
      where: { guildId: input.guildId },
      data: { caseCounter: { increment: 1 } },
      select: { caseCounter: true },
    });
    return tx.moderationCase.create({
      data: {
        guildId: input.guildId,
        caseNumber: guild.caseCounter,
        type: input.type,
        targetId: input.targetId,
        targetTag: input.targetTag,
        moderatorId: input.moderatorId,
        reason: input.reason,
        duration: input.duration ?? null,
        expiresAt: input.expiresAt ?? null,
        resolved: input.resolved ?? true,
      },
    });
  });
  // Le compteur de cas a changé : la configuration en cache (affichée par /config view) est périmée.
  invalidateGuildConfig(input.guildId);
  return created;
}

export async function listCases(
  guildId: string,
  targetId: string,
  skip: number,
  take: number,
): Promise<ModerationCase[]> {
  return prisma.moderationCase.findMany({
    where: { guildId, targetId },
    orderBy: { caseNumber: 'desc' },
    skip,
    take,
  });
}

export async function countCases(guildId: string, targetId: string): Promise<number> {
  return prisma.moderationCase.count({ where: { guildId, targetId } });
}

// --- Avertissements ---

export async function createWarning(data: {
  guildId: string;
  userId: string;
  moderatorId: string;
  reason: string;
  caseId: number;
}): Promise<Warning> {
  return prisma.warning.create({ data });
}

/**
 * Avertissements qui comptent : actifs et, si le serveur a fixé une durée de validité, assez récents.
 * La validité est appliquée à la lecture : changer la durée vaut aussi pour les avertissements passés,
 * et aucun avertissement n'est jamais modifié ni supprimé par son expiration.
 */
async function validWarnings(guildId: string, userId: string): Promise<Prisma.WarningWhereInput> {
  const { warningExpiryDays } = await getGuildConfig(guildId);
  return {
    guildId,
    userId,
    active: true,
    ...(warningExpiryDays > 0
      ? { createdAt: { gt: new Date(Date.now() - warningExpiryDays * 86_400_000) } }
      : {}),
  };
}

export async function listActiveWarnings(
  guildId: string,
  userId: string,
): Promise<WarningWithCase[]> {
  return prisma.warning.findMany({
    where: await validWarnings(guildId, userId),
    orderBy: { createdAt: 'desc' },
    include: { case: { select: { caseNumber: true } } },
  });
}

export type WarningWithCase = Warning & { case: { caseNumber: number } | null };

export async function countActiveWarnings(guildId: string, userId: string): Promise<number> {
  return prisma.warning.count({ where: await validWarnings(guildId, userId) });
}

/** Avertissements encore actifs mais expirés (ils ne comptent plus pour les sanctions). */
export async function countExpiredWarnings(guildId: string, userId: string): Promise<number> {
  const { warningExpiryDays } = await getGuildConfig(guildId);
  if (warningExpiryDays === 0) return 0;
  return prisma.warning.count({
    where: {
      guildId,
      userId,
      active: true,
      createdAt: { lte: new Date(Date.now() - warningExpiryDays * 86_400_000) },
    },
  });
}

/** Désactive l'avertissement lié à un cas (contestation acceptée). Vrai s'il était actif. */
export async function revokeWarningOfCase(caseId: number): Promise<boolean> {
  const result = await prisma.warning.updateMany({
    where: { caseId, active: true },
    data: { active: false },
  });
  return result.count > 0;
}

export async function getCase(guildId: string, caseId: number): Promise<ModerationCase | null> {
  return prisma.moderationCase.findFirst({ where: { id: caseId, guildId } });
}

/** Désactive tous les avertissements actifs du membre. Retourne le nombre concerné. */
export async function clearWarnings(guildId: string, userId: string): Promise<number> {
  const result = await prisma.warning.updateMany({
    where: { guildId, userId, active: true },
    data: { active: false },
  });
  return result.count;
}

// --- Bannissements temporaires ---

export async function findExpiredTempBans(now: Date): Promise<ModerationCase[]> {
  return prisma.moderationCase.findMany({
    where: { type: 'BAN', resolved: false, expiresAt: { lte: now } },
    orderBy: { expiresAt: 'asc' },
    take: 50,
  });
}

/** Marque comme levés les bannissements temporaires en attente d'un utilisateur. */
export async function resolvePendingBans(guildId: string, targetId: string): Promise<void> {
  await prisma.moderationCase.updateMany({
    where: { guildId, targetId, type: 'BAN', resolved: false },
    data: { resolved: true },
  });
}

// --- Sanctions automatiques ---

export async function listSanctionRules(guildId: string): Promise<SanctionRule[]> {
  return prisma.sanctionRule.findMany({ where: { guildId }, orderBy: { threshold: 'asc' } });
}

export async function findSanctionRule(
  guildId: string,
  threshold: number,
): Promise<SanctionRule | null> {
  return prisma.sanctionRule.findUnique({ where: { guildId_threshold: { guildId, threshold } } });
}

export async function upsertSanctionRule(
  guildId: string,
  threshold: number,
  action: SanctionAction,
  duration: number | null,
): Promise<SanctionRule> {
  await ensureGuild(guildId);
  return prisma.sanctionRule.upsert({
    where: { guildId_threshold: { guildId, threshold } },
    create: { guildId, threshold, action, duration },
    update: { action, duration },
  });
}

export async function deleteSanctionRule(guildId: string, threshold: number): Promise<boolean> {
  const result = await prisma.sanctionRule.deleteMany({ where: { guildId, threshold } });
  return result.count > 0;
}

// --- Contestations ---

export type AppealWithCase = SanctionAppeal & { case: ModerationCase };

/** Enregistre une contestation ; `null` si la sanction a déjà été contestée. */
export async function createAppeal(data: {
  guildId: string;
  caseId: number;
  userId: string;
  message: string;
}): Promise<SanctionAppeal | null> {
  try {
    return await prisma.sanctionAppeal.create({ data });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
      return null;
    throw error;
  }
}

/** Retire une contestation qui n'a pas pu être transmise au staff (le membre pourra recommencer). */
export async function deleteAppeal(id: number): Promise<void> {
  await prisma.sanctionAppeal.deleteMany({ where: { id, status: 'PENDING' } });
}

export async function findAppealByCase(caseId: number): Promise<SanctionAppeal | null> {
  return prisma.sanctionAppeal.findUnique({ where: { caseId } });
}

export async function getAppeal(guildId: string, id: number): Promise<AppealWithCase | null> {
  return prisma.sanctionAppeal.findFirst({ where: { id, guildId }, include: { case: true } });
}

export async function setAppealStaffMessage(
  id: number,
  staffChannelId: string,
  staffMessageId: string,
): Promise<void> {
  await prisma.sanctionAppeal.update({ where: { id }, data: { staffChannelId, staffMessageId } });
}

/**
 * Tranche une contestation en attente. Atomique : si deux membres du staff cliquent en même
 * temps, un seul obtient la décision (les autres reçoivent `false`).
 */
export async function decideAppeal(
  id: number,
  status: Exclude<AppealStatus, 'PENDING'>,
  handledById: string,
): Promise<boolean> {
  const result = await prisma.sanctionAppeal.updateMany({
    where: { id, status: 'PENDING' },
    data: { status, handledById, handledAt: new Date() },
  });
  return result.count > 0;
}

export async function setAppealOutcome(id: number, outcome: string): Promise<void> {
  await prisma.sanctionAppeal.update({ where: { id }, data: { outcome } });
}

export async function countPendingAppeals(guildId: string): Promise<number> {
  return prisma.sanctionAppeal.count({ where: { guildId, status: 'PENDING' } });
}
