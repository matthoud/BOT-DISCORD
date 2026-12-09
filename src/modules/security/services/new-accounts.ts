import type { GuildMember } from 'discord.js';
import type { AccountRisk, SecurityConfig } from '@prisma/client';
import { logger } from '../../../core/logger';
import { reportIncident } from './incidents.service';
import { quarantineMember } from './quarantine.service';

const DAY_MS = 24 * 60 * 60 * 1000;
export const RISKS: AccountRisk[] = ['LOW', 'MEDIUM', 'HIGH'];

export const RISK_LABELS: Record<AccountRisk, string> = {
  LOW: 'faible',
  MEDIUM: 'moyen',
  HIGH: 'élevé',
};

export const NEW_ACCOUNT_RULE = 'Compte récent';

/**
 * Risque d'un compte selon les seules informations fiables fournies par Discord :
 * - élevé : compte créé il y a moins de 24 heures ;
 * - moyen : compte plus jeune que l'âge minimal configuré ;
 * - faible : compte de moins du double de cet âge, sans avatar personnalisé.
 * Ce n'est qu'un indice : il ne justifie jamais un bannissement.
 */
export function accountRisk(
  createdAt: Date,
  hasCustomAvatar: boolean,
  minDays: number,
  now = Date.now(),
): AccountRisk | null {
  if (minDays <= 0) return null;
  const age = now - createdAt.getTime();
  if (age < DAY_MS) return 'HIGH';
  if (age < minDays * DAY_MS) return 'MEDIUM';
  if (!hasCustomAvatar && age < 2 * minDays * DAY_MS) return 'LOW';
  return null;
}

export function isAtLeastRisk(risk: AccountRisk, threshold: AccountRisk | null): boolean {
  return threshold !== null && RISKS.indexOf(risk) >= RISKS.indexOf(threshold);
}

/** Compte « récent » au sens de l'anti-raid : plus jeune que l'âge minimal configuré (7 jours par défaut). */
export function isRecentAccount(createdAt: Date, minDays: number, now = Date.now()): boolean {
  return now - createdAt.getTime() < Math.max(minDays, 1) * DAY_MS;
}

function describeAge(createdAt: Date, now = Date.now()): string {
  const hours = Math.floor((now - createdAt.getTime()) / 3_600_000);
  return hours < 48 ? `${hours} heure(s)` : `${Math.floor(hours / 24)} jour(s)`;
}

/**
 * Examine un nouveau membre : signale au staff ou met en quarantaine un compte récent selon le
 * risque configuré. Retourne vrai si le membre a été mis en quarantaine.
 */
export async function screenNewMember(
  member: GuildMember,
  config: SecurityConfig,
): Promise<boolean> {
  const risk = accountRisk(
    member.user.createdAt,
    member.user.avatar !== null,
    config.newAccountMinDays,
  );
  if (!risk) return false;
  const quarantine = isAtLeastRisk(risk, config.newAccountQuarantineRisk);
  if (!quarantine && !isAtLeastRisk(risk, config.newAccountAlertRisk)) return false;

  const details = `Compte créé il y a ${describeAge(member.user.createdAt)} (risque ${RISK_LABELS[risk]}).`;
  if (quarantine && config.quarantineRoleId) {
    try {
      await quarantineMember({
        member,
        moderator: null,
        reason: `${NEW_ACCOUNT_RULE} : ${details}`,
        durationSeconds: null,
        rule: NEW_ACCOUNT_RULE,
      });
      return true;
    } catch (error) {
      logger.warn({ err: error, guildId: member.guild.id }, 'Compte récent non mis en quarantaine');
    }
  }
  await reportIncident(member.guild, {
    type: 'NEW_ACCOUNT',
    severity: risk === 'HIGH' ? 'IMPORTANT' : 'WARNING',
    userId: member.id,
    rule: NEW_ACCOUNT_RULE,
    action: quarantine
      ? 'Quarantaine impossible (rôle non configuré ou hors de portée) : à vérifier'
      : 'Aucune (signalement)',
    observed: !quarantine,
    details,
  });
  return false;
}
