import { Events } from 'discord.js';
import { wasRemovedByGuard } from '../../../../core/messages/guards';
import { Colors } from '../../../../core/ui/embeds';
import { defineEvent } from '../../../../types';
import { logEmbed, sendLog } from '../../services/log.service';

export default defineEvent({
  name: Events.MessageBulkDelete,
  async execute(messages, channel) {
    // Suppression faite par une protection automatique : l'incident de sécurité en garde la trace.
    if (messages.size > 0 && messages.every((message) => wasRemovedByGuard(message.id))) return;
    const authors = new Set(
      messages.filter((message) => message.author).map((message) => `${message.author}`),
    );
    const embed = logEmbed('🧹 Suppression groupée de messages', Colors.error).addFields(
      { name: 'Salon', value: `${channel}`, inline: true },
      { name: 'Messages supprimés', value: String(messages.size), inline: true },
    );
    if (authors.size > 0) {
      embed.addFields({ name: 'Auteurs', value: [...authors].slice(0, 20).join(' ') });
    }
    await sendLog(channel.guild, 'messages', embed);
  },
});
