import { MessageFlags } from 'discord.js';
import { getVerificationConfig } from '../../../core/database/repositories/verification.repository';
import { BotError } from '../../../core/errors/BotError';
import { successEmbed } from '../../../core/ui/embeds';
import type { ComponentHandler } from '../../../types';
import { METHODS, VERIFY_BUTTON_ID, verifyMember } from '../services/verification.service';

/** Bouton « Vérifier mon compte » : ouvert à tous les membres (c'est son rôle). */
const handler: ComponentHandler = {
  id: VERIFY_BUTTON_ID,

  async execute(interaction) {
    if (!interaction.isButton()) return;
    const config = await getVerificationConfig(interaction.guildId);
    if (!config?.enabled) throw new BotError('La vérification n’est pas active sur ce serveur.');
    const method = METHODS.get(config.method) ?? METHODS.get('button')!;
    if (!(await method.verify(interaction))) return;
    const outcome = await verifyMember(interaction.member, config);
    const text =
      outcome === 'already'
        ? 'Vous êtes déjà vérifié.'
        : 'Vérification réussie : bienvenue sur le serveur !';
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({ embeds: [successEmbed(text)], flags: MessageFlags.Ephemeral });
    } else {
      await interaction.reply({ embeds: [successEmbed(text)], flags: MessageFlags.Ephemeral });
    }
  },
};

export default handler;
