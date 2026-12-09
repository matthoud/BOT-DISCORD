import type { GuildConfig, ModerationCase, SanctionAppeal } from '@prisma/client';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, type EmbedBuilder } from 'discord.js';
import { baseEmbed, Colors } from '../../../core/ui/embeds';
import { componentId } from '../../../core/ui/customId';
import { formatDuration } from '../../../utils/duration';
import { timestamp, truncate } from '../../../utils/format';
import { CASE_STYLES } from './case.presenter';

/** Identifiants des composants de contestation. */
export const APPEAL_IDS = {
  /** Bouton « Contester » du message privé : `moderation:appeal|<serveur>|<cas>`. */
  open: 'moderation:appeal',
  /** Formulaire de contestation : `moderation:appeal-submit|<serveur>|<cas>`. */
  submit: 'moderation:appeal-submit',
  /** Boutons du staff : `moderation:appeal-decide|<contestation>|accept|reject`. */
  decide: 'moderation:appeal-decide',
} as const;

export const APPEAL_MESSAGE_MAX = 1000;

/** Sanctions qui peuvent être contestées (une expulsion est déjà terminée : rien à annuler). */
export const APPEALABLE: ReadonlySet<ModerationCase['type']> = new Set(['WARN', 'TIMEOUT', 'BAN']);

/** Date limite de contestation d'un cas. */
export function appealDeadline(config: GuildConfig, moderationCase: ModerationCase): Date {
  return new Date(moderationCase.createdAt.getTime() + config.appealWindowDays * 86_400_000);
}

/** Le cas peut-il être contesté sur ce serveur ? */
export function isAppealOpen(
  config: GuildConfig,
  moderationCase: ModerationCase,
  now = Date.now(),
): boolean {
  return (
    config.appealChannelId !== null &&
    APPEALABLE.has(moderationCase.type) &&
    now < appealDeadline(config, moderationCase).getTime()
  );
}

/** Phrase ajoutée au message privé, ou `null` si la contestation n'est pas possible. */
export function appealNotice(config: GuildConfig, moderationCase: ModerationCase): string | null {
  if (!isAppealOpen(config, moderationCase)) return null;
  return `Vous pouvez contester cette sanction jusqu'au ${timestamp(appealDeadline(config, moderationCase), 'D')} avec le bouton ci-dessous. Une seule contestation est possible.`;
}

export function appealComponents(
  config: GuildConfig,
  moderationCase: ModerationCase,
): ActionRowBuilder<ButtonBuilder>[] {
  if (!isAppealOpen(config, moderationCase)) return [];
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(componentId(APPEAL_IDS.open, config.guildId, String(moderationCase.id)))
        .setLabel('Contester')
        .setEmoji('📝')
        .setStyle(ButtonStyle.Secondary),
    ),
  ];
}

export const APPEAL_STATUS_LABELS: Record<SanctionAppeal['status'], string> = {
  PENDING: '🕒 En attente',
  ACCEPTED: '✅ Acceptée',
  REJECTED: '❌ Refusée',
};

/** Message publié dans le salon du staff, mis à jour après la décision. */
export function buildAppealEmbed(
  appeal: SanctionAppeal,
  moderationCase: ModerationCase,
): EmbedBuilder {
  const style = CASE_STYLES[moderationCase.type];
  const color =
    appeal.status === 'PENDING'
      ? Colors.warning
      : appeal.status === 'ACCEPTED'
        ? Colors.success
        : Colors.error;
  const sanction = `${style.emoji} ${style.label}${moderationCase.duration ? ` (${formatDuration(moderationCase.duration)})` : ''}`;
  const embed = baseEmbed(color)
    .setTitle(`📝 Contestation — Cas n°${moderationCase.caseNumber}`)
    .addFields(
      {
        name: 'Membre',
        value: `<@${moderationCase.targetId}> (\`${moderationCase.targetId}\`)`,
        inline: true,
      },
      { name: 'Sanction', value: sanction, inline: true },
      { name: 'Par', value: `<@${moderationCase.moderatorId}>`, inline: true },
      { name: 'Raison de la sanction', value: truncate(moderationCase.reason, 1024) },
      { name: 'Message du membre', value: truncate(appeal.message, 1024) },
      { name: 'État', value: APPEAL_STATUS_LABELS[appeal.status], inline: true },
    )
    .setTimestamp(appeal.createdAt);
  if (appeal.handledById) {
    embed.addFields({ name: 'Décision', value: `<@${appeal.handledById}>`, inline: true });
  }
  if (appeal.outcome) embed.addFields({ name: 'Résultat', value: truncate(appeal.outcome, 1024) });
  return embed;
}

export function appealDecisionComponents(appealId: number): ActionRowBuilder<ButtonBuilder>[] {
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(componentId(APPEAL_IDS.decide, String(appealId), 'accept'))
        .setLabel('Accepter et annuler la sanction')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(componentId(APPEAL_IDS.decide, String(appealId), 'reject'))
        .setLabel('Refuser')
        .setStyle(ButtonStyle.Danger),
    ),
  ];
}
