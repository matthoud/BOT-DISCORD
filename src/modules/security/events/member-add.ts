import { Events } from 'discord.js';
import { logger } from '../../../core/logger';
import { defineEvent } from '../../../types';
import { handleMemberJoin } from '../services/antiraid.service';
import { reapplyOnRejoin } from '../services/quarantine.service';
import { startMemberVerification } from '../services/verification.service';
import { isModuleEnabled } from '../../../core/database/repositories/module.repository';
import { MODULE_ID } from '../services/labels';

/**
 * À chaque arrivée : un membre en quarantaine qui revient la retrouve aussitôt ; sinon, son compte
 * est examiné (comptes récents) et l'arrivée compte pour la détection de raid.
 */
export default defineEvent({
  name: Events.GuildMemberAdd,
  async execute(member) {
    try {
      if (await reapplyOnRejoin(member)) return;
      // La vérification d'abord : si l'anti-raid met ensuite le membre en quarantaine, son rôle
      // « non vérifié » est mis de côté avec les autres et lui sera rendu à la levée.
      if (await isModuleEnabled(member.guild.id, MODULE_ID)) await startMemberVerification(member);
      await handleMemberJoin(member);
    } catch (error) {
      logger.error(
        { err: error, guildId: member.guild.id },
        'Erreur lors du contrôle de sécurité à l’arrivée',
      );
    }
  },
});
