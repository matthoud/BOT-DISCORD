import { MessageFlags } from 'discord.js';
import { BotError } from '../../../core/errors/BotError';
import { successEmbed } from '../../../core/ui/embeds';
import type { ComponentHandler } from '../../../types';
import { APPEAL_IDS, APPEAL_MESSAGE_MAX } from '../services/appeal.presenter';
import { submitAppeal } from '../services/appeal.service';

/** Formulaire de contestation envoyé depuis le message privé. Tout est revérifié à l'envoi. */
const handler: ComponentHandler = {
  id: APPEAL_IDS.submit,

  async execute() {
    throw new BotError('Ce formulaire s’utilise depuis le message privé reçu.');
  },

  async executeDirect(interaction, guild, args) {
    if (!interaction.isModalSubmit()) return;
    const message = interaction.fields.getTextInputValue('message').trim();
    if (message.length === 0 || message.length > APPEAL_MESSAGE_MAX) {
      throw new BotError('Votre message est vide ou trop long.');
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await submitAppeal(guild, Number(args[0]), interaction.user, message);
    await interaction.editReply({
      embeds: [
        successEmbed(
          `Votre contestation a été transmise au staff de **${guild.name}**. Vous recevrez sa décision par message privé si vos messages privés sont ouverts.`,
        ),
      ],
    });
    // Le bouton « Contester » du message d'origine n'a plus d'usage.
    if (interaction.isFromMessage()) {
      await interaction.message.edit({ components: [] }).catch(() => undefined);
    }
  },
};

export default handler;
