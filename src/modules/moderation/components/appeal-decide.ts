import { MessageFlags, PermissionFlagsBits } from 'discord.js';
import {
  decideAppeal,
  getAppeal,
  setAppealOutcome,
} from '../../../core/database/repositories/moderation.repository';
import { BotError } from '../../../core/errors/BotError';
import { logger } from '../../../core/logger';
import { permissionNames } from '../../../core/permissions/names';
import type { ComponentHandler } from '../../../types';
import { APPEAL_IDS, buildAppealEmbed } from '../services/appeal.presenter';
import { notifyAppealDecision, permissionToUndo, undoSanction } from '../services/appeal.service';

/** Décision du staff sur une contestation : accepter (la sanction est annulée) ou refuser. */
const handler: ComponentHandler = {
  id: APPEAL_IDS.decide,
  userPermissions: [PermissionFlagsBits.ModerateMembers],

  async execute(interaction, args) {
    if (!interaction.isButton()) return;
    const decision = args[1];
    if (decision !== 'accept' && decision !== 'reject') throw new BotError('Action inconnue.');
    const appeal = await getAppeal(interaction.guildId, Number(args[0]));
    if (!appeal) throw new BotError('Contestation introuvable.');
    if (appeal.userId === interaction.user.id) {
      throw new BotError('Vous ne pouvez pas trancher votre propre contestation.');
    }
    const accepted = decision === 'accept';
    // Annuler un bannissement demande le droit de bannir.
    const needed = permissionToUndo(appeal.case);
    const isAdmin =
      interaction.user.id === interaction.guild.ownerId ||
      interaction.memberPermissions.has(PermissionFlagsBits.Administrator);
    if (accepted && !isAdmin && !interaction.memberPermissions.has(needed)) {
      throw new BotError(
        `Accepter cette contestation demande la permission \`${permissionNames([needed]).join(', ')}\`.`,
      );
    }

    await interaction.deferUpdate();
    if (!(await decideAppeal(appeal.id, accepted ? 'ACCEPTED' : 'REJECTED', interaction.user.id))) {
      await interaction.followUp({
        content: 'Cette contestation a déjà été traitée.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    let outcome = 'Sanction maintenue.';
    if (accepted) {
      try {
        outcome = await undoSanction(interaction.guild, appeal.case, interaction.user);
      } catch (error) {
        logger.error({ err: error, appealId: appeal.id }, 'Annulation de sanction impossible');
        outcome = '⚠️ La sanction n’a pas pu être annulée (erreur Discord) : faites-le à la main.';
      }
    }
    const notified = await notifyAppealDecision(interaction.guild, appeal, appeal.case, accepted);
    const fullOutcome = `${outcome}\n${notified ? '📨 Membre prévenu par message privé.' : '📭 Membre non prévenu (messages privés fermés).'}`;
    await setAppealOutcome(appeal.id, fullOutcome);

    await interaction.editReply({
      embeds: [
        buildAppealEmbed(
          {
            ...appeal,
            status: accepted ? 'ACCEPTED' : 'REJECTED',
            handledById: interaction.user.id,
            handledAt: new Date(),
            outcome: fullOutcome,
          },
          appeal.case,
        ),
      ],
      components: [],
      allowedMentions: { parse: [] },
    });
  },
};

export default handler;
