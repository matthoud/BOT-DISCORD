import { Events } from 'discord.js';
import { logger } from '../../../core/logger';
import { defineEvent } from '../../../types';
import { automodEditGuard } from '../services/automod/automod.service';

/**
 * Un message modifié est revérifié par les règles qui portent sur son contenu (mots interdits,
 * liens, invitations, mentions…) : sans cela, il suffirait de publier un texte anodin puis de le
 * modifier pour contourner les protections.
 */
export default defineEvent({
  name: Events.MessageUpdate,
  async execute(oldMessage, newMessage) {
    if (!newMessage.inGuild()) return;
    // Mise à jour sans changement de texte (aperçu de lien, épinglage…) : rien à revérifier.
    if (!oldMessage.partial && !newMessage.partial && oldMessage.content === newMessage.content)
      return;
    try {
      const message = newMessage.partial ? await newMessage.fetch() : newMessage;
      if (!message.inGuild()) return;
      await automodEditGuard(message);
    } catch (error) {
      logger.debug(
        { err: error, guildId: newMessage.guildId },
        'Message modifié impossible à revérifier',
      );
    }
  },
});
