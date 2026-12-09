import {
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  type ChatInputCommandInteraction,
  type SlashCommandSubcommandBuilder,
} from 'discord.js';
import {
  getVerificationConfig,
  saveVerificationConfig,
} from '../../../core/database/repositories/verification.repository';
import { getWelcomeConfig } from '../../../core/database/repositories/welcome.repository';
import { BotError } from '../../../core/errors/BotError';
import { logger } from '../../../core/logger';
import { assertCanManageRole } from '../../../core/permissions/hierarchy';
import { confirm } from '../../../core/ui/confirm';
import { successEmbed, warningEmbed } from '../../../core/ui/embeds';
import { formatDuration } from '../../../utils/duration';
import { assertMemberCanAccess } from '../../../utils/interaction';
import { buildVerificationMessage, DEFAULT_VERIFICATION_TEXT } from './verification.service';

type Interaction = ChatInputCommandInteraction<'cached'>;

export function verificationSetupOptions(
  sub: SlashCommandSubcommandBuilder,
): SlashCommandSubcommandBuilder {
  return sub
    .setName('verification-setup')
    .setDescription(
      'Publie le message de vérification et active la vérification des nouveaux membres.',
    )
    .addChannelOption((option) =>
      option
        .setName('salon')
        .setDescription('Salon du message de vérification')
        .setRequired(true)
        .addChannelTypes(ChannelType.GuildText),
    )
    .addRoleOption((option) =>
      option
        .setName('role-verifie')
        .setDescription('Rôle donné après la vérification')
        .setRequired(true),
    )
    .addRoleOption((option) =>
      option
        .setName('role-non-verifie')
        .setDescription('Rôle porté en attendant la vérification (facultatif)'),
    )
    .addIntegerOption((option) =>
      option
        .setName('delai')
        .setDescription('Délai pour se vérifier, en minutes (0 : aucun)')
        .setMinValue(0)
        .setMaxValue(43200),
    )
    .addBooleanOption((option) =>
      option
        .setName('exclure')
        .setDescription('À l’échéance, exclure le membre au lieu de seulement prévenir le staff'),
    )
    .addBooleanOption((option) =>
      option
        .setName('membres-actuels')
        .setDescription(
          'Donner le rôle vérifié aux membres déjà présents (recommandé à la 1re activation)',
        ),
    )
    .addStringOption((option) =>
      option
        .setName('message')
        .setDescription('Texte du message (\\n pour un retour à la ligne)')
        .setMaxLength(1500),
    );
}

export async function setupVerification(interaction: Interaction): Promise<void> {
  const guild = interaction.guild;
  const me = guild.members.me ?? (await guild.members.fetchMe());
  const channel = interaction.options.getChannel('salon', true, [ChannelType.GuildText]);
  const verified = interaction.options.getRole('role-verifie', true);
  const unverified = interaction.options.getRole('role-non-verifie');
  const timeoutMinutes = interaction.options.getInteger('delai') ?? 0;
  const kickOnTimeout = interaction.options.getBoolean('exclure') ?? false;
  const backfill = interaction.options.getBoolean('membres-actuels') ?? false;
  const text = (interaction.options.getString('message') ?? DEFAULT_VERIFICATION_TEXT).replace(
    /\\n/g,
    '\n',
  );

  for (const role of [verified, unverified]) {
    if (!role) continue;
    assertCanManageRole(interaction.member, role, me);
    if (role.permissions.has(PermissionFlagsBits.Administrator)) {
      throw new BotError(
        `Le rôle ${role} donne la permission Administrateur : il ne peut pas servir à la vérification.`,
      );
    }
  }
  if (unverified?.id === verified.id)
    throw new BotError('Le rôle vérifié et le rôle non vérifié doivent être différents.');
  assertMemberCanAccess(interaction.member, channel, [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.SendMessages,
  ]);
  if (
    !channel
      .permissionsFor(me)
      .has([
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.EmbedLinks,
      ])
  ) {
    throw new BotError(`Je ne peux pas publier dans ${channel} : vérifiez mes permissions.`);
  }
  if (kickOnTimeout && timeoutMinutes === 0)
    throw new BotError('Indiquez un délai pour pouvoir exclure les membres non vérifiés.');
  if (kickOnTimeout && !me.permissions.has(PermissionFlagsBits.KickMembers)) {
    throw new BotError(
      'Il me manque la permission « Expulser des membres » pour exclure les membres non vérifiés.',
    );
  }

  let reply: Interaction | Awaited<ReturnType<typeof confirm>> = interaction;
  if (backfill) {
    const click = await confirm(
      interaction,
      `Donner le rôle ${verified} à **tous les membres déjà présents** (hors bots) ? Sur un grand serveur, l'opération peut prendre plusieurs minutes.`,
      'Continuer',
    );
    if (!click) return;
    reply = click;
  } else {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  }

  const previous = await getVerificationConfig(guild.id);
  const message = await channel.send(buildVerificationMessage(text));
  if (previous?.channelId && previous.messageId && previous.messageId !== message.id) {
    const old = guild.channels.cache.get(previous.channelId);
    if (old?.isTextBased()) await old.messages.delete(previous.messageId).catch(() => undefined);
  }
  await saveVerificationConfig(guild.id, {
    enabled: true,
    channelId: channel.id,
    messageId: message.id,
    verifiedRoleId: verified.id,
    unverifiedRoleId: unverified?.id ?? null,
    timeoutMinutes,
    kickOnTimeout,
    method: 'button',
  });

  let given = 0;
  let failed = 0;
  if (backfill) {
    for (const member of (await guild.members.fetch()).values()) {
      if (member.user.bot || member.roles.cache.has(verified.id)) continue;
      try {
        await member.roles.add(verified, 'Vérification : membre déjà présent');
        given++;
      } catch (error) {
        failed++;
        logger.warn(
          { err: error, guildId: guild.id },
          'Rôle vérifié non attribué à un membre présent',
        );
      }
    }
  }

  const welcome = await getWelcomeConfig(guild.id);
  const lines = [
    `Vérification active : message publié dans ${channel} ([voir](${message.url})).`,
    `Rôle donné après validation : ${verified}${unverified ? ` ; rôle porté en attendant : ${unverified}` : ''}.`,
    timeoutMinutes > 0
      ? `Délai : ${formatDuration(timeoutMinutes * 60)}, puis ${kickOnTimeout ? 'exclusion (le membre peut revenir)' : 'signalement au staff'}.`
      : 'Aucun délai.',
    backfill
      ? `${given} membre(s) déjà présent(s) ont reçu le rôle vérifié${failed > 0 ? `, ${failed} en échec` : ''}.`
      : null,
    '',
    `Pour que la vérification protège vraiment le serveur, retirez à @everyone l'accès aux salons et donnez-le au rôle ${verified}, en laissant ${channel} visible.`,
  ].filter((line) => line !== null);
  const embeds = [successEmbed(lines.join('\n'))];
  if (welcome.autoRoleId) {
    embeds.push(
      warningEmbed(
        `Le rôle automatique de bienvenue <@&${welcome.autoRoleId}> est donné à chaque arrivée : assurez-vous qu'il ne donne pas accès aux salons, sinon la vérification serait contournée.`,
      ),
    );
  }
  await reply.editReply({ embeds, components: [], allowedMentions: { parse: [] } });
}

export async function disableVerification(interaction: Interaction): Promise<void> {
  const config = await getVerificationConfig(interaction.guildId);
  if (!config?.enabled) throw new BotError('La vérification n’est pas active.');
  await saveVerificationConfig(interaction.guildId, { enabled: false, messageId: null });
  if (config.channelId && config.messageId) {
    const channel = interaction.guild.channels.cache.get(config.channelId);
    if (channel?.isTextBased())
      await channel.messages.delete(config.messageId).catch(() => undefined);
  }
  await interaction.reply({
    embeds: [
      successEmbed(
        'Vérification désactivée et message retiré. Les rôles déjà donnés sont conservés ; pensez à rouvrir les salons à @everyone si vous les aviez réservés au rôle vérifié.',
      ),
    ],
    flags: MessageFlags.Ephemeral,
  });
}
