import {
  ChannelType,
  MessageFlags,
  type ChatInputCommandInteraction,
  type SlashCommandSubcommandBuilder,
} from 'discord.js';
import type { RuleAction, SecurityRule, SecurityRuleType } from '@prisma/client';
import {
  addBannedTerm,
  getSecurityConfig,
  listBannedTerms,
  listSecurityRules,
  removeBannedTerm,
  saveSecurityRule,
  toggleListEntry,
  toggleRuleListEntry,
  updateSecurityConfig,
  type SecurityRuleUpdate,
} from '../../../../core/database/repositories/security.repository';
import { BotError } from '../../../../core/errors/BotError';
import { baseEmbed, successEmbed } from '../../../../core/ui/embeds';
import { formatDuration } from '../../../../utils/duration';
import { normalizeDomainInput } from './domains';
import { ACTION_LABELS, ACTIONS, RULE_ORDER, RULES } from './rules';
import {
  DEFAULT_BLOCKED_EXTENSIONS,
  normalizeExtension,
  normalizeTerm,
  TERM_MAX_LENGTH,
} from './words';

type Interaction = ChatInputCommandInteraction<'cached'>;

export const DOMAIN_LIST_LIMIT = 100;
export const TERM_LIMIT = 200;
export const EXTENSION_LIMIT = 50;
const RULE_LIST_LIMIT = 25;

/* ----------------------------------------------------------- Définitions */

export function ruleOptions(sub: SlashCommandSubcommandBuilder): SlashCommandSubcommandBuilder {
  return sub
    .setName('rule')
    .setDescription('Active et règle une protection : spam, liens, mentions, mots, fichiers.')
    .addStringOption((option) =>
      option
        .setName('regle')
        .setDescription('Règle')
        .setRequired(true)
        .addChoices(...RULE_ORDER.map((type) => ({ name: RULES[type].label, value: type }))),
    )
    .addBooleanOption((option) => option.setName('actif').setDescription('Activer la règle'))
    .addStringOption((option) =>
      option
        .setName('action')
        .setDescription('Réaction (supprimer le message par défaut)')
        .addChoices(...ACTIONS.map((action) => ({ name: ACTION_LABELS[action], value: action }))),
    )
    .addIntegerOption((option) =>
      option
        .setName('seuil')
        .setDescription('Seuil de déclenchement')
        .setMinValue(1)
        .setMaxValue(1000),
    )
    .addIntegerOption((option) =>
      option
        .setName('fenetre')
        .setDescription('Fenêtre d’observation, en secondes')
        .setMinValue(1)
        .setMaxValue(3600),
    )
    .addIntegerOption((option) =>
      option
        .setName('duree')
        .setDescription('Durée de l’exclusion temporaire ou de la quarantaine, en minutes')
        .setMinValue(1)
        .setMaxValue(40320),
    )
    .addRoleOption((option) =>
      option
        .setName('role-exempte')
        .setDescription('Ajoute ou retire un rôle exempté de cette règle'),
    )
    .addChannelOption((option) =>
      option
        .setName('salon-ignore')
        .setDescription('Ajoute ou retire un salon ignoré par cette règle')
        .addChannelTypes(
          ChannelType.GuildText,
          ChannelType.GuildAnnouncement,
          ChannelType.GuildForum,
          ChannelType.GuildVoice,
        ),
    );
}

export function domainListOptions(
  sub: SlashCommandSubcommandBuilder,
  allowed: boolean,
): SlashCommandSubcommandBuilder {
  return sub
    .setName(allowed ? 'whitelist' : 'blacklist')
    .setDescription(
      allowed
        ? 'Domaines toujours autorisés par les règles de liens.'
        : 'Domaines interdits (sous-domaines compris).',
    )
    .addStringOption((option) =>
      option
        .setName('action')
        .setDescription('Action')
        .setRequired(true)
        .addChoices(
          { name: 'Ajouter', value: 'add' },
          { name: 'Retirer', value: 'remove' },
          { name: 'Afficher', value: 'list' },
        ),
    )
    .addStringOption((option) =>
      option.setName('domaine').setDescription('Domaine, par exemple exemple.fr').setMaxLength(253),
    );
}

export function wordsOptions(sub: SlashCommandSubcommandBuilder): SlashCommandSubcommandBuilder {
  return sub
    .setName('words')
    .setDescription('Mots et expressions interdits (règle « Mots interdits »).')
    .addStringOption((option) =>
      option
        .setName('action')
        .setDescription('Action')
        .setRequired(true)
        .addChoices(
          { name: 'Ajouter', value: 'add' },
          { name: 'Retirer', value: 'remove' },
          { name: 'Afficher', value: 'list' },
        ),
    )
    .addStringOption((option) =>
      option
        .setName('terme')
        .setDescription('Mot ou expression (accents et majuscules ignorés)')
        .setMaxLength(TERM_MAX_LENGTH),
    )
    .addBooleanOption((option) =>
      option
        .setName('partiel')
        .setDescription('Chercher aussi à l’intérieur des mots (non par défaut : mots entiers)'),
    );
}

export function extensionsOptions(
  sub: SlashCommandSubcommandBuilder,
): SlashCommandSubcommandBuilder {
  return sub
    .setName('extensions')
    .setDescription('Extensions de fichiers interdites (règle « Fichiers interdits »).')
    .addStringOption((option) =>
      option
        .setName('action')
        .setDescription('Action')
        .setRequired(true)
        .addChoices(
          { name: 'Ajouter', value: 'add' },
          { name: 'Retirer', value: 'remove' },
          { name: 'Afficher', value: 'list' },
          { name: 'Rétablir la liste par défaut', value: 'reset' },
        ),
    )
    .addStringOption((option) =>
      option.setName('extension').setDescription('Extension, par exemple exe').setMaxLength(12),
    );
}

/* ------------------------------------------------------------- Résumés */

function describeRule(rule: SecurityRule | undefined, type: SecurityRuleType): string {
  const info = RULES[type];
  if (!rule?.enabled) return `⚪ **${info.label}** : inactive`;
  const threshold = rule.threshold ?? info.defaultThreshold;
  const window = rule.windowSeconds ?? info.defaultWindowSeconds;
  const limits = info.thresholdLabel
    ? ` — ${threshold} ${info.thresholdLabel}${info.defaultWindowSeconds ? ` en ${window} s` : ''}`
    : '';
  const sanction =
    rule.action === 'TIMEOUT' || rule.action === 'QUARANTINE'
      ? ` (${formatDuration(rule.timeoutSeconds)})`
      : '';
  const exemptions = [
    rule.exemptRoleIds.length > 0
      ? `exempte ${rule.exemptRoleIds.map((id) => `<@&${id}>`).join(' ')}`
      : null,
    rule.ignoredChannelIds.length > 0
      ? `ignore ${rule.ignoredChannelIds.map((id) => `<#${id}>`).join(' ')}`
      : null,
  ].filter(Boolean);
  return `🟢 **${info.label}**${limits} → ${ACTION_LABELS[rule.action]}${sanction}${exemptions.length > 0 ? `\n└ ${exemptions.join(' · ')}` : ''}`;
}

export async function describeRules(guildId: string): Promise<string> {
  const rules = new Map((await listSecurityRules(guildId)).map((rule) => [rule.type, rule]));
  return RULE_ORDER.map((type) => describeRule(rules.get(type), type)).join('\n');
}

/* -------------------------------------------------------------- Actions */

export async function handleRule(interaction: Interaction): Promise<void> {
  const type = interaction.options.getString('regle', true) as SecurityRuleType;
  const data: SecurityRuleUpdate = {};
  const enabled = interaction.options.getBoolean('actif');
  if (enabled !== null) data.enabled = enabled;
  const action = interaction.options.getString('action') as RuleAction | null;
  if (action) data.action = action;
  const threshold = interaction.options.getInteger('seuil');
  if (threshold !== null) data.threshold = threshold;
  const windowSeconds = interaction.options.getInteger('fenetre');
  if (windowSeconds !== null) data.windowSeconds = windowSeconds;
  const minutes = interaction.options.getInteger('duree');
  if (minutes !== null) data.timeoutSeconds = minutes * 60;
  if (data.action === 'TIMEOUT' && (data.timeoutSeconds ?? 0) > 28 * 86_400) {
    throw new BotError('Une exclusion temporaire dure 28 jours au plus (limite de Discord).');
  }

  const role = interaction.options.getRole('role-exempte');
  const channel = interaction.options.getChannel('salon-ignore');
  const current = (await listSecurityRules(interaction.guildId)).find((rule) => rule.type === type);
  // Une règle réglée pour la première fois est active, sauf indication contraire.
  if (!current && data.enabled === undefined) data.enabled = true;
  let rule = await saveSecurityRule(interaction.guildId, type, data);
  if (role) {
    if (role.id === interaction.guildId)
      throw new BotError('Le rôle @everyone ne peut pas être exempté.');
    rule = await toggleRuleListEntry(
      interaction.guildId,
      type,
      'exemptRoleIds',
      role.id,
      !rule.exemptRoleIds.includes(role.id),
      RULE_LIST_LIMIT,
    );
  }
  if (channel) {
    rule = await toggleRuleListEntry(
      interaction.guildId,
      type,
      'ignoredChannelIds',
      channel.id,
      !rule.ignoredChannelIds.includes(channel.id),
      RULE_LIST_LIMIT,
    );
  }

  const config = await getSecurityConfig(interaction.guildId);
  const notes = [
    rule.action === 'QUARANTINE' && !config.quarantineRoleId
      ? '⚠️ Aucun rôle de quarantaine : lancez `/security-admin quarantine-setup`.'
      : null,
    type === 'LINK_BLACKLIST' && config.blockedDomains.length === 0
      ? '⚠️ Aucun domaine interdit : ajoutez-en avec `/security-admin blacklist`.'
      : null,
    type === 'BANNED_WORDS' && (await listBannedTerms(interaction.guildId)).length === 0
      ? '⚠️ Aucun mot interdit : ajoutez-en avec `/security-admin words`.'
      : null,
    type === 'FORBIDDEN_FILES' && config.blockedExtensions.length === 0
      ? '⚠️ Aucune extension interdite : ajoutez-en avec `/security-admin extensions`.'
      : null,
    rule.action === 'WARN'
      ? '-# Les avertissements passent par le module Modération, qui doit être actif.'
      : null,
  ].filter(Boolean);
  await interaction.reply({
    embeds: [
      successEmbed(
        `${describeRule(rule, type)}${notes.length > 0 ? `\n\n${notes.join('\n')}` : ''}`,
      ),
    ],
    flags: MessageFlags.Ephemeral,
    allowedMentions: { parse: [] },
  });
}

export async function handleRules(interaction: Interaction): Promise<void> {
  await interaction.reply({
    embeds: [
      baseEmbed()
        .setTitle('🛡️ Règles de protection des messages')
        .setDescription(await describeRules(interaction.guildId))
        .setFooter({
          text: 'Réglage : /security-admin rule · Administrateurs, propriétaire et exemptions générales jamais visés.',
        }),
    ],
    flags: MessageFlags.Ephemeral,
    allowedMentions: { parse: [] },
  });
}

export async function handleDomainList(interaction: Interaction, allowed: boolean): Promise<void> {
  const field = allowed ? 'allowedDomains' : 'blockedDomains';
  const action = interaction.options.getString('action', true);
  const title = allowed ? 'Domaines autorisés' : 'Domaines interdits';
  if (action === 'list') {
    const domains = (await getSecurityConfig(interaction.guildId))[field];
    await interaction.reply({
      embeds: [
        baseEmbed()
          .setTitle(`${title} (${domains.length})`)
          .setDescription(
            domains.length > 0 ? domains.map((domain) => `\`${domain}\``).join(', ') : 'Aucun.',
          ),
      ],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const raw = interaction.options.getString('domaine');
  const domain = raw ? normalizeDomainInput(raw) : null;
  if (!domain) throw new BotError('Indiquez un domaine valide, par exemple `exemple.fr`.');
  const config = await toggleListEntry(
    interaction.guildId,
    field,
    domain,
    action === 'add',
    DOMAIN_LIST_LIMIT,
  );
  await interaction.reply({
    embeds: [
      successEmbed(
        `${action === 'add' ? 'Ajouté' : 'Retiré'} : \`${domain}\` (sous-domaines compris). ${title} : ${config[field].length}.`,
      ),
    ],
    flags: MessageFlags.Ephemeral,
  });
}

/** Liste affichable dans une description d'embed (4 096 caractères au plus). */
function listing(items: string[]): string {
  if (items.length === 0) return 'Aucun.';
  let text = '';
  for (const [index, item] of items.entries()) {
    const next = `${text}${index > 0 ? ', ' : ''}${item}`;
    if (next.length > 3900) return `${text}… (+${items.length - index})`;
    text = next;
  }
  return text;
}

export async function handleWords(interaction: Interaction): Promise<void> {
  const action = interaction.options.getString('action', true);
  if (action === 'list') {
    const terms = await listBannedTerms(interaction.guildId);
    await interaction.reply({
      embeds: [
        baseEmbed()
          .setTitle(`Mots interdits (${terms.length}/${TERM_LIMIT})`)
          .setDescription(
            listing(
              terms.map((entry) => `\`${entry.term}\`${entry.partial ? ' *(partiel)*' : ''}`),
            ),
          )
          .setFooter({
            text: 'Recherche par mots entiers, sauf termes partiels. Majuscules, accents et déguisements (c0nn4rd, c.o.n) ignorés.',
          }),
      ],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const raw = interaction.options.getString('terme');
  const term = raw ? normalizeTerm(raw) : null;
  if (!term) throw new BotError('Indiquez un mot ou une expression contenant au moins une lettre.');
  if (action === 'remove') {
    if (!(await removeBannedTerm(interaction.guildId, term)))
      throw new BotError(`\`${term}\` ne fait pas partie des mots interdits.`);
    await interaction.reply({
      embeds: [successEmbed(`Retiré des mots interdits : \`${term}\`.`)],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const partial = interaction.options.getBoolean('partiel') ?? false;
  if (partial && term.replace(/ /gu, '').length < 3)
    throw new BotError(
      'Un terme partiel doit compter au moins 3 lettres : il bloquerait trop de mots.',
    );
  const added = await addBannedTerm(
    interaction.guildId,
    term,
    partial,
    interaction.user.id,
    TERM_LIMIT,
  );
  if (!added) throw new BotError(`La liste est limitée à ${TERM_LIMIT} mots ou expressions.`);
  const rule = (await listSecurityRules(interaction.guildId)).find(
    (entry) => entry.type === 'BANNED_WORDS',
  );
  await interaction.reply({
    embeds: [
      successEmbed(
        `Interdit : \`${term}\` (${partial ? 'aussi à l’intérieur des mots' : 'mot ou expression entière'}).${
          rule?.enabled
            ? ''
            : '\n⚠️ La règle est inactive : `/security-admin rule regle:Mots interdits`.'
        }`,
      ),
    ],
    flags: MessageFlags.Ephemeral,
  });
}

export async function handleExtensions(interaction: Interaction): Promise<void> {
  const action = interaction.options.getString('action', true);
  if (action === 'list' || action === 'reset') {
    const config =
      action === 'reset'
        ? await updateSecurityConfig(interaction.guildId, {
            blockedExtensions: DEFAULT_BLOCKED_EXTENSIONS,
          })
        : await getSecurityConfig(interaction.guildId);
    await interaction.reply({
      embeds: [
        baseEmbed()
          .setTitle(
            `${action === 'reset' ? 'Liste rétablie — ' : ''}Extensions interdites (${config.blockedExtensions.length})`,
          )
          .setDescription(listing(config.blockedExtensions.map((ext) => `\`.${ext}\``))),
      ],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const raw = interaction.options.getString('extension');
  const extension = raw ? normalizeExtension(raw) : null;
  if (!extension) throw new BotError('Indiquez une extension valide, par exemple `exe`.');
  const config = await toggleListEntry(
    interaction.guildId,
    'blockedExtensions',
    extension,
    action === 'add',
    EXTENSION_LIMIT,
  );
  await interaction.reply({
    embeds: [
      successEmbed(
        `${action === 'add' ? 'Interdite' : 'Autorisée'} : \`.${extension}\`. Extensions interdites : ${config.blockedExtensions.length}.`,
      ),
    ],
    flags: MessageFlags.Ephemeral,
  });
}
