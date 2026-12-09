import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  PermissionFlagsBits,
  type ButtonInteraction,
  type Client,
  type GuildMember,
} from 'discord.js';
import type { VerificationConfig } from '@prisma/client';
import { isModuleEnabled } from '../../../core/database/repositories/module.repository';
import {
  claimExpiration,
  findExpiredVerifications,
  getVerificationConfig,
  markKicked,
  markVerified,
  startVerification,
} from '../../../core/database/repositories/verification.repository';
import { BotError } from '../../../core/errors/BotError';
import { logger } from '../../../core/logger';
import { formatDuration } from '../../../utils/duration';
import { reportIncident } from './incidents.service';
import { MODULE_ID } from './labels';

export const VERIFY_BUTTON_ID = 'security:verify';
export const DEFAULT_VERIFICATION_TEXT =
  'Bienvenue ! Pour accéder au serveur, confirmez que vous êtes bien une personne en cliquant sur le bouton ci-dessous.';

/**
 * Méthode de vérification. Seul le bouton existe aujourd'hui ; une autre méthode (CAPTCHA,
 * service externe) s'ajoute en implémentant cette interface et en l'inscrivant dans `METHODS`.
 */
export interface VerificationMethod {
  id: string;
  name: string;
  /** Vrai si le membre a réussi la vérification. Peut répondre lui-même à l'interaction. */
  verify(interaction: ButtonInteraction<'cached'>): Promise<boolean>;
}

const buttonMethod: VerificationMethod = {
  id: 'button',
  name: 'Bouton',
  verify: async () => true,
};

export const METHODS: ReadonlyMap<string, VerificationMethod> = new Map([
  [buttonMethod.id, buttonMethod],
]);

export function buildVerificationMessage(text: string) {
  return {
    embeds: [
      new EmbedBuilder()
        .setColor(0x57f287)
        .setTitle('✅ Vérification')
        .setDescription(text.slice(0, 4000)),
    ],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(VERIFY_BUTTON_ID)
          .setLabel('Vérifier mon compte')
          .setEmoji('✅')
          .setStyle(ButtonStyle.Success),
      ),
    ],
    allowedMentions: { parse: [] as [] },
  };
}

/** À l'arrivée d'un membre : ouvre sa vérification et lui donne le rôle « non vérifié » s'il existe. */
export async function startMemberVerification(member: GuildMember): Promise<void> {
  if (member.user.bot) return;
  const config = await getVerificationConfig(member.guild.id);
  if (!config?.enabled) return;
  const expiresAt =
    config.timeoutMinutes > 0 ? new Date(Date.now() + config.timeoutMinutes * 60_000) : null;
  await startVerification(member.guild.id, member.id, expiresAt);
  if (config.unverifiedRoleId && member.guild.roles.cache.has(config.unverifiedRoleId)) {
    await member.roles
      .add(config.unverifiedRoleId, 'Vérification : en attente')
      .catch((error: unknown) => {
        logger.warn({ err: error, guildId: member.guild.id }, 'Rôle « non vérifié » non attribué');
      });
  }
}

export type VerifyOutcome = 'verified' | 'already';

/** Valide un membre : rôle vérifié donné, rôle « non vérifié » retiré, validation enregistrée. */
export async function verifyMember(
  member: GuildMember,
  config: VerificationConfig,
): Promise<VerifyOutcome> {
  const role = config.verifiedRoleId
    ? member.guild.roles.cache.get(config.verifiedRoleId)
    : undefined;
  if (!role)
    throw new BotError(
      'La vérification est mal configurée (rôle introuvable) : prévenez le staff.',
    );
  if (member.roles.cache.has(role.id)) {
    await markVerified(member.guild.id, member.id);
    return 'already';
  }
  try {
    await member.roles.add(role, 'Vérification réussie');
    if (config.unverifiedRoleId && member.roles.cache.has(config.unverifiedRoleId)) {
      await member.roles.remove(config.unverifiedRoleId, 'Vérification réussie');
    }
  } catch (error) {
    logger.warn({ err: error, guildId: member.guild.id }, 'Rôle de vérification non attribué');
    throw new BotError('Je n’ai pas pu vous donner le rôle : prévenez le staff.');
  }
  await markVerified(member.guild.id, member.id);
  return 'verified';
}

/**
 * Tâche périodique : traite les membres non vérifiés à l'échéance (exclusion ou signalement),
 * y compris ceux dont l'échéance est passée pendant un arrêt du bot.
 */
export async function processExpiredVerifications(client: Client): Promise<void> {
  for (const pending of await findExpiredVerifications(new Date())) {
    const guild = client.guilds.cache.get(pending.guildId);
    if (!guild?.available) continue;
    // Réservée avant toute action : une échéance n'est jamais traitée deux fois.
    if (!(await claimExpiration(pending.id))) continue;
    const config = await getVerificationConfig(guild.id);
    if (!config?.enabled || !(await isModuleEnabled(guild.id, MODULE_ID))) continue;
    const member = await guild.members.fetch(pending.userId).catch(() => null);
    if (!member) continue;
    if (config.verifiedRoleId && member.roles.cache.has(config.verifiedRoleId)) {
      // Rôle donné par le staff entre-temps : le membre est considéré comme vérifié.
      await markVerified(guild.id, member.id);
      continue;
    }
    const delay = formatDuration(config.timeoutMinutes * 60);
    let action = 'Aucune : staff prévenu';
    if (config.kickOnTimeout) {
      if (member.kickable && !member.permissions.has(PermissionFlagsBits.Administrator)) {
        try {
          await member.kick(`Vérification non effectuée dans le délai (${delay})`);
          await markKicked(pending.id);
          action = 'Membre exclu (il peut revenir et se vérifier)';
        } catch (error) {
          logger.warn({ err: error, guildId: guild.id }, 'Exclusion après vérification impossible');
          action = 'Exclusion impossible : à traiter par le staff';
        }
      } else {
        action = 'Exclusion impossible (membre hors de portée du bot) : à traiter par le staff';
      }
    }
    await reportIncident(guild, {
      type: 'VERIFICATION',
      severity: 'WARNING',
      userId: member.id,
      rule: `Vérification non effectuée en ${delay}`,
      action,
      observed: !config.kickOnTimeout,
    });
  }
}
