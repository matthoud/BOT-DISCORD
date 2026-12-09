import type { SanctionAction, SanctionRule } from '@prisma/client';
import type { Guild, GuildMember } from 'discord.js';
import { getGuildConfig } from '../../../core/database/repositories/guild.repository';
import {
  countActiveWarnings,
  findSanctionRule,
  listSanctionRules,
} from '../../../core/database/repositories/moderation.repository';
import { acceptsDirectMessages } from '../../../core/database/repositories/user.repository';
import { appEvents } from '../../../core/events/bus';
import { logger } from '../../../core/logger';
import { baseEmbed, Colors } from '../../../core/ui/embeds';
import { formatDuration } from '../../../utils/duration';
import { banUser, kickMember, timeoutMember, type ActionContext } from './moderation.service';

export const SANCTION_LABELS: Record<SanctionAction, string> = {
  WARNING_NOTICE: 'Avertissement renforcé',
  TIMEOUT: 'Exclusion temporaire',
  KICK: 'Expulsion',
  BAN: 'Bannissement',
  STAFF_ALERT: 'Intervention du staff',
};

/** Sanctions sans durée possible. */
export const NO_DURATION: ReadonlySet<SanctionAction> = new Set([
  'WARNING_NOTICE',
  'KICK',
  'STAFF_ALERT',
]);

/**
 * Échelle d'exemple du cahier des charges (installée seulement à la demande, par `/sanctions preset`).
 * Au 1er avertissement, rien de plus que l'avertissement lui-même.
 */
export const PRESET_RULES: {
  threshold: number;
  action: SanctionAction;
  duration: number | null;
}[] = [
  { threshold: 2, action: 'WARNING_NOTICE', duration: null },
  { threshold: 3, action: 'TIMEOUT', duration: 600 },
  { threshold: 4, action: 'TIMEOUT', duration: 3600 },
  { threshold: 5, action: 'STAFF_ALERT', duration: null },
];

export function describeRule(rule: Pick<SanctionRule, 'action' | 'duration'>): string {
  const duration = rule.duration ? ` de ${formatDuration(rule.duration)}` : '';
  const permanent = rule.action === 'BAN' && !rule.duration ? ' définitif' : '';
  return `${SANCTION_LABELS[rule.action]}${duration}${permanent}`;
}

/** Message privé de l'avertissement renforcé : rappel du nombre d'avertissements et étape suivante. */
async function sendStrongWarning(
  guild: Guild,
  member: GuildMember,
  count: number,
): Promise<boolean> {
  try {
    const [config, accepts, rules] = await Promise.all([
      getGuildConfig(guild.id),
      acceptsDirectMessages(member.id),
      listSanctionRules(guild.id),
    ]);
    if (!config.dmOnSanction || !accepts) return false;
    const next = rules.find((rule) => rule.threshold > count && rule.action !== 'WARNING_NOTICE');
    const embed = baseEmbed(Colors.error)
      .setTitle('⚠️ Avertissement renforcé')
      .setDescription(
        `Vous avez maintenant **${count} avertissements** sur le serveur **${guild.name}**. Merci de respecter le règlement.`,
      );
    if (next) {
      embed.addFields({
        name: 'Prochaine étape',
        value: `Au ${next.threshold}e avertissement : **${describeRule(next)}**.`,
      });
    }
    if (config.warningExpiryDays > 0) {
      embed.setFooter({
        text: `Un avertissement cesse de compter ${config.warningExpiryDays} jour(s) après avoir été donné.`,
      });
    }
    await member.send({ embeds: [embed] });
    return true;
  } catch {
    return false;
  }
}

/**
 * Après un avertissement, applique la sanction configurée pour le nombre d'avertissements atteint.
 * Retourne une phrase décrivant le résultat, ou `null` si aucune règle ne correspond.
 */
export async function applyAutomaticSanction(
  guild: Guild,
  member: GuildMember,
): Promise<string | null> {
  const count = await countActiveWarnings(guild.id, member.id);
  const rule = await findSanctionRule(guild.id, count);
  if (!rule) return null;

  const description = describeRule(rule);
  const outcome = await executeRule(guild, member, rule, count, description);
  appEvents.emit('automaticSanction', {
    guild,
    userId: member.id,
    warnings: count,
    sanction: description,
    outcome: outcome.replace(/^\S+ /u, '').replace(/\*\*/gu, ''),
    staff: rule.action === 'STAFF_ALERT',
  });
  return outcome;
}

async function executeRule(
  guild: Guild,
  member: GuildMember,
  rule: SanctionRule,
  count: number,
  description: string,
): Promise<string> {
  if (rule.action === 'STAFF_ALERT') {
    return `🚨 **Intervention du staff demandée** (${count} avertissements) : aucune sanction automatique, à vous de décider.`;
  }
  if (rule.action === 'WARNING_NOTICE') {
    const sent = await sendStrongWarning(guild, member, count);
    return sent
      ? `⚠️ **Avertissement renforcé** envoyé en message privé (${count} avertissements).`
      : `⚠️ Avertissement renforcé prévu (${count} avertissements), mais le message privé n'a pas pu être envoyé.`;
  }

  const me = guild.members.me ?? (await guild.members.fetchMe());
  const context: ActionContext = {
    guild,
    moderator: me.user,
    target: member.user,
    reason: `Sanction automatique : ${count} avertissement(s) actif(s)`,
  };

  // `moderatable`, `kickable` et `bannable` tiennent compte des permissions et de la hiérarchie du bot.
  const feasible =
    rule.action === 'TIMEOUT'
      ? member.moderatable
      : rule.action === 'KICK'
        ? member.kickable
        : member.bannable;
  if (!feasible) {
    return `⚠️ Sanction automatique prévue (${description}) mais impossible : permission manquante ou rôle du membre trop élevé.`;
  }

  try {
    if (rule.action === 'TIMEOUT') {
      await timeoutMember(context, member, rule.duration ?? 3600);
    } else if (rule.action === 'KICK') {
      await kickMember(context, member);
    } else {
      await banUser(context, { durationSeconds: rule.duration ?? undefined });
    }
    return `⚖️ Sanction automatique appliquée : **${description}** (${count} avertissements).`;
  } catch (error) {
    logger.error(
      { err: error, guildId: guild.id, ruleId: rule.id },
      'Échec d’une sanction automatique',
    );
    return `⚠️ La sanction automatique (${description}) a échoué.`;
  }
}
