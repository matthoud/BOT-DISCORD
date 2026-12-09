import {
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  type ChatInputCommandInteraction,
  type SlashCommandSubcommandBuilder,
} from 'discord.js';
import type { AccountRisk, SecurityConfig } from '@prisma/client';
import {
  toggleListEntry,
  updateSecurityConfig,
  type SecurityConfigUpdate,
} from '../../../core/database/repositories/security.repository';
import { BotError } from '../../../core/errors/BotError';
import { successEmbed } from '../../../core/ui/embeds';
import { assertMemberCanAccess } from '../../../utils/interaction';
import { RISK_LABELS, RISKS } from './new-accounts';

type Interaction = ChatInputCommandInteraction<'cached'>;

/** Nombre maximal de salons protégés (verrouillés pendant un raid). */
export const PROTECTED_CHANNEL_LIMIT = 25;
const NEVER = 'NEVER';

const RISK_CHOICES = [
  ...RISKS.map((risk) => ({ name: `À partir du risque ${RISK_LABELS[risk]}`, value: risk })),
  { name: 'Jamais', value: NEVER },
];

/* ----------------------------------------------------------- Définitions */

export function antiraidOptions(sub: SlashCommandSubcommandBuilder): SlashCommandSubcommandBuilder {
  return sub
    .setName('antiraid')
    .setDescription(
      'Règle la détection des raids et les actions automatiques (rien n’agit par défaut).',
    )
    .addBooleanOption((option) =>
      option.setName('actif').setDescription('Activer la détection des raids'),
    )
    .addIntegerOption((option) =>
      option
        .setName('seuil')
        .setDescription('Arrivées déclenchant l’alerte (le double : verrouillage)')
        .setMinValue(2)
        .setMaxValue(500),
    )
    .addIntegerOption((option) =>
      option
        .setName('fenetre')
        .setDescription('Fenêtre d’observation, en secondes')
        .setMinValue(5)
        .setMaxValue(3600),
    )
    .addIntegerOption((option) =>
      option
        .setName('comptes-recents')
        .setDescription('Arrivées de comptes récents déclenchant l’alerte (0 : critère ignoré)')
        .setMinValue(0)
        .setMaxValue(500),
    )
    .addBooleanOption((option) =>
      option
        .setName('quarantaine-arrivants')
        .setDescription('Mettre en quarantaine les arrivants pendant une alerte'),
    )
    .addIntegerOption((option) =>
      option
        .setName('mode-lent')
        .setDescription(
          'Mode lent des salons protégés pendant un verrouillage, en secondes (0 : aucun)',
        )
        .setMinValue(0)
        .setMaxValue(21600),
    )
    .addBooleanOption((option) =>
      option
        .setName('verrouiller')
        .setDescription('Bloquer l’écriture dans les salons protégés pendant un verrouillage'),
    )
    .addIntegerOption((option) =>
      option
        .setName('fin-auto')
        .setDescription('Retour à la normale après ce calme, en minutes (0 : fin manuelle)')
        .setMinValue(0)
        .setMaxValue(1440),
    );
}

export function raidChannelOptions(
  sub: SlashCommandSubcommandBuilder,
  add: boolean,
): SlashCommandSubcommandBuilder {
  return sub
    .setName(add ? 'raid-channel-add' : 'raid-channel-remove')
    .setDescription(
      add
        ? 'Ajoute un salon protégé (mode lent et verrouillage pendant un raid).'
        : 'Retire un salon protégé.',
    )
    .addChannelOption((option) =>
      option
        .setName('salon')
        .setDescription('Salon')
        .setRequired(true)
        .addChannelTypes(
          ChannelType.GuildText,
          ChannelType.GuildAnnouncement,
          ChannelType.GuildForum,
        ),
    );
}

export function newAccountOptions(
  sub: SlashCommandSubcommandBuilder,
): SlashCommandSubcommandBuilder {
  return sub
    .setName('new-accounts')
    .setDescription('Règle le traitement des comptes Discord récents (jamais de bannissement).')
    .addIntegerOption((option) =>
      option
        .setName('age-min')
        .setDescription('Âge en jours en dessous duquel un compte est récent (0 : désactivé)')
        .setMinValue(0)
        .setMaxValue(365),
    )
    .addStringOption((option) =>
      option
        .setName('alerte')
        .setDescription('Signaler au staff')
        .addChoices(...RISK_CHOICES),
    )
    .addStringOption((option) =>
      option
        .setName('quarantaine')
        .setDescription('Mettre en quarantaine')
        .addChoices(...RISK_CHOICES),
    );
}

/* -------------------------------------------------------------- Résumé */

export function describeRaidConfig(config: SecurityConfig): string {
  const actions = [
    config.raidQuarantineNewcomers ? 'quarantaine des arrivants (alerte et verrouillage)' : null,
    config.raidSlowmodeSeconds > 0
      ? `mode lent ${config.raidSlowmodeSeconds} s (verrouillage)`
      : null,
    config.raidLockChannels ? 'écriture bloquée (verrouillage)' : null,
  ].filter(Boolean);
  const risk = (value: AccountRisk | null) =>
    value ? `dès le risque ${RISK_LABELS[value]}` : 'jamais';
  return [
    `**Anti-raid** : ${config.antiRaidEnabled ? 'actif' : 'désactivé'} — alerte à ${config.raidJoinThreshold} arrivées en ${config.raidJoinWindowSeconds} s${
      config.raidRecentAccountThreshold > 0
        ? ` ou ${config.raidRecentAccountThreshold} comptes récents`
        : ''
    }, verrouillage au double`,
    `**Actions** : ${actions.length > 0 ? actions.join(', ') : 'aucune (incidents et alertes seulement)'}`,
    `**Salons protégés** : ${config.raidProtectedChannelIds.length > 0 ? config.raidProtectedChannelIds.map((id) => `<#${id}>`).join(', ') : 'aucun'}`,
    `**Fin automatique** : ${config.raidAutoEndMinutes > 0 ? `après ${config.raidAutoEndMinutes} min sans arrivée suspecte` : 'manuelle (`/security raid-end`)'}`,
    `**Comptes récents** : moins de ${config.newAccountMinDays} jour(s)${config.newAccountMinDays === 0 ? ' (désactivé)' : ''} — signalement ${risk(
      config.newAccountAlertRisk,
    )}, quarantaine ${risk(config.newAccountQuarantineRisk)}`,
  ].join('\n');
}

function warnings(config: SecurityConfig): string {
  const list = [
    (config.raidQuarantineNewcomers || config.newAccountQuarantineRisk) && !config.quarantineRoleId
      ? 'Aucun rôle de quarantaine : lancez `/security-admin quarantine-setup`, sinon la quarantaine ne pourra pas s’appliquer.'
      : null,
    (config.raidLockChannels || config.raidSlowmodeSeconds > 0) &&
    config.raidProtectedChannelIds.length === 0
      ? 'Aucun salon protégé : ajoutez-en avec `/security-admin raid-channel-add`.'
      : null,
  ].filter(Boolean);
  return list.length > 0 ? `\n\n⚠️ ${list.join('\n⚠️ ')}` : '';
}

/* -------------------------------------------------------------- Actions */

export async function handleAntiraid(interaction: Interaction): Promise<void> {
  const data: SecurityConfigUpdate = {};
  const read = <T>(value: T | null, key: keyof SecurityConfigUpdate) => {
    if (value !== null) (data as Record<string, unknown>)[key] = value;
  };
  read(interaction.options.getBoolean('actif'), 'antiRaidEnabled');
  read(interaction.options.getInteger('seuil'), 'raidJoinThreshold');
  read(interaction.options.getInteger('fenetre'), 'raidJoinWindowSeconds');
  read(interaction.options.getInteger('comptes-recents'), 'raidRecentAccountThreshold');
  read(interaction.options.getBoolean('quarantaine-arrivants'), 'raidQuarantineNewcomers');
  read(interaction.options.getInteger('mode-lent'), 'raidSlowmodeSeconds');
  read(interaction.options.getBoolean('verrouiller'), 'raidLockChannels');
  read(interaction.options.getInteger('fin-auto'), 'raidAutoEndMinutes');
  const config = await updateSecurityConfig(interaction.guildId, data);
  await interaction.reply({
    embeds: [successEmbed(`${describeRaidConfig(config)}${warnings(config)}`)],
    flags: MessageFlags.Ephemeral,
    allowedMentions: { parse: [] },
  });
}

export async function handleRaidChannel(interaction: Interaction, add: boolean): Promise<void> {
  const channel = interaction.options.getChannel('salon', true);
  if (add) {
    assertMemberCanAccess(interaction.member, channel, [PermissionFlagsBits.ViewChannel]);
    const me = interaction.guild.members.me ?? (await interaction.guild.members.fetchMe());
    if (
      !channel
        .permissionsFor(me)
        .has([PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles])
    ) {
      throw new BotError(
        `Je ne pourrai pas verrouiller ${channel} : il me manque « Gérer les salons » ou « Gérer les permissions » dans ce salon.`,
      );
    }
  }
  const config = await toggleListEntry(
    interaction.guildId,
    'raidProtectedChannelIds',
    channel.id,
    add,
    PROTECTED_CHANNEL_LIMIT,
  );
  await interaction.reply({
    embeds: [
      successEmbed(
        `${add ? 'Salon protégé ajouté' : 'Salon protégé retiré'} : ${channel}.\n\n${describeRaidConfig(config)}`,
      ),
    ],
    flags: MessageFlags.Ephemeral,
    allowedMentions: { parse: [] },
  });
}

export async function handleNewAccounts(interaction: Interaction): Promise<void> {
  const data: SecurityConfigUpdate = {};
  const minDays = interaction.options.getInteger('age-min');
  if (minDays !== null) data.newAccountMinDays = minDays;
  const alert = interaction.options.getString('alerte');
  if (alert !== null) data.newAccountAlertRisk = alert === NEVER ? null : (alert as AccountRisk);
  const quarantine = interaction.options.getString('quarantaine');
  if (quarantine !== null)
    data.newAccountQuarantineRisk = quarantine === NEVER ? null : (quarantine as AccountRisk);
  const config = await updateSecurityConfig(interaction.guildId, data);
  await interaction.reply({
    embeds: [
      successEmbed(
        `${describeRaidConfig(config)}\n\n-# Risque élevé : compte de moins de 24 h · moyen : plus jeune que l’âge minimal · faible : moins du double de cet âge et sans avatar. Un compte récent n’est jamais banni automatiquement.${warnings(config)}`,
      ),
    ],
    flags: MessageFlags.Ephemeral,
    allowedMentions: { parse: [] },
  });
}
