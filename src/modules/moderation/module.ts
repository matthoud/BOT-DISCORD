import { isModuleEnabled } from '../../core/database/repositories/module.repository';
import { appEvents } from '../../core/events/bus';
import type { BotModule } from '../../types';
import { warnMember } from './services/moderation.service';
import { registerTempBanTask } from './services/tempban.scheduler';

const moderationModule: BotModule = {
  id: 'moderation',
  name: 'Modération',
  description: 'Sanctions, avertissements, historique et sanctions automatiques.',
  emoji: '🛡️',
  canDisable: true,
  init() {
    registerTempBanTask();
    // Avertissements demandés par les protections automatiques (module Sécurité).
    appEvents.on('automaticWarning', async ({ member, reason }) => {
      if (!(await isModuleEnabled(member.guild.id, 'moderation'))) return;
      const me = member.guild.members.me ?? (await member.guild.members.fetchMe());
      await warnMember(
        { guild: member.guild, moderator: me.user, target: member.user, reason },
        member,
      );
    });
  },
};

export default moderationModule;
