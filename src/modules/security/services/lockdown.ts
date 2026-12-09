import {
  PermissionFlagsBits,
  type Guild,
  type GuildTextBasedChannel,
  type PermissionOverwriteOptions,
} from 'discord.js';
import type { SecurityConfig } from '@prisma/client';
import {
  deleteRaidSnapshot,
  listRaidSnapshots,
  saveRaidSnapshot,
} from '../../../core/database/repositories/security.repository';
import { logger } from '../../../core/logger';

/** Permissions d'écriture retirées à @everyone dans un salon verrouillé. */
export const LOCKED_PERMISSIONS = [
  'SendMessages',
  'SendMessagesInThreads',
  'CreatePublicThreads',
  'AddReactions',
] as const;
type LockedPermission = (typeof LOCKED_PERMISSIONS)[number];
type LockState = Record<LockedPermission, boolean | null>;

const REASON = 'Anti-raid : verrouillage';

function lockable(guild: Guild, channelId: string): GuildTextBasedChannel | null {
  const channel = guild.channels.cache.get(channelId);
  if (
    !channel ||
    channel.isThread() ||
    !channel.isTextBased() ||
    !('permissionOverwrites' in channel)
  )
    return null;
  return channel;
}

/** État actuel des permissions d'écriture de @everyone : autorisé, interdit ou hérité (`null`). */
export function readLockState(
  allow: { has(flag: bigint): boolean },
  deny: { has(flag: bigint): boolean },
): LockState {
  const state = {} as LockState;
  for (const name of LOCKED_PERMISSIONS) {
    const flag = PermissionFlagsBits[name];
    state[name] = allow.has(flag) ? true : deny.has(flag) ? false : null;
  }
  return state;
}

export interface LockdownReport {
  changed: number;
  failed: string[];
}

/**
 * Applique le mode lent et/ou l'interdiction d'écrire aux salons protégés. L'état d'origine de
 * chaque salon est enregistré en base avant toute modification, pour être restauré exactement.
 */
export async function applyLockdown(guild: Guild, config: SecurityConfig): Promise<LockdownReport> {
  const report: LockdownReport = { changed: 0, failed: [] };
  if (!config.raidLockChannels && config.raidSlowmodeSeconds === 0) return report;
  const me = guild.members.me ?? (await guild.members.fetchMe());
  for (const channelId of config.raidProtectedChannelIds) {
    const channel = lockable(guild, channelId);
    if (!channel || !('permissionOverwrites' in channel)) {
      report.failed.push(channelId);
      continue;
    }
    const perms = channel.permissionsFor(me);
    if (!perms.has([PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles])) {
      report.failed.push(channelId);
      continue;
    }
    const everyone = channel.permissionOverwrites.cache.get(guild.id);
    const previousLock = config.raidLockChannels
      ? JSON.stringify(
          everyone
            ? readLockState(everyone.allow, everyone.deny)
            : Object.fromEntries(LOCKED_PERMISSIONS.map((name) => [name, null])),
        )
      : null;
    const previousSlowmode =
      config.raidSlowmodeSeconds > 0 && 'rateLimitPerUser' in channel
        ? (channel.rateLimitPerUser ?? 0)
        : null;
    await saveRaidSnapshot(guild.id, channel.id, previousSlowmode, previousLock);
    try {
      if (config.raidLockChannels) {
        const deny = Object.fromEntries(
          LOCKED_PERMISSIONS.map((name) => [name, false]),
        ) as PermissionOverwriteOptions;
        await channel.permissionOverwrites.edit(guild.id, deny, { reason: REASON });
      }
      if (config.raidSlowmodeSeconds > 0 && 'setRateLimitPerUser' in channel) {
        await channel.setRateLimitPerUser(config.raidSlowmodeSeconds, REASON);
      }
      report.changed++;
    } catch (error) {
      logger.warn({ err: error, guildId: guild.id, channelId }, 'Salon non verrouillé');
      report.failed.push(channelId);
    }
  }
  return report;
}

/** Restaure chaque salon verrouillé dans son état d'origine. Un salon supprimé entre-temps est oublié. */
export async function releaseLockdown(guild: Guild): Promise<LockdownReport> {
  const report: LockdownReport = { changed: 0, failed: [] };
  for (const snapshot of await listRaidSnapshots(guild.id)) {
    const channel = guild.channels.cache.get(snapshot.channelId);
    if (!channel || channel.isThread() || !('permissionOverwrites' in channel)) {
      await deleteRaidSnapshot(snapshot.id);
      continue;
    }
    try {
      if (snapshot.previousLock) {
        const state = JSON.parse(snapshot.previousLock) as LockState;
        const restore = Object.fromEntries(
          LOCKED_PERMISSIONS.map((name) => [name, state[name] ?? null]),
        ) as PermissionOverwriteOptions;
        await channel.permissionOverwrites.edit(guild.id, restore, {
          reason: 'Anti-raid : fin du verrouillage',
        });
      }
      if (snapshot.previousSlowmode !== null && 'setRateLimitPerUser' in channel) {
        await channel.setRateLimitPerUser(
          snapshot.previousSlowmode,
          'Anti-raid : fin du verrouillage',
        );
      }
      await deleteRaidSnapshot(snapshot.id);
      report.changed++;
    } catch (error) {
      // L'état d'origine reste en base : la restauration sera retentée à la prochaine fin de raid.
      logger.warn(
        { err: error, guildId: guild.id, channelId: snapshot.channelId },
        'Salon non restauré',
      );
      report.failed.push(snapshot.channelId);
    }
  }
  return report;
}
