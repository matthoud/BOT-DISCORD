import type { Client, Guild, GuildMember } from 'discord.js';
import type { IncidentSeverity, SecurityConfig, SecurityLevel } from '@prisma/client';
import {
  findExpiredSecurityLevels,
  getActiveQuarantine,
  getSecurityConfig,
  listActiveQuarantinesByRule,
  listRaidSnapshots,
  updateSecurityConfig,
} from '../../../core/database/repositories/security.repository';
import { isModuleEnabled } from '../../../core/database/repositories/module.repository';
import { logger } from '../../../core/logger';
import { reportIncident } from './incidents.service';
import { MODULE_ID } from './labels';
import { applyLockdown, releaseLockdown, type LockdownReport } from './lockdown';
import { isRecentAccount, screenNewMember } from './new-accounts';
import { quarantineMember, releaseMember } from './quarantine.service';

export const RAID_RULE = 'Anti-raid';
export const LEVELS: SecurityLevel[] = ['NORMAL', 'VIGILANCE', 'ALERT', 'LOCKDOWN'];

export const LEVEL_LABELS: Record<SecurityLevel, { name: string; emoji: string }> = {
  NORMAL: { name: 'Normal', emoji: '🟢' },
  VIGILANCE: { name: 'Vigilance', emoji: '🟡' },
  ALERT: { name: 'Alerte', emoji: '🟠' },
  LOCKDOWN: { name: 'Verrouillage', emoji: '🔴' },
};

const LEVEL_SEVERITY: Record<SecurityLevel, IncidentSeverity> = {
  NORMAL: 'INFO',
  VIGILANCE: 'WARNING',
  ALERT: 'IMPORTANT',
  LOCKDOWN: 'CRITICAL',
};

export const rank = (level: SecurityLevel): number => LEVELS.indexOf(level);

/* ---------------------------------------------------------- Fenêtre d'arrivées */

interface JoinEntry {
  at: number;
  userId: string;
  recent: boolean;
}

export interface JoinStats {
  total: number;
  recent: number;
  userIds: string[];
}

/** Arrivées récentes par serveur, en mémoire : une fenêtre de quelques secondes à une heure. */
const windows = new Map<string, JoinEntry[]>();

/** Enregistre une arrivée et retourne les arrivées encore dans la fenêtre. */
export function recordJoin(guildId: string, entry: JoinEntry, windowSeconds: number): JoinStats {
  const kept = (windows.get(guildId) ?? []).filter(
    (join) => entry.at - join.at < windowSeconds * 1000,
  );
  kept.push(entry);
  windows.set(guildId, kept);
  return {
    total: kept.length,
    recent: kept.filter((join) => join.recent).length,
    userIds: kept.map((join) => join.userId),
  };
}

export function resetJoinWindow(guildId?: string): void {
  if (guildId) windows.delete(guildId);
  else windows.clear();
}

/**
 * Niveau correspondant aux arrivées : la moitié du seuil donne la vigilance, le seuil l'alerte,
 * le double du seuil le verrouillage. Le seuil de comptes récents déclenche aussi l'alerte.
 */
export function targetLevel(
  stats: Pick<JoinStats, 'total' | 'recent'>,
  config: Pick<SecurityConfig, 'raidJoinThreshold' | 'raidRecentAccountThreshold'>,
): SecurityLevel {
  const threshold = config.raidJoinThreshold;
  const recentThreshold = config.raidRecentAccountThreshold;
  if (stats.total >= threshold * 2) return 'LOCKDOWN';
  if (stats.total >= threshold || (recentThreshold > 0 && stats.recent >= recentThreshold))
    return 'ALERT';
  if (
    stats.total >= Math.ceil(threshold / 2) ||
    (recentThreshold > 0 && stats.recent >= Math.ceil(recentThreshold / 2))
  ) {
    return 'VIGILANCE';
  }
  return 'NORMAL';
}

/* ----------------------------------------------------------- Ordonnancement */

const queues = new Map<string, Promise<unknown>>();

/** Traite les arrivées d'un même serveur une par une : deux arrivées simultanées ne déclenchent pas deux escalades. */
function serialize<T>(guildId: string, task: () => Promise<T>): Promise<T> {
  const previous = queues.get(guildId) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(task);
  queues.set(
    guildId,
    next.finally(() => {
      if (queues.get(guildId) === next) queues.delete(guildId);
    }),
  );
  return next;
}

/* ------------------------------------------------------------------- Niveaux */

function untilFrom(
  config: Pick<SecurityConfig, 'raidAutoEndMinutes'>,
  now = Date.now(),
): Date | null {
  return config.raidAutoEndMinutes > 0 ? new Date(now + config.raidAutoEndMinutes * 60_000) : null;
}

async function quarantineForRaid(guild: Guild, userIds: string[]): Promise<number> {
  let count = 0;
  for (const userId of userIds) {
    if (await getActiveQuarantine(guild.id, userId)) continue;
    const member = await guild.members.fetch(userId).catch(() => null);
    if (!member || member.user.bot) continue;
    try {
      await quarantineMember({
        member,
        moderator: null,
        reason: 'Arrivée pendant un raid',
        durationSeconds: null,
        rule: RAID_RULE,
      });
      count++;
    } catch (error) {
      logger.warn(
        { err: error, guildId: guild.id, userId },
        'Arrivant non mis en quarantaine pendant un raid',
      );
    }
  }
  return count;
}

function describeLockdown(report: LockdownReport, config: SecurityConfig): string | null {
  if (!config.raidLockChannels && config.raidSlowmodeSeconds === 0) return null;
  const what = [
    config.raidLockChannels ? 'écriture bloquée' : null,
    config.raidSlowmodeSeconds > 0 ? `mode lent ${config.raidSlowmodeSeconds} s` : null,
  ]
    .filter(Boolean)
    .join(' et ');
  return `${what} sur ${report.changed} salon(s)${report.failed.length > 0 ? ` (${report.failed.length} en échec)` : ''}`;
}

/**
 * Passe le serveur à un niveau donné et applique les actions configurées pour ce niveau.
 * `by` désigne le membre du staff qui l'a demandé ; `null` pour une détection automatique.
 */
export async function setLevel(
  guild: Guild,
  level: SecurityLevel,
  options: { by: GuildMember | null; stats?: JoinStats },
): Promise<SecurityConfig> {
  const before = await getSecurityConfig(guild.id);
  const config = await updateSecurityConfig(guild.id, {
    level,
    levelSince: new Date(),
    levelUntil: untilFrom(before),
  });
  const actions: string[] = [];

  if (rank(level) >= rank('ALERT') && config.raidQuarantineNewcomers && options.stats) {
    const count = await quarantineForRaid(guild, options.stats.userIds);
    if (count > 0) actions.push(`${count} arrivant(s) mis en quarantaine`);
  }
  if (level === 'LOCKDOWN') {
    const lockdown = describeLockdown(await applyLockdown(guild, config), config);
    if (lockdown) actions.push(lockdown);
  } else if (rank(before.level) === rank('LOCKDOWN')) {
    // Retour en dessous du verrouillage : les salons retrouvent leur état d'origine.
    await releaseLockdown(guild);
    actions.push('salons restaurés');
  }

  const label = LEVEL_LABELS[level];
  await reportIncident(guild, {
    type: 'RAID',
    severity: LEVEL_SEVERITY[level],
    userId: null,
    rule: options.by
      ? `Niveau ${label.name} réglé manuellement`
      : `${RAID_RULE} : ${options.stats?.total ?? 0} arrivée(s) en ${config.raidJoinWindowSeconds} s, dont ${options.stats?.recent ?? 0} compte(s) récent(s)`,
    action: actions.length > 0 ? actions.join(' ; ') : 'Aucune action automatique (surveillance)',
    observed: actions.length === 0,
    details: `${label.emoji} Niveau de sécurité : ${label.name}${options.by ? `, par ${options.by.user.tag}` : ''}.${
      config.levelUntil ? '' : ' Fin manuelle : `/security raid-end`.'
    }`,
  });
  return config;
}

export interface EndReport {
  previous: SecurityLevel;
  lockdown: LockdownReport;
  released: number;
}

/** Revient au niveau normal : salons restaurés, et quarantaines anti-raid levées si demandé. */
export async function endRaid(
  guild: Guild,
  by: GuildMember | null,
  releaseQuarantines: boolean,
): Promise<EndReport> {
  const before = await getSecurityConfig(guild.id);
  await updateSecurityConfig(guild.id, {
    level: 'NORMAL',
    levelSince: new Date(),
    levelUntil: null,
  });
  resetJoinWindow(guild.id);
  const lockdown = await releaseLockdown(guild);
  let released = 0;
  if (releaseQuarantines) {
    for (const record of await listActiveQuarantinesByRule(guild.id, RAID_RULE)) {
      try {
        if (await releaseMember(guild, record.userId, by, 'Fin du raid')) released++;
      } catch (error) {
        logger.warn(
          { err: error, guildId: guild.id, userId: record.userId },
          'Quarantaine anti-raid non levée',
        );
      }
    }
  }
  if (before.level !== 'NORMAL') {
    await reportIncident(guild, {
      type: 'RAID',
      severity: 'INFO',
      userId: null,
      rule: by ? 'Fin du raid demandée par le staff' : 'Fin automatique après une période de calme',
      action: [
        `retour au niveau normal (depuis ${LEVEL_LABELS[before.level].name})`,
        lockdown.changed > 0 ? `${lockdown.changed} salon(s) restauré(s)` : null,
        lockdown.failed.length > 0
          ? `${lockdown.failed.length} salon(s) à restaurer à la main`
          : null,
        released > 0 ? `${released} quarantaine(s) levée(s)` : null,
      ]
        .filter(Boolean)
        .join(' ; '),
      details: by ? `Par ${by.user.tag}.` : '',
    });
  }
  return { previous: before.level, lockdown, released };
}

/* ------------------------------------------------------------------- Arrivées */

/**
 * Point d'entrée à chaque arrivée : contrôle du compte (comptes récents), puis détection de raid.
 * Les arrivées d'un même serveur sont traitées une par une.
 */
export function handleMemberJoin(member: GuildMember): Promise<void> {
  return serialize(member.guild.id, async () => {
    if (member.user.bot || !(await isModuleEnabled(member.guild.id, MODULE_ID))) return;
    let config = await getSecurityConfig(member.guild.id);
    const quarantined = await screenNewMember(member, config);
    if (!config.antiRaidEnabled) return;

    const stats = recordJoin(
      member.guild.id,
      {
        at: Date.now(),
        userId: member.id,
        recent: isRecentAccount(member.user.createdAt, config.newAccountMinDays),
      },
      config.raidJoinWindowSeconds,
    );
    const target = targetLevel(stats, config);
    if (rank(target) > rank(config.level)) {
      config = await setLevel(member.guild, target, { by: null, stats });
      return;
    }
    if (rank(config.level) >= rank('ALERT')) {
      // Les arrivées continuent : la fin automatique est repoussée.
      if (config.levelUntil)
        await updateSecurityConfig(member.guild.id, { levelUntil: untilFrom(config) });
      if (config.raidQuarantineNewcomers && !quarantined)
        await quarantineForRaid(member.guild, [member.id]);
    }
  });
}

/** Tâche périodique : fin automatique des niveaux échus, et restauration des salons encore verrouillés. */
export async function processSecurityLevels(client: Client): Promise<void> {
  for (const config of await findExpiredSecurityLevels(new Date())) {
    const guild = client.guilds.cache.get(config.guildId);
    if (!guild?.available) continue;
    try {
      await serialize(guild.id, () => endRaid(guild, null, false));
    } catch (error) {
      logger.warn({ err: error, guildId: guild.id }, 'Fin automatique du raid incomplète');
    }
  }
}

/** Salons restés verrouillés alors que le serveur est revenu à la normale (restauration en échec). */
export async function pendingRestorations(guildId: string): Promise<number> {
  const config = await getSecurityConfig(guildId);
  return config.level === 'LOCKDOWN' ? 0 : (await listRaidSnapshots(guildId)).length;
}

/** Réglage manuel du niveau par le staff, traité dans l'ordre avec les arrivées en cours. */
export function setLevelManually(
  guild: Guild,
  level: SecurityLevel,
  by: GuildMember,
): Promise<SecurityConfig> {
  return serialize(guild.id, () => setLevel(guild, level, { by }));
}

/** Fin du raid demandée par le staff, traitée dans l'ordre avec les arrivées en cours. */
export function endRaidManually(
  guild: Guild,
  by: GuildMember,
  releaseQuarantines: boolean,
): Promise<EndReport> {
  return serialize(guild.id, () => endRaid(guild, by, releaseQuarantines));
}
