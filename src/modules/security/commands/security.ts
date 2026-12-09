import { MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import type { IncidentSeverity, IncidentStatus, IncidentType, SecurityLevel } from '@prisma/client';
import {
  countIncidents,
  countIncidentsBySeverity,
  getIncident,
  getSecurityConfig,
  listIncidents,
  type IncidentFilters,
} from '../../../core/database/repositories/security.repository';
import {
  countVerifications,
  listVerifications,
  type VerificationStatus,
} from '../../../core/database/repositories/verification.repository';
import { BotError } from '../../../core/errors/BotError';
import { baseEmbed, successEmbed } from '../../../core/ui/embeds';
import { paginate } from '../../../core/ui/paginate';
import type { Command } from '../../../types';
import { timestamp, truncate } from '../../../utils/format';
import { buildIncidentButtons, buildIncidentEmbed, resolveAlertChannel } from '../services/alerts';
import {
  endRaidManually,
  LEVEL_LABELS,
  pendingRestorations,
  setLevelManually,
} from '../services/antiraid.service';
import {
  severitiesFrom,
  SEVERITIES,
  SEVERITY_LABELS,
  STATUS_LABELS,
  TYPE_LABELS,
} from '../services/labels';

const PAGE_SIZE = 8;
const DAY_MS = 24 * 60 * 60 * 1000;
const PERIODS = [
  { name: 'Dernières 24 heures', value: '1' },
  { name: '7 derniers jours', value: '7' },
  { name: '30 derniers jours', value: '30' },
];

const command: Command = {
  data: new SlashCommandBuilder()
    .setName('security')
    .setDescription('Consulte la sécurité du serveur et ses incidents.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addSubcommand((sub) =>
      sub.setName('status').setDescription('Résumé de la sécurité du serveur.'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('incidents')
        .setDescription('Liste les incidents de sécurité, du plus récent au plus ancien.')
        .addStringOption((option) =>
          option
            .setName('gravite')
            .setDescription('Gravité minimale')
            .addChoices(
              ...SEVERITIES.map((value) => ({ name: SEVERITY_LABELS[value].name, value })),
            ),
        )
        .addUserOption((option) => option.setName('membre').setDescription('Membre concerné'))
        .addStringOption((option) =>
          option
            .setName('periode')
            .setDescription('Période')
            .addChoices(...PERIODS),
        )
        .addStringOption((option) =>
          option
            .setName('statut')
            .setDescription('Statut de traitement')
            .addChoices(
              ...(Object.entries(STATUS_LABELS) as [IncidentStatus, string][]).map(
                ([value, name]) => ({ name, value }),
              ),
            ),
        )
        .addStringOption((option) =>
          option
            .setName('type')
            .setDescription("Type d'incident")
            .addChoices(
              ...(Object.entries(TYPE_LABELS) as [IncidentType, string][]).map(([value, name]) => ({
                name,
                value,
              })),
            ),
        )
        .addStringOption((option) =>
          option
            .setName('regle')
            .setDescription('Texte de la règle déclenchée, par exemple « Phishing »')
            .setMaxLength(100),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('incident')
        .setDescription("Affiche le détail d'un incident et permet de le traiter.")
        .addIntegerOption((option) =>
          option
            .setName('numero')
            .setDescription("Numéro de l'incident")
            .setMinValue(1)
            .setRequired(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('raid-start')
        .setDescription(
          'Passe le serveur à un niveau de sécurité élevé (actions anti-raid configurées).',
        )
        .addStringOption((option) =>
          option
            .setName('niveau')
            .setDescription('Niveau à appliquer')
            .setRequired(true)
            .addChoices(
              ...(['VIGILANCE', 'ALERT', 'LOCKDOWN'] as const).map((value) => ({
                name: `${LEVEL_LABELS[value].emoji} ${LEVEL_LABELS[value].name}`,
                value,
              })),
            ),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('raid-end')
        .setDescription('Revient au niveau normal et restaure les salons verrouillés.')
        .addBooleanOption((option) =>
          option
            .setName('lever-quarantaines')
            .setDescription('Lever aussi les quarantaines posées par l’anti-raid (non par défaut)'),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('verifications')
        .setDescription(
          'Journal des vérifications de membres : en attente, validées, arrivées à échéance.',
        )
        .addStringOption((option) =>
          option
            .setName('statut')
            .setDescription('Statut')
            .addChoices(
              { name: 'En attente', value: 'pending' },
              { name: 'Validées', value: 'verified' },
              { name: 'Arrivées à échéance', value: 'expired' },
            ),
        ),
    ),
  userPermissions: [PermissionFlagsBits.ModerateMembers],
  cooldown: 3,

  async execute(interaction) {
    const guildId = interaction.guildId;
    const subcommand = interaction.options.getSubcommand();

    if (subcommand === 'verifications') {
      const status = interaction.options.getString('statut') as VerificationStatus | null;
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const total = await countVerifications(guildId, status);
      const title = `✅ Vérifications (${total})`;
      if (total === 0) {
        await interaction.editReply({
          embeds: [baseEmbed().setTitle(title).setDescription('Aucune vérification enregistrée.')],
        });
        return;
      }
      await paginate(interaction, Math.ceil(total / PAGE_SIZE), async (page) => {
        const rows = await listVerifications(guildId, status, page, PAGE_SIZE);
        const lines = rows.map((row) => {
          const state = row.verifiedAt
            ? `✅ vérifié ${timestamp(row.verifiedAt, 'R')}`
            : row.expiredAt
              ? row.kicked
                ? `👢 exclu ${timestamp(row.expiredAt, 'R')}`
                : `⚠️ non vérifié à l’échéance ${timestamp(row.expiredAt, 'R')}`
              : `⏳ en attente${row.expiresAt ? `, échéance ${timestamp(row.expiresAt, 'R')}` : ''}`;
          return `<@${row.userId}> · arrivé ${timestamp(row.joinedAt, 'R')} · ${state}`;
        });
        return baseEmbed().setTitle(title).setDescription(lines.join('\n'));
      });
      return;
    }

    if (subcommand === 'raid-start') {
      const level = interaction.options.getString('niveau', true) as SecurityLevel;
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const config = await setLevelManually(interaction.guild, level, interaction.member);
      const label = LEVEL_LABELS[level];
      await interaction.editReply({
        embeds: [
          successEmbed(
            `Niveau de sécurité : ${label.emoji} **${label.name}**. ${
              config.levelUntil
                ? `Retour automatique à la normale ${timestamp(config.levelUntil, 'R')} sans nouvelle arrivée suspecte.`
                : 'Fin manuelle avec `/security raid-end`.'
            }\nLe détail des actions appliquées est dans l’incident correspondant (\`/security incidents\`).`,
          ),
        ],
      });
      return;
    }

    if (subcommand === 'raid-end') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const report = await endRaidManually(
        interaction.guild,
        interaction.member,
        interaction.options.getBoolean('lever-quarantaines') ?? false,
      );
      const lines = [
        report.previous === 'NORMAL'
          ? 'Le serveur était déjà au niveau normal.'
          : 'Retour au niveau normal.',
        report.lockdown.changed > 0 ? `${report.lockdown.changed} salon(s) restauré(s).` : null,
        report.lockdown.failed.length > 0
          ? `⚠️ ${report.lockdown.failed.length} salon(s) non restauré(s) : ${report.lockdown.failed.map((id) => `<#${id}>`).join(', ')}. Vérifiez mes permissions, puis relancez la commande.`
          : null,
        report.released > 0 ? `${report.released} quarantaine(s) anti-raid levée(s).` : null,
      ].filter(Boolean);
      await interaction.editReply({
        embeds: [successEmbed(lines.join('\n'))],
        allowedMentions: { parse: [] },
      });
      return;
    }

    if (subcommand === 'incident') {
      const incident = await getIncident(guildId, interaction.options.getInteger('numero', true));
      if (!incident) throw new BotError('Incident introuvable sur ce serveur.');
      await interaction.reply({
        embeds: [buildIncidentEmbed(incident)],
        components: buildIncidentButtons(incident),
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
      });
      return;
    }

    if (subcommand === 'status') {
      const config = await getSecurityConfig(guildId);
      const [day, week, open, alert] = await Promise.all([
        countIncidentsBySeverity(guildId, new Date(Date.now() - DAY_MS)),
        countIncidentsBySeverity(guildId, new Date(Date.now() - 7 * DAY_MS)),
        countIncidents(guildId, { status: 'OPEN' }),
        resolveAlertChannel(interaction.guild, config),
      ]);
      const counts = (byLevel: Record<IncidentSeverity, number>) =>
        SEVERITIES.map(
          (severity) => `${SEVERITY_LABELS[severity].emoji} ${byLevel[severity]}`,
        ).join(' · ');
      const level = LEVEL_LABELS[config.level];
      const pending = await pendingRestorations(guildId);
      const raid = [
        `${level.emoji} **${level.name}**${config.levelSince && config.level !== 'NORMAL' ? ` depuis ${timestamp(config.levelSince, 'R')}` : ''}${
          config.levelUntil ? `, fin automatique ${timestamp(config.levelUntil, 'R')}` : ''
        }`,
        config.antiRaidEnabled
          ? `Anti-raid actif : alerte à ${config.raidJoinThreshold} arrivées en ${config.raidJoinWindowSeconds} s.`
          : 'Anti-raid désactivé (`/security-admin antiraid`).',
        pending > 0
          ? `⚠️ ${pending} salon(s) encore verrouillé(s) : relancez \`/security raid-end\`.`
          : null,
      ]
        .filter(Boolean)
        .join('\n');
      const alerts =
        'channel' in alert
          ? `${alert.channel}, à partir de « ${SEVERITY_LABELS[config.alertMinSeverity].name} »`
          : `⚠️ Aucune alerte publiée : ${alert.error}.`;
      await interaction.reply({
        embeds: [
          baseEmbed()
            .setTitle(`🔒 Sécurité — ${interaction.guild.name}`)
            .addFields(
              { name: 'Niveau de sécurité', value: raid },
              { name: 'Alertes au staff', value: alerts },
              { name: 'Incidents (24 h)', value: counts(day), inline: true },
              { name: 'Incidents (7 jours)', value: counts(week), inline: true },
              { name: 'À traiter', value: String(open), inline: true },
              {
                name: 'Exemptions',
                value: `${config.exemptRoleIds.length} rôle(s), ${config.exemptUserIds.length} membre(s), ${config.ignoredChannelIds.length} salon(s) ignoré(s). Administrateurs et propriétaire toujours exemptés.`,
              },
            )
            .setFooter({
              text: 'Détail : /security incidents · Réglages : /security-admin config',
            }),
        ],
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
      });
      return;
    }

    const filters: IncidentFilters = {};
    const severity = interaction.options.getString('gravite') as IncidentSeverity | null;
    if (severity) filters.severities = severitiesFrom(severity);
    const member = interaction.options.getUser('membre');
    if (member) filters.userId = member.id;
    const period = interaction.options.getString('periode');
    if (period) filters.since = new Date(Date.now() - Number(period) * DAY_MS);
    const status = interaction.options.getString('statut') as IncidentStatus | null;
    if (status) filters.status = status;
    const type = interaction.options.getString('type') as IncidentType | null;
    if (type) filters.type = type;
    const rule = interaction.options.getString('regle')?.trim();
    if (rule) filters.rule = rule;

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const total = await countIncidents(guildId, filters);
    const title = `🔒 Incidents de sécurité (${total})`;
    if (total === 0) {
      await interaction.editReply({
        embeds: [baseEmbed().setTitle(title).setDescription('Aucun incident ne correspond.')],
      });
      return;
    }
    await paginate(interaction, Math.ceil(total / PAGE_SIZE), async (page) => {
      const incidents = await listIncidents(guildId, filters, page, PAGE_SIZE);
      const lines = incidents.map(
        (incident) =>
          `**n°${incident.number}** ${SEVERITY_LABELS[incident.severity].emoji} ${TYPE_LABELS[incident.type]} · ${
            incident.userId ? `<@${incident.userId}>` : 'aucun membre'
          } · ${timestamp(incident.createdAt, 'R')}\n└ ${truncate(incident.rule, 60)} → ${truncate(incident.action, 60)}${
            incident.observed ? ' (observation)' : ''
          } · ${STATUS_LABELS[incident.status]}`,
      );
      return baseEmbed()
        .setTitle(title)
        .setDescription(lines.join('\n'))
        .setFooter({ text: 'Détail et traitement : /security incident numero:…' });
    });
  },
};

export default command;
