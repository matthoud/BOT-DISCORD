import {
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type SlashCommandSubcommandBuilder,
} from 'discord.js';
import type { IncidentSeverity, SecurityConfig } from '@prisma/client';
import {
  getSecurityConfig,
  toggleListEntry,
  updateSecurityConfig,
  type SecurityConfigUpdate,
} from '../../../core/database/repositories/security.repository';
import { BotError } from '../../../core/errors/BotError';
import { baseEmbed, successEmbed } from '../../../core/ui/embeds';
import type { Command } from '../../../types';
import { assertMemberCanAccess } from '../../../utils/interaction';
import { buildIncidentEmbed, resolveAlertChannel } from '../services/alerts';
import { setupQuarantine } from '../services/quarantine.setup';
import {
  domainListOptions,
  extensionsOptions,
  handleDomainList,
  handleExtensions,
  handleRule,
  handleRules,
  handleWords,
  ruleOptions,
  wordsOptions,
} from '../services/automod/automod.config';
import {
  disableVerification,
  setupVerification,
  verificationSetupOptions,
} from '../services/verification.setup';
import {
  antiraidOptions,
  describeRaidConfig,
  handleAntiraid,
  handleNewAccounts,
  handleRaidChannel,
  newAccountOptions,
  raidChannelOptions,
} from '../services/antiraid.config';
import { SEVERITIES, SEVERITY_LABELS } from '../services/labels';

/** Taille maximale de chaque liste d'exemptions. */
export const EXEMPTION_LIMIT = 25;

const list = (ids: string[], format: (id: string) => string) =>
  ids.length > 0 ? ids.map(format).join(', ') : 'aucun';

function describeConfig(config: SecurityConfig): string {
  return [
    `**Salon des alertes** : ${config.alertChannelId ? `<#${config.alertChannelId}>` : 'aucun'}`,
    `**Gravité minimale des alertes** : ${SEVERITY_LABELS[config.alertMinSeverity].emoji} ${SEVERITY_LABELS[config.alertMinSeverity].name}`,
    `**Rôle mentionné** : ${config.alertRoleId ? `<@&${config.alertRoleId}> à partir de « ${SEVERITY_LABELS[config.alertRoleMinSeverity].name} » (une mention toutes les 5 minutes au plus)` : 'aucun'}`,
    `**Résumé quotidien** : ${config.summaryHour !== null ? `chaque jour à ${config.summaryHour} h (fuseau du serveur)` : 'désactivé'}`,
    `**Rôles exemptés** : ${list(config.exemptRoleIds, (id) => `<@&${id}>`)}`,
    `**Membres exemptés** : ${list(config.exemptUserIds, (id) => `<@${id}>`)}`,
    `**Salons ignorés** : ${list(config.ignoredChannelIds, (id) => `<#${id}>`)}`,
    `**Rôle de quarantaine** : ${config.quarantineRoleId ? `<@&${config.quarantineRoleId}>` : 'aucun'}${config.quarantineChannelId ? ` · salon de quarantaine <#${config.quarantineChannelId}>` : ''}`,
    '-# Les administrateurs, le propriétaire du serveur et les bots ne sont jamais visés par les protections automatiques.',
  ].join('\n');
}

const exemptionTargets = (sub: SlashCommandSubcommandBuilder) =>
  sub
    .addRoleOption((option) => option.setName('role').setDescription('Rôle'))
    .addUserOption((option) => option.setName('membre').setDescription('Membre'))
    .addChannelOption((option) =>
      option
        .setName('salon')
        .setDescription('Salon (ses fils compris)')
        .addChannelTypes(
          ChannelType.GuildText,
          ChannelType.GuildAnnouncement,
          ChannelType.GuildForum,
          ChannelType.GuildVoice,
        ),
    );

const command: Command = {
  data: new SlashCommandBuilder()
    .setName('security-admin')
    .setDescription('Configure la sécurité du serveur.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub.setName('config').setDescription('Affiche la configuration de la sécurité.'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('alerts')
        .setDescription('Choisit le salon et la gravité minimale des alertes au staff.')
        .addChannelOption((option) =>
          option
            .setName('salon')
            .setDescription('Salon des alertes (réservé au staff)')
            .addChannelTypes(ChannelType.GuildText),
        )
        .addStringOption((option) =>
          option
            .setName('gravite')
            .setDescription('Gravité minimale publiée')
            .addChoices(
              ...SEVERITIES.map((value) => ({ name: SEVERITY_LABELS[value].name, value })),
            ),
        )
        .addBooleanOption((option) =>
          option.setName('desactiver').setDescription('Ne plus publier aucune alerte'),
        )
        .addRoleOption((option) =>
          option.setName('role').setDescription('Rôle du staff mentionné dans les alertes graves'),
        )
        .addStringOption((option) =>
          option
            .setName('role-gravite')
            .setDescription(
              'Gravité minimale pour mentionner le rôle (Incident important par défaut)',
            )
            .addChoices(
              ...SEVERITIES.map((value) => ({ name: SEVERITY_LABELS[value].name, value })),
            ),
        )
        .addBooleanOption((option) =>
          option.setName('sans-role').setDescription('Ne plus mentionner de rôle'),
        )
        .addIntegerOption((option) =>
          option
            .setName('resume-heure')
            .setDescription('Heure du résumé quotidien des incidents (0 à 23, fuseau du serveur)')
            .setMinValue(0)
            .setMaxValue(23),
        )
        .addBooleanOption((option) =>
          option.setName('sans-resume').setDescription('Ne plus publier de résumé quotidien'),
        ),
    )
    .addSubcommand((sub) =>
      exemptionTargets(
        sub
          .setName('exempt-add')
          .setDescription('Exempte un rôle, un membre ou un salon des protections.'),
      ),
    )
    .addSubcommand((sub) =>
      exemptionTargets(sub.setName('exempt-remove').setDescription('Retire une exemption.')),
    )
    .addSubcommand((sub) =>
      sub
        .setName('test-alert')
        .setDescription(
          "Publie une alerte d'essai pour vérifier le salon (rien n'est enregistré).",
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('quarantine-setup')
        .setDescription(
          'Prépare la quarantaine : rôle, interdiction d’accès aux salons, salon de contact.',
        )
        .addRoleOption((option) =>
          option
            .setName('role')
            .setDescription('Rôle de quarantaine existant (créé automatiquement si vide)'),
        )
        .addChannelOption((option) =>
          option
            .setName('salon')
            .setDescription(
              'Salon où les membres en quarantaine peuvent écrire au staff (facultatif)',
            )
            .addChannelTypes(ChannelType.GuildText),
        ),
    )
    .addSubcommand((sub) => antiraidOptions(sub))
    .addSubcommand((sub) => raidChannelOptions(sub, true))
    .addSubcommand((sub) => raidChannelOptions(sub, false))
    .addSubcommand((sub) => newAccountOptions(sub))
    .addSubcommand((sub) => verificationSetupOptions(sub))
    .addSubcommand((sub) =>
      sub
        .setName('verification-disable')
        .setDescription('Désactive la vérification et retire son message.'),
    )
    .addSubcommand((sub) => ruleOptions(sub))
    .addSubcommand((sub) =>
      sub
        .setName('rules')
        .setDescription('Affiche les règles anti-spam, anti-lien et anti-mentions.'),
    )
    .addSubcommand((sub) => domainListOptions(sub, true))
    .addSubcommand((sub) => domainListOptions(sub, false))
    .addSubcommand((sub) => wordsOptions(sub))
    .addSubcommand((sub) => extensionsOptions(sub)),
  userPermissions: [PermissionFlagsBits.ManageGuild],
  cooldown: 3,

  async execute(interaction) {
    const guildId = interaction.guildId;
    const subcommand = interaction.options.getSubcommand();

    if (subcommand === 'config') {
      await interaction.reply({
        embeds: [
          baseEmbed()
            .setTitle('🔒 Configuration de la sécurité')
            .setDescription(
              await (async () => {
                const config = await getSecurityConfig(guildId);
                return `${describeConfig(config)}\n\n${describeRaidConfig(config)}`;
              })(),
            ),
        ],
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
      });
      return;
    }

    if (subcommand === 'alerts') {
      const data: SecurityConfigUpdate = {};
      const channel = interaction.options.getChannel('salon', false, [ChannelType.GuildText]);
      const disable = interaction.options.getBoolean('desactiver') ?? false;
      if (channel && disable) throw new BotError('Choisissez soit un salon, soit « desactiver ».');
      if (channel) {
        assertMemberCanAccess(interaction.member, channel, [PermissionFlagsBits.ViewChannel]);
        const resolved = await resolveAlertChannel(interaction.guild, {
          alertChannelId: channel.id,
        });
        if ('error' in resolved)
          throw new BotError(`Je ne peux pas publier dans ${channel} : ${resolved.error}.`);
        data.alertChannelId = channel.id;
      }
      if (disable) data.alertChannelId = null;
      const severity = interaction.options.getString('gravite') as IncidentSeverity | null;
      if (severity) data.alertMinSeverity = severity;

      const role = interaction.options.getRole('role');
      const withoutRole = interaction.options.getBoolean('sans-role') ?? false;
      if (role && withoutRole) throw new BotError('Choisissez soit un rôle, soit « sans-role ».');
      if (role) {
        if (role.id === interaction.guild.id || role.managed)
          throw new BotError('Choisissez un rôle du staff (ni @everyone, ni un rôle de bot).');
        data.alertRoleId = role.id;
      }
      if (withoutRole) data.alertRoleId = null;
      const roleSeverity = interaction.options.getString('role-gravite') as IncidentSeverity | null;
      if (roleSeverity) data.alertRoleMinSeverity = roleSeverity;

      const summaryHour = interaction.options.getInteger('resume-heure');
      const withoutSummary = interaction.options.getBoolean('sans-resume') ?? false;
      if (summaryHour !== null && withoutSummary)
        throw new BotError('Choisissez soit une heure de résumé, soit « sans-resume ».');
      if (summaryHour !== null) data.summaryHour = summaryHour;
      if (withoutSummary) data.summaryHour = null;

      if (Object.keys(data).length === 0) throw new BotError('Indiquez au moins un réglage.');
      const config = await updateSecurityConfig(guildId, data);
      const alertChannel = config.alertChannelId
        ? interaction.guild.channels.cache.get(config.alertChannelId)
        : undefined;
      const me = interaction.guild.members.me;
      const notes = [
        channel &&
        channel
          .permissionsFor(interaction.guild.roles.everyone)
          ?.has(PermissionFlagsBits.ViewChannel)
          ? '⚠️ Ce salon est visible par tous les membres : réservez-le au staff.'
          : null,
        // Un rôle non mentionnable n'est notifié que si le bot a « Mentionner @everyone » : on prévient
        // plutôt que de demander une permission de plus.
        role &&
        !role.mentionable &&
        !(
          alertChannel &&
          me &&
          alertChannel.permissionsFor(me).has(PermissionFlagsBits.MentionEveryone)
        )
          ? `⚠️ ${role} n'est pas mentionnable : activez « Permettre à tout le monde de @mentionner ce rôle » dans ses réglages, sinon la mention ne notifiera personne.`
          : null,
        (config.alertRoleId || config.summaryHour !== null) && !config.alertChannelId
          ? "⚠️ Aucun salon d'alertes : choisissez-en un avec `salon`."
          : null,
      ].filter(Boolean);
      const warning = notes.length > 0 ? `\n${notes.join('\n')}` : '';
      await interaction.reply({
        embeds: [successEmbed(`${describeConfig(config)}${warning}`)],
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
      });
      return;
    }

    if (subcommand === 'test-alert') {
      const config = await getSecurityConfig(guildId);
      const resolved = await resolveAlertChannel(interaction.guild, config);
      if ('error' in resolved) throw new BotError(`Alerte impossible : ${resolved.error}.`);
      const sample = buildIncidentEmbed({
        id: 0,
        guildId,
        number: 0,
        type: 'OTHER',
        severity: 'INFO',
        userId: null,
        rule: 'Alerte d’essai',
        action: 'Aucune',
        observed: false,
        details: `Alerte d'essai demandée par ${interaction.user}. Les vraies alertes ressembleront à celle-ci.`,
        channelId: null,
        status: 'OPEN',
        handledById: null,
        handledAt: null,
        note: null,
        createdAt: new Date(),
      }).setTitle('🧪 Alerte d’essai');
      await resolved.channel.send({ embeds: [sample], allowedMentions: { parse: [] } });
      await interaction.reply({
        embeds: [successEmbed(`Alerte d'essai publiée dans ${resolved.channel}.`)],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (subcommand === 'quarantine-setup') return setupQuarantine(interaction);
    if (subcommand === 'antiraid') return handleAntiraid(interaction);
    if (subcommand === 'raid-channel-add') return handleRaidChannel(interaction, true);
    if (subcommand === 'raid-channel-remove') return handleRaidChannel(interaction, false);
    if (subcommand === 'new-accounts') return handleNewAccounts(interaction);
    if (subcommand === 'verification-setup') return setupVerification(interaction);
    if (subcommand === 'verification-disable') return disableVerification(interaction);
    if (subcommand === 'rule') return handleRule(interaction);
    if (subcommand === 'rules') return handleRules(interaction);
    if (subcommand === 'whitelist') return handleDomainList(interaction, true);
    if (subcommand === 'blacklist') return handleDomainList(interaction, false);
    if (subcommand === 'words') return handleWords(interaction);
    if (subcommand === 'extensions') return handleExtensions(interaction);

    // Exemptions.
    const add = subcommand === 'exempt-add';
    const role = interaction.options.getRole('role');
    const user = interaction.options.getUser('membre');
    const channel = interaction.options.getChannel('salon');
    const targets = [role, user, channel].filter(Boolean);
    if (targets.length !== 1)
      throw new BotError('Indiquez exactement un rôle, un membre ou un salon.');
    let config: SecurityConfig;
    let label: string;
    if (role) {
      if (role.id === guildId)
        throw new BotError(
          'Le rôle @everyone ne peut pas être exempté : cela désactiverait toutes les protections.',
        );
      config = await toggleListEntry(guildId, 'exemptRoleIds', role.id, add, EXEMPTION_LIMIT);
      label = `le rôle ${role}`;
    } else if (user) {
      config = await toggleListEntry(guildId, 'exemptUserIds', user.id, add, EXEMPTION_LIMIT);
      label = `${user}`;
    } else {
      config = await toggleListEntry(
        guildId,
        'ignoredChannelIds',
        channel!.id,
        add,
        EXEMPTION_LIMIT,
      );
      label = `le salon <#${channel!.id}>`;
    }
    await interaction.reply({
      embeds: [
        successEmbed(
          `${add ? 'Exemption ajoutée' : 'Exemption retirée'} pour ${label}.\n\n${describeConfig(config)}`,
        ),
      ],
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
  },
};

export default command;
