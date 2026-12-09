import type { GuildConfig, ModerationCase, SanctionAppeal } from '@prisma/client';
import { PermissionFlagsBits, type Guild, type User } from 'discord.js';
import { getGuildConfig } from '../../../core/database/repositories/guild.repository';
import {
  createAppeal,
  deleteAppeal,
  findAppealByCase,
  getCase,
  revokeWarningOfCase,
  setAppealStaffMessage,
} from '../../../core/database/repositories/moderation.repository';
import { BotError } from '../../../core/errors/BotError';
import { logger } from '../../../core/logger';
import { baseEmbed, Colors } from '../../../core/ui/embeds';
import { timestamp } from '../../../utils/format';
import {
  appealDeadline,
  appealDecisionComponents,
  APPEALABLE,
  buildAppealEmbed,
} from './appeal.presenter';
import { CASE_STYLES } from './case.presenter';
import { recordCase, removeTimeout, unbanUser, type ActionContext } from './moderation.service';

/** Permissions dont le bot a besoin dans le salon des contestations. */
export const APPEAL_CHANNEL_PERMISSIONS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.EmbedLinks,
];

/**
 * Vérifie qu'un utilisateur peut contester un cas : c'est bien lui qui a été sanctionné, la
 * sanction est contestable, le délai n'est pas écoulé et elle n'a pas déjà été contestée.
 */
export async function assertCanAppeal(
  guild: Guild,
  caseId: number,
  userId: string,
  now = Date.now(),
): Promise<{ config: GuildConfig; moderationCase: ModerationCase }> {
  const moderationCase = Number.isInteger(caseId) ? await getCase(guild.id, caseId) : null;
  // Même réponse si le cas n'existe pas ou vise quelqu'un d'autre : rien n'est révélé.
  if (!moderationCase || moderationCase.targetId !== userId) {
    throw new BotError('Sanction introuvable.');
  }
  if (!APPEALABLE.has(moderationCase.type)) {
    throw new BotError('Cette sanction ne peut pas être contestée.');
  }
  const config = await getGuildConfig(guild.id);
  if (!config.appealChannelId) {
    throw new BotError(`Le serveur **${guild.name}** n'accepte plus les contestations.`);
  }
  if (now >= appealDeadline(config, moderationCase).getTime()) {
    throw new BotError(
      `Le délai de contestation est écoulé (${config.appealWindowDays} jour(s) après la sanction).`,
    );
  }
  if (await findAppealByCase(moderationCase.id)) {
    throw new BotError('Vous avez déjà contesté cette sanction. Le staff vous répondra.');
  }
  return { config, moderationCase };
}

/**
 * Enregistre la contestation puis la publie dans le salon du staff. Si la publication est
 * impossible, la contestation est retirée : sinon personne ne la verrait jamais, et le membre ne
 * pourrait plus en déposer une autre.
 */
export async function submitAppeal(
  guild: Guild,
  caseId: number,
  user: User,
  message: string,
): Promise<SanctionAppeal> {
  const { config, moderationCase } = await assertCanAppeal(guild, caseId, user.id);
  const appeal = await createAppeal({
    guildId: guild.id,
    caseId: moderationCase.id,
    userId: user.id,
    message,
  });
  if (!appeal)
    throw new BotError('Vous avez déjà contesté cette sanction. Le staff vous répondra.');

  const channel = config.appealChannelId
    ? guild.channels.cache.get(config.appealChannelId)
    : undefined;
  const me = guild.members.me;
  try {
    if (
      !channel?.isTextBased() ||
      !me ||
      !channel.permissionsFor(me).has(APPEAL_CHANNEL_PERMISSIONS)
    ) {
      throw new Error('Salon des contestations inaccessible');
    }
    const posted = await channel.send({
      embeds: [buildAppealEmbed(appeal, moderationCase)],
      components: appealDecisionComponents(appeal.id),
      allowedMentions: { parse: [] },
    });
    await setAppealStaffMessage(appeal.id, channel.id, posted.id);
  } catch (error) {
    logger.warn(
      { err: error, guildId: guild.id },
      'Contestation impossible à transmettre au staff',
    );
    await deleteAppeal(appeal.id);
    throw new BotError(
      "Votre contestation n'a pas pu être transmise au staff (salon inaccessible). Réessayez plus tard ou contactez un modérateur.",
    );
  }
  logger.info(
    { guildId: guild.id, caseNumber: moderationCase.caseNumber, appealId: appeal.id },
    'Contestation déposée',
  );
  return appeal;
}

/** Permission Discord nécessaire pour annuler la sanction d'un cas. */
export function permissionToUndo(moderationCase: ModerationCase): bigint {
  return moderationCase.type === 'BAN'
    ? PermissionFlagsBits.BanMembers
    : PermissionFlagsBits.ModerateMembers;
}

/**
 * Annule la sanction d'une contestation acceptée et retourne ce qui a été fait. Ce qui est déjà
 * terminé (exclusion écoulée, bannissement levé) n'est pas refait.
 */
export async function undoSanction(
  guild: Guild,
  moderationCase: ModerationCase,
  moderator: User,
): Promise<string> {
  const target = await guild.client.users.fetch(moderationCase.targetId).catch(() => null);
  if (!target) return 'Utilisateur introuvable : rien à annuler.';
  const context: ActionContext = {
    guild,
    moderator,
    target,
    reason: `Contestation acceptée (cas n°${moderationCase.caseNumber})`,
  };

  if (moderationCase.type === 'WARN') {
    if (!(await revokeWarningOfCase(moderationCase.id))) {
      return "L'avertissement n'était plus actif.";
    }
    const revoked = await recordCase(context, 'REVOKE_WARNING');
    return `Avertissement annulé (cas n°${revoked.caseNumber}).`;
  }

  if (moderationCase.type === 'TIMEOUT') {
    const member = await guild.members.fetch(moderationCase.targetId).catch(() => null);
    if (!member?.isCommunicationDisabled()) return "L'exclusion temporaire était déjà terminée.";
    if (!member.moderatable) {
      return '⚠️ Exclusion non levée : permission manquante ou rôle du membre trop élevé. Levez-la avec `/untimeout`.';
    }
    const { moderationCase: lifted } = await removeTimeout(context, member);
    return `Exclusion temporaire levée (cas n°${lifted.caseNumber}).`;
  }

  // Bannissement.
  const me = guild.members.me;
  if (!me?.permissions.has(PermissionFlagsBits.BanMembers)) {
    return '⚠️ Bannissement non levé : il me manque la permission « Bannir des membres ». Levez-le avec `/unban`.';
  }
  const ban = await guild.bans.fetch(moderationCase.targetId).catch(() => null);
  if (!ban) return 'Le bannissement était déjà levé.';
  const { moderationCase: unbanned } = await unbanUser(context);
  return `Bannissement levé (cas n°${unbanned.caseNumber}).`;
}

/** Prévient le membre de la décision. Un MP impossible n'est pas une erreur. */
export async function notifyAppealDecision(
  guild: Guild,
  appeal: SanctionAppeal,
  moderationCase: ModerationCase,
  accepted: boolean,
): Promise<boolean> {
  try {
    const user = await guild.client.users.fetch(appeal.userId);
    const style = CASE_STYLES[moderationCase.type];
    await user.send({
      embeds: [
        baseEmbed(accepted ? Colors.success : Colors.error)
          .setTitle(accepted ? '✅ Contestation acceptée' : '❌ Contestation refusée')
          .setDescription(
            accepted
              ? `Votre contestation de la sanction « ${style.label} » du ${timestamp(moderationCase.createdAt, 'D')} sur **${guild.name}** a été acceptée : la sanction est annulée.`
              : `Votre contestation de la sanction « ${style.label} » du ${timestamp(moderationCase.createdAt, 'D')} sur **${guild.name}** a été refusée : la sanction est maintenue.`,
          ),
      ],
    });
    return true;
  } catch {
    return false;
  }
}
