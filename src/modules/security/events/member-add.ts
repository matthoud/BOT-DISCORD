import { Events } from 'discord.js';
import { logger } from '../../../core/logger';
import { defineEvent } from '../../../types';
import { handleMemberJoin } from '../services/antiraid.service';
import { reapplyOnRejoin } from '../services/quarantine.service';

/**
 * À chaque arrivée : un membre en quarantaine qui revient la retrouve aussitôt ; sinon, son compte
 * est examiné (comptes récents) et l'arrivée compte pour la détection de raid.
 */
export default defineEvent({
  name: Events.GuildMemberAdd,
  async execute(member) {
    try {
      if (await reapplyOnRejoin(member)) return;
      await handleMemberJoin(member);
    } catch (error) {
      logger.error(
        { err: error, guildId: member.guild.id },
        'Erreur lors du contrôle de sécurité à l’arrivée',
      );
    }
  },
});
