import type { SanctionAction } from '@prisma/client';
import {
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';
import {
  getGuildConfig,
  updateGuildConfig,
} from '../../../core/database/repositories/guild.repository';
import {
  countPendingAppeals,
  deleteSanctionRule,
  listSanctionRules,
  upsertSanctionRule,
} from '../../../core/database/repositories/moderation.repository';
import { BotError } from '../../../core/errors/BotError';
import { permissionNames } from '../../../core/permissions/names';
import { confirm } from '../../../core/ui/confirm';
import { baseEmbed, successEmbed } from '../../../core/ui/embeds';
import type { Command } from '../../../types';
import { parseDuration } from '../../../utils/duration';
import { APPEAL_CHANNEL_PERMISSIONS } from '../services/appeal.service';
import {
  describeRule,
  NO_DURATION,
  PRESET_RULES,
  SANCTION_LABELS,
} from '../services/autosanction.service';
import { MAX_TEMPBAN_SECONDS, MAX_TIMEOUT_SECONDS } from '../services/moderation.service';

type Interaction = ChatInputCommandInteraction<'cached'>;

const command: Command = {
  data: new SlashCommandBuilder()
    .setName('sanctions')
    .setDescription('Configure les sanctions automatiques liées aux avertissements.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('add')
        .setDescription("Définit la sanction appliquée à un nombre d'avertissements.")
        .addIntegerOption((option) =>
          option
            .setName('seuil')
            .setDescription("Nombre d'avertissements actifs déclenchant la sanction")
            .setMinValue(1)
            .setMaxValue(50)
            .setRequired(true),
        )
        .addStringOption((option) =>
          option
            .setName('action')
            .setDescription('Sanction à appliquer')
            .setRequired(true)
            .addChoices(
              ...Object.entries(SANCTION_LABELS).map(([value, name]) => ({ name, value })),
            ),
        )
        .addStringOption((option) =>
          option
            .setName('duree')
            .setDescription(
              'Durée (obligatoire pour une exclusion, optionnelle pour un bannissement)',
            ),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription("Supprime la sanction automatique d'un seuil.")
        .addIntegerOption((option) =>
          option
            .setName('seuil')
            .setDescription('Seuil à supprimer')
            .setMinValue(1)
            .setRequired(true),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName('list').setDescription('Affiche les sanctions automatiques et leurs réglages.'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('preset')
        .setDescription(
          'Installe l’échelle type : renforcé, exclusion 10 min, exclusion 1 h, staff.',
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('validity')
        .setDescription('Durée pendant laquelle un avertissement compte pour les sanctions.')
        .addIntegerOption((option) =>
          option
            .setName('jours')
            .setDescription('Nombre de jours (0 = les avertissements n’expirent jamais)')
            .setMinValue(0)
            .setMaxValue(3650)
            .setRequired(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('appeals')
        .setDescription('Contestation des sanctions par les membres (bouton en message privé).')
        .addChannelOption((option) =>
          option
            .setName('salon')
            .setDescription('Salon du staff recevant les contestations')
            .addChannelTypes(ChannelType.GuildText),
        )
        .addIntegerOption((option) =>
          option
            .setName('delai')
            .setDescription(
              'Jours pendant lesquels une sanction peut être contestée (14 par défaut)',
            )
            .setMinValue(1)
            .setMaxValue(365),
        )
        .addBooleanOption((option) =>
          option.setName('desactiver').setDescription('Ne plus accepter de contestations'),
        ),
    ),
  userPermissions: [PermissionFlagsBits.ManageGuild],
  cooldown: 3,

  async execute(interaction) {
    const subcommand = interaction.options.getSubcommand();
    if (subcommand === 'list') return showList(interaction);
    if (subcommand === 'preset') return installPreset(interaction);
    if (subcommand === 'validity') return setValidity(interaction);
    if (subcommand === 'appeals') return configureAppeals(interaction);

    const guildId = interaction.guildId;
    const threshold = interaction.options.getInteger('seuil', true);

    if (subcommand === 'remove') {
      const removed = await deleteSanctionRule(guildId, threshold);
      if (!removed) {
        throw new BotError(`Aucune sanction n'est configurée pour le seuil ${threshold}.`);
      }
      await interaction.reply({
        embeds: [successEmbed(`Sanction automatique du seuil **${threshold}** supprimée.`)],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const action = interaction.options.getString('action', true) as SanctionAction;
    const durationInput = interaction.options.getString('duree');
    let duration: number | null = null;

    if (durationInput) {
      duration = parseDuration(durationInput);
      if (duration === null) throw new BotError('Durée invalide. Exemples : `1h`, `7j`.');
    }
    if (NO_DURATION.has(action) && duration !== null) {
      throw new BotError(`« ${SANCTION_LABELS[action]} » n'a pas de durée.`);
    }
    if (action === 'TIMEOUT') {
      if (duration === null) throw new BotError('Une exclusion temporaire nécessite une durée.');
      if (duration > MAX_TIMEOUT_SECONDS) {
        throw new BotError('Une exclusion temporaire ne peut pas dépasser 28 jours.');
      }
    }
    if (action === 'BAN' && duration !== null && duration > MAX_TEMPBAN_SECONDS) {
      throw new BotError('Un bannissement temporaire ne peut pas dépasser 1 an.');
    }

    const rule = await upsertSanctionRule(guildId, threshold, action, duration);
    const notes = [
      action === 'STAFF_ALERT'
        ? '-# Le staff est prévenu par une alerte du module Sécurité (salon d’alertes, `/security-admin alerts`) et dans la réponse à `/warn`.'
        : null,
    ].filter(Boolean);
    await interaction.reply({
      embeds: [
        successEmbed(
          `À **${threshold}** avertissement(s) actif(s), la sanction sera : **${describeRule(rule)}**.${notes.length > 0 ? `\n${notes.join('\n')}` : ''}`,
        ),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};

async function showList(interaction: Interaction): Promise<void> {
  const [rules, config, pending] = await Promise.all([
    listSanctionRules(interaction.guildId),
    getGuildConfig(interaction.guildId),
    countPendingAppeals(interaction.guildId),
  ]);
  await interaction.reply({
    embeds: [
      baseEmbed()
        .setTitle('⚖️ Sanctions automatiques')
        .setDescription(
          rules.length > 0
            ? rules
                .map((rule) => `**${rule.threshold} avertissement(s)** → ${describeRule(rule)}`)
                .join('\n')
            : 'Aucune sanction automatique. Ajoutez-en avec `/sanctions add` ou `/sanctions preset`.',
        )
        .addFields(
          {
            name: 'Validité des avertissements',
            value:
              config.warningExpiryDays > 0 ? `${config.warningExpiryDays} jour(s)` : 'Sans limite',
            inline: true,
          },
          {
            name: 'Contestations',
            value: config.appealChannelId
              ? `<#${config.appealChannelId}> · ${config.appealWindowDays} jour(s) pour contester · ${pending} en attente`
              : 'Désactivées',
            inline: true,
          },
        )
        .setFooter({
          text: 'Seuls les avertissements actifs et encore valides sont comptés. Remise à zéro : /clearwarnings.',
        }),
    ],
    flags: MessageFlags.Ephemeral,
  });
}

async function installPreset(interaction: Interaction): Promise<void> {
  const existing = await listSanctionRules(interaction.guildId);
  const replaced = existing.filter((rule) =>
    PRESET_RULES.some((preset) => preset.threshold === rule.threshold),
  );
  const summary = PRESET_RULES.map(
    (preset) => `**${preset.threshold}** → ${describeRule(preset)}`,
  ).join('\n');
  if (replaced.length > 0) {
    const confirmed = await confirm(
      interaction,
      `Installer l'échelle type ?\n${summary}\n\nCes seuils déjà réglés seront remplacés : ${replaced
        .map((rule) => `**${rule.threshold}** (${describeRule(rule)})`)
        .join(', ')}. Les autres seuils ne changent pas.`,
      'Installer',
    );
    if (!confirmed) return;
  }
  for (const preset of PRESET_RULES) {
    await upsertSanctionRule(interaction.guildId, preset.threshold, preset.action, preset.duration);
  }
  const embed = successEmbed(
    `Échelle installée (au 1er avertissement, rien de plus que l'avertissement) :\n${summary}`,
  );
  if (replaced.length > 0) await interaction.editReply({ embeds: [embed], components: [] });
  else await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
}

async function setValidity(interaction: Interaction): Promise<void> {
  const days = interaction.options.getInteger('jours', true);
  await updateGuildConfig(interaction.guildId, { warningExpiryDays: days });
  await interaction.reply({
    embeds: [
      successEmbed(
        days > 0
          ? `Un avertissement compte désormais pendant **${days} jour(s)**, y compris ceux déjà donnés. Les avertissements expirés restent dans l'historique.`
          : 'Les avertissements comptent désormais sans limite de durée.',
      ),
    ],
    flags: MessageFlags.Ephemeral,
  });
}

async function configureAppeals(interaction: Interaction): Promise<void> {
  const channel = interaction.options.getChannel('salon', false, [ChannelType.GuildText]);
  const window = interaction.options.getInteger('delai');
  const disable = interaction.options.getBoolean('desactiver') ?? false;

  if (disable) {
    await updateGuildConfig(interaction.guildId, { appealChannelId: null });
    await interaction.reply({
      embeds: [
        successEmbed(
          'Contestations désactivées. Les contestations déjà déposées restent consultables dans leur salon.',
        ),
      ],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  if (!channel && window === null) {
    throw new BotError('Indiquez un salon, un délai, ou `desactiver:True`.');
  }
  if (channel) {
    const me = interaction.guild.members.me;
    const missing = me ? channel.permissionsFor(me).missing(APPEAL_CHANNEL_PERMISSIONS) : [];
    if (!me || missing.length > 0) {
      throw new BotError(
        `Il me manque des permissions dans ${channel} : ${permissionNames(
          APPEAL_CHANNEL_PERMISSIONS,
        )
          .map((name) => `\`${name}\``)
          .join(', ')}.`,
      );
    }
  }
  const current = await getGuildConfig(interaction.guildId);
  if (!channel && !current.appealChannelId) {
    throw new BotError('Choisissez d’abord le salon qui recevra les contestations.');
  }
  const config = await updateGuildConfig(interaction.guildId, {
    ...(channel ? { appealChannelId: channel.id } : {}),
    ...(window !== null ? { appealWindowDays: window } : {}),
  });
  await interaction.reply({
    embeds: [
      successEmbed(
        `Contestations reçues dans <#${config.appealChannelId}>. Un membre averti, exclu temporairement ou banni peut contester pendant **${config.appealWindowDays} jour(s)** avec le bouton de son message privé (une fois par sanction).\n-# Les messages privés de sanction doivent être activés (\`/config\`).`,
      ),
    ],
    flags: MessageFlags.Ephemeral,
  });
}

export default command;
