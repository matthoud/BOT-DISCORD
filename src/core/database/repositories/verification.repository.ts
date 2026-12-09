import type { MemberVerification, Prisma, VerificationConfig } from '@prisma/client';
import { CONFIG_CACHE_TTL_MS, TtlCache } from '../../../utils/cache';
import { prisma } from '../prisma';
import { ensureGuild } from './guild.repository';

const configCache = new TtlCache<string, VerificationConfig | null>(CONFIG_CACHE_TTL_MS);

export type VerificationConfigUpdate = Partial<Omit<VerificationConfig, 'guildId' | 'updatedAt'>>;

/** Réglages de vérification du serveur, ou `null` s'il ne l'a jamais configurée. */
export async function getVerificationConfig(guildId: string): Promise<VerificationConfig | null> {
  return configCache.getOrLoad(guildId, () =>
    prisma.verificationConfig.findUnique({ where: { guildId } }),
  );
}

export async function saveVerificationConfig(
  guildId: string,
  data: VerificationConfigUpdate,
): Promise<VerificationConfig> {
  await ensureGuild(guildId);
  const config = await prisma.verificationConfig.upsert({
    where: { guildId },
    create: { guildId, ...data },
    update: data,
  });
  configCache.set(guildId, config);
  return config;
}

/** Ouvre (ou rouvre, pour un membre qui revient) la vérification d'un membre. */
export async function startVerification(
  guildId: string,
  userId: string,
  expiresAt: Date | null,
): Promise<MemberVerification> {
  const now = new Date();
  return prisma.memberVerification.upsert({
    where: { guildId_userId: { guildId, userId } },
    create: { guildId, userId, joinedAt: now, expiresAt },
    update: { joinedAt: now, expiresAt, verifiedAt: null, expiredAt: null, kicked: false },
  });
}

export async function getVerification(
  guildId: string,
  userId: string,
): Promise<MemberVerification | null> {
  return prisma.memberVerification.findUnique({ where: { guildId_userId: { guildId, userId } } });
}

/**
 * Enregistre la validation d'un membre. Vrai si c'est cette demande qui l'a validé : deux clics
 * simultanés ne produisent qu'une validation. Un membre arrivé avant la mise en place de la
 * vérification (sans enregistrement) est validé aussi.
 */
export async function markVerified(guildId: string, userId: string): Promise<boolean> {
  const now = new Date();
  await prisma.memberVerification.createMany({
    data: [{ guildId, userId, joinedAt: now }],
    skipDuplicates: true,
  });
  const { count } = await prisma.memberVerification.updateMany({
    where: { guildId, userId, verifiedAt: null },
    data: { verifiedAt: now },
  });
  return count > 0;
}

/** Vérifications arrivées à échéance sans validation, y compris pendant un arrêt du bot. */
export async function findExpiredVerifications(
  now: Date,
  take = 50,
): Promise<MemberVerification[]> {
  return prisma.memberVerification.findMany({
    where: { verifiedAt: null, expiredAt: null, expiresAt: { lte: now } },
    orderBy: { expiresAt: 'asc' },
    take,
  });
}

/** Réserve le traitement d'une échéance : faux si elle a été traitée (ou validée) entre-temps. */
export async function claimExpiration(id: number): Promise<boolean> {
  const { count } = await prisma.memberVerification.updateMany({
    where: { id, verifiedAt: null, expiredAt: null },
    data: { expiredAt: new Date() },
  });
  return count > 0;
}

export async function markKicked(id: number): Promise<void> {
  await prisma.memberVerification.updateMany({ where: { id }, data: { kicked: true } });
}

export type VerificationStatus = 'pending' | 'verified' | 'expired';

function statusWhere(
  guildId: string,
  status: VerificationStatus | null,
): Prisma.MemberVerificationWhereInput {
  if (status === 'pending') return { guildId, verifiedAt: null, expiredAt: null };
  if (status === 'verified') return { guildId, verifiedAt: { not: null } };
  if (status === 'expired') return { guildId, verifiedAt: null, expiredAt: { not: null } };
  return { guildId };
}

export async function listVerifications(
  guildId: string,
  status: VerificationStatus | null,
  page: number,
  pageSize: number,
): Promise<MemberVerification[]> {
  return prisma.memberVerification.findMany({
    where: statusWhere(guildId, status),
    orderBy: { joinedAt: 'desc' },
    skip: page * pageSize,
    take: pageSize,
  });
}

export async function countVerifications(
  guildId: string,
  status: VerificationStatus | null,
): Promise<number> {
  return prisma.memberVerification.count({ where: statusWhere(guildId, status) });
}

/** Oublie les vérifications terminées depuis longtemps (validées ou arrivées à échéance). */
export async function pruneVerifications(before: Date): Promise<number> {
  const { count } = await prisma.memberVerification.deleteMany({
    where: {
      joinedAt: { lt: before },
      OR: [{ verifiedAt: { not: null } }, { expiredAt: { not: null } }],
    },
  });
  return count;
}
