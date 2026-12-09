import { ActionRowBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { BotError } from '../../../core/errors/BotError';
import { componentId } from '../../../core/ui/customId';
import type { ComponentHandler } from '../../../types';
import { APPEAL_IDS, APPEAL_MESSAGE_MAX } from '../services/appeal.presenter';
import { assertCanAppeal } from '../services/appeal.service';

/**
 * Bouton « Contester » du message privé de sanction. Il n'existe qu'en message privé : le cœur
 * vérifie le serveur et le module, ce gestionnaire vérifie que c'est bien le membre sanctionné.
 */
const handler: ComponentHandler = {
  id: APPEAL_IDS.open,

  async execute() {
    throw new BotError('Ce bouton s’utilise depuis le message privé reçu.');
  },

  async executeDirect(interaction, guild, args) {
    if (!interaction.isButton()) return;
    const caseId = Number(args[0]);
    await assertCanAppeal(guild, caseId, interaction.user.id);
    await interaction.showModal(
      new ModalBuilder()
        .setCustomId(componentId(APPEAL_IDS.submit, guild.id, String(caseId)))
        .setTitle('Contester la sanction')
        .addComponents(
          new ActionRowBuilder<TextInputBuilder>().addComponents(
            new TextInputBuilder()
              .setCustomId('message')
              .setLabel('Pourquoi cette sanction est-elle injustifiée ?')
              .setStyle(TextInputStyle.Paragraph)
              .setMinLength(10)
              .setMaxLength(APPEAL_MESSAGE_MAX)
              .setRequired(true),
          ),
        ),
    );
  },
};

export default handler;
