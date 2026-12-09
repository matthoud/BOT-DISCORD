import { PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { BotError } from '../../../core/errors/BotError';
import { assertCanActOn } from '../../../core/permissions/hierarchy';
import type { Command } from '../../../types';
import { getBotMember, requireMember } from '../../../utils/interaction';
import { buildContext, reasonOption, replyWithCase } from '../services/command.helpers';
import { warnMember } from '../services/moderation.service';

const command: Command = {
  data: new SlashCommandBuilder()
    .setName('warn')
    .setDescription('Avertit un membre.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption((option) =>
      option.setName('membre').setDescription('Membre à avertir').setRequired(true),
    )
    .addStringOption(reasonOption),
  userPermissions: [PermissionFlagsBits.ModerateMembers],
  cooldown: 3,

  async execute(interaction) {
    const member = requireMember(interaction);
    if (member.user.bot) throw new BotError('Un bot ne peut pas recevoir d’avertissement.');
    assertCanActOn(interaction.member, member, await getBotMember(interaction));

    await interaction.deferReply();
    const context = buildContext(interaction, member.user);

    const { moderationCase, notified, total, sanction } = await warnMember(context, member);
    const notes = [`Ce membre a maintenant **${total}** avertissement(s) actif(s).`];
    if (sanction) notes.push(sanction);

    await replyWithCase(interaction, { moderationCase, notified }, { notes });
  },
};

export default command;
