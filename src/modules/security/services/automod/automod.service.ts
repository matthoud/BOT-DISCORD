import { escapeMarkdown, PermissionFlagsBits, type GuildMember, type Message } from 'discord.js';
import type { RuleAction, SecurityConfig, SecurityRule, SecurityRuleType } from '@prisma/client';
import {
  getSecurityConfig,
  listBannedTerms,
  listSecurityRules,
} from '../../../../core/database/repositories/security.repository';
import { isModuleEnabled } from '../../../../core/database/repositories/module.repository';
import { appEvents } from '../../../../core/events/bus';
import { markRemovedByGuard, wasRemovedByGuard } from '../../../../core/messages/guards';
import { logger } from '../../../../core/logger';
import { formatDuration } from '../../../../utils/duration';
import { isExempt } from '../exemptions';
import { reportIncident } from '../incidents.service';
import { MODULE_ID } from '../labels';
import { quarantineMember } from '../quarantine.service';
import {
  detect,
  RULE_ORDER,
  RULES,
  type DetectionContext,
  type TrackedMessage,
  type Violation,
} from './rules';
import {
  extractInviteCodes,
  extractUrls,
  hostnameOf,
  mentionsEveryone,
  normalizeContent,
} from './text';
import { prepareText, type PreparedText } from './words';

/** Historique conservé par membre : de quoi couvrir la plus longue fenêtre utile. */
const HISTORY_MS = 10 * 60_000;
const HISTORY_MAX = 50;
/** Après une sanction, les infractions du même membre à la même règle ne sont plus que supprimées. */
export const SANCTION_COOLDOWN_MS = 60_000;
const INVITE_CACHE_MS = 10 * 60_000;

const histories = new Map<string, TrackedMessage[]>();
const cooldowns = new Map<string, number>();
const inviteCache = new Map<string, { guildId: string | null; at: number }>();

function sweep(map: Map<string, unknown>, isStale: (value: unknown) => boolean): void {
  if (map.size < 1000) return;
  for (const [key, value] of map) if (isStale(value)) map.delete(key);
}

/** Ajoute le message à l'historique du membre et retourne cet historique. */
export function track(key: string, entry: TrackedMessage): TrackedMessage[] {
  sweep(histories, (value) => {
    const list = value as TrackedMessage[];
    return list.length === 0 || entry.at - list.at(-1)!.at > HISTORY_MS;
  });
  const history = (histories.get(key) ?? []).filter((item) => entry.at - item.at < HISTORY_MS);
  history.push(entry);
  if (history.length > HISTORY_MAX) history.splice(0, history.length - HISTORY_MAX);
  histories.set(key, history);
  return history;
}

/** Vrai si une sanction pour cette règle a déjà été prise récemment contre ce membre (et l'enregistre sinon). */
export function takeSanctionSlot(key: string, now = Date.now()): boolean {
  sweep(cooldowns, (value) => now - (value as number) > SANCTION_COOLDOWN_MS);
  const last = cooldowns.get(key);
  if (last !== undefined && now - last < SANCTION_COOLDOWN_MS) return false;
  cooldowns.set(key, now);
  return true;
}

export function resetAutomodState(): void {
  histories.clear();
  cooldowns.clear();
  inviteCache.clear();
}

async function resolveInvite(message: Message<true>, code: string): Promise<string | null> {
  const cached = inviteCache.get(code);
  if (cached && Date.now() - cached.at < INVITE_CACHE_MS) return cached.guildId;
  const guildId = await message.client
    .fetchInvite(code)
    .then((invite) => invite.guild?.id ?? null)
    .catch(() => null);
  inviteCache.set(code, { guildId, at: Date.now() });
  return guildId;
}

function ruleApplies(
  rule: SecurityRule,
  member: GuildMember,
  channelIds: (string | null)[],
): boolean {
  if (!rule.enabled) return false;
  if (channelIds.some((id) => id && rule.ignoredChannelIds.includes(id))) return false;
  return !member.roles.cache.some((role) => rule.exemptRoleIds.includes(role.id));
}

/** Supprime les messages visés et retourne le nombre de suppressions réussies et impossibles. */
async function deleteMessages(
  message: Message<true>,
  targets: Violation['messages'],
): Promise<{ deleted: number; failed: number }> {
  let failed = 0;
  // Messages déjà supprimés lors d'une infraction précédente : pas de nouvel appel à Discord.
  const pending = targets.filter((target) => !wasRemovedByGuard(target.messageId));
  markRemovedByGuard(pending.map((target) => target.messageId));
  for (const target of pending) {
    const channel = message.guild.channels.cache.get(target.channelId);
    const me = message.guild.members.me;
    if (
      !channel?.isTextBased() ||
      !me ||
      !channel.permissionsFor(me).has(PermissionFlagsBits.ManageMessages)
    ) {
      failed++;
      continue;
    }
    await channel.messages.delete(target.messageId).catch(() => {
      failed++;
    });
  }
  return { deleted: pending.length - failed, failed };
}

async function sanction(
  member: GuildMember,
  rule: SecurityRule,
  reason: string,
): Promise<string | null> {
  const action: RuleAction = rule.action;
  if (action === 'WARN') {
    appEvents.emit('automaticWarning', { member, reason });
    return 'avertissement (module Modération)';
  }
  if (action === 'TIMEOUT') {
    if (!member.moderatable)
      return 'exclusion temporaire impossible (membre hors de portée du bot)';
    await member.timeout(rule.timeoutSeconds * 1000, reason);
    return `exclusion temporaire de ${formatDuration(rule.timeoutSeconds)}`;
  }
  if (action === 'QUARANTINE') {
    try {
      await quarantineMember({
        member,
        moderator: null,
        reason,
        durationSeconds: rule.timeoutSeconds,
        rule: RULES[rule.type].label,
      });
      return `quarantaine de ${formatDuration(rule.timeoutSeconds)}`;
    } catch (error) {
      return `quarantaine impossible : ${error instanceof Error ? error.message : 'erreur'}`;
    }
  }
  return null;
}

/** Applique la règle enfreinte ; vrai si le message est retenu (supprimé). */
async function enforce(
  message: Message<true>,
  member: GuildMember,
  rule: SecurityRule,
  violation: Violation,
): Promise<boolean> {
  const info = RULES[rule.type];
  const removes = rule.action !== 'OBSERVE';
  const first = takeSanctionSlot(`${message.guildId}:${member.id}:${rule.type}`);
  const removal = removes
    ? await deleteMessages(message, violation.messages)
    : { deleted: 0, failed: 0 };
  // Même infraction répétée juste après une sanction : on supprime, sans nouvel incident ni nouvelle sanction.
  if (!first) return removes;

  const reason = `${info.label} : ${violation.detail}`;
  const actions: string[] = [];
  if (removes) {
    actions.push(
      removal.deleted > 0 || removal.failed === 0
        ? `${removal.deleted} message(s) supprimé(s)`
        : 'suppression impossible (permission « Gérer les messages »)',
    );
  }
  try {
    const result = await sanction(member, rule, reason);
    if (result) actions.push(result);
  } catch (error) {
    logger.warn(
      { err: error, guildId: message.guildId, rule: rule.type },
      'Sanction automatique impossible',
    );
    actions.push('sanction impossible (erreur Discord)');
  }
  const excerpt = escapeMarkdown(message.content.replace(/\s+/gu, ' ').slice(0, 100));
  await reportIncident(message.guild, {
    type: violation.incident ?? info.incident,
    severity: violation.detail.includes('@everyone') ? 'IMPORTANT' : info.severity,
    userId: member.id,
    rule: reason,
    action: actions.length > 0 ? actions.join(' ; ') : 'Aucune (observation)',
    observed: !removes,
    channelId: message.channelId,
    details: excerpt ? `Extrait : « ${excerpt}${message.content.length > 100 ? '…' : ''} »` : '',
  });
  return removes;
}

function settingsOf(rule: SecurityRule) {
  const info = RULES[rule.type];
  return {
    threshold: rule.threshold ?? info.defaultThreshold ?? 1,
    windowSeconds: rule.windowSeconds ?? info.defaultWindowSeconds ?? 30,
  };
}

/**
 * Garde de message : examine chaque message selon les règles actives du serveur et applique la
 * première règle enfreinte (de la plus grave à la plus légère). Vrai si le message est retenu.
 */
export function automodGuard(message: Message<true>): Promise<boolean> {
  return examine(message, false);
}

/**
 * Message modifié : seules les règles qui portent sur le contenu sont vérifiées (un message
 * modifié ne compte pas comme un nouveau message pour l'anti-spam). Vrai si le message est retenu.
 */
export function automodEditGuard(message: Message<true>): Promise<boolean> {
  return examine(message, true);
}

async function examine(message: Message<true>, edited: boolean): Promise<boolean> {
  if (message.author.bot || message.webhookId) return false;
  const rules = await listSecurityRules(message.guildId);
  if (!rules.some((rule) => rule.enabled)) return false;
  if (!(await isModuleEnabled(message.guildId, MODULE_ID))) return false;
  const member =
    message.member ?? (await message.guild.members.fetch(message.author.id).catch(() => null));
  if (!member) return false;
  const config: SecurityConfig = await getSecurityConfig(message.guildId);
  const parentId = message.channel.isThread() ? message.channel.parentId : null;
  if (isExempt(member, { id: message.channelId, parentId }, config)) return false;

  const hosts = [
    ...new Set(
      extractUrls(message.content)
        .map(hostnameOf)
        .filter((host): host is string => host !== null),
    ),
  ];
  const now = Date.now();
  const entry: TrackedMessage = {
    at: now,
    messageId: message.id,
    channelId: message.channelId,
    normalized: normalizeContent(message.content),
    mentions: message.mentions.users.size + message.mentions.roles.size,
    hasLink: hosts.length > 0,
  };
  const history = edited ? [entry] : track(`${message.guildId}:${member.id}`, entry);
  let prepared: PreparedText | null = null;
  const facts = {
    content: message.content,
    hosts,
    inviteCodes: extractInviteCodes(message.content),
    mentions: message.mentions.users.size + message.mentions.roles.size,
    everyoneAttempt:
      mentionsEveryone(message.content) &&
      !message.channel.permissionsFor(member).has(PermissionFlagsBits.MentionEveryone),
    attachments: [...message.attachments.values()].map((attachment) => attachment.name),
    prepared: () => (prepared ??= prepareText(message.content)),
    history,
    now,
  };
  const context: DetectionContext = {
    allowedDomains: config.allowedDomains,
    blockedDomains: config.blockedDomains,
    blockedExtensions: config.blockedExtensions,
    bannedTerms: () => listBannedTerms(message.guildId),
    resolveInvite: (code) => resolveInvite(message, code),
    guildId: message.guildId,
  };

  const byType = new Map<SecurityRuleType, SecurityRule>(rules.map((rule) => [rule.type, rule]));
  for (const type of RULE_ORDER) {
    const rule = byType.get(type);
    if (!rule || (edited && !RULES[type].onEdit)) continue;
    if (!ruleApplies(rule, member, [message.channelId, parentId])) continue;
    const violation = await detect(type, facts, settingsOf(rule), context);
    if (violation) {
      if (edited) violation.detail += ' (message modifié)';
      return enforce(message, member, rule, violation);
    }
  }
  return false;
}
