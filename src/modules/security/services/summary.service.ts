import { EmbedBuilder, type Client, type Guild } from 'discord.js';
import { DateTime } from 'luxon';
import { getGuildConfig } from '../../../core/database/repositories/guild.repository';
import { isModuleEnabled } from '../../../core/database/repositories/module.repository';
import {
  claimDailySummary,
  countIncidents,
  countIncidentsBySeverity,
  countIncidentsByType,
  listSummaryConfigs,
} from '../../../core/database/repositories/security.repository';
import { logger } from '../../../core/logger';
import { resolveAlertChannel } from './alerts';
import { MODULE_ID, SEVERITIES, SEVERITY_LABELS, TYPE_LABELS } from './labels';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Jour (AAAA-MM-JJ) et heure locaux d'un instant dans un fuseau. */
export function localDayAndHour(now: Date, timezone: string): { day: string; hour: number } {
  const local = DateTime.fromJSDate(now).setZone(timezone);
  return { day: local.toISODate() ?? '', hour: local.hour };
}

/** Le résumé du jour est-il dû ? (heure atteinte et pas encore envoyé aujourd'hui) */
export function isSummaryDue(
  summaryHour: number | null,
  lastDate: string | null,
  local: { day: string; hour: number },
): boolean {
  return summaryHour !== null && local.hour >= summaryHour && lastDate !== local.day;
}

/** Résumé des dernières 24 heures : incidents par gravité, types les plus fréquents, à traiter. */
export async function buildSummaryEmbed(guild: Guild, now = new Date()): Promise<EmbedBuilder> {
  const since = new Date(now.getTime() - DAY_MS);
  const [bySeverity, byType, open] = await Promise.all([
    countIncidentsBySeverity(guild.id, since),
    countIncidentsByType(guild.id, since),
    countIncidents(guild.id, { status: 'OPEN' }),
  ]);
  const total = SEVERITIES.reduce((sum, severity) => sum + bySeverity[severity], 0);
  const embed = new EmbedBuilder()
    .setColor(
      bySeverity.CRITICAL > 0
        ? SEVERITY_LABELS.CRITICAL.color
        : bySeverity.IMPORTANT > 0
          ? SEVERITY_LABELS.IMPORTANT.color
          : SEVERITY_LABELS.INFO.color,
    )
    .setTitle('📊 Résumé de sécurité — dernières 24 heures')
    .setTimestamp(now);
  if (total === 0) {
    embed.setDescription('Aucun incident.');
  } else {
    embed.addFields(
      {
        name: `Incidents (${total})`,
        value: SEVERITIES.filter((severity) => bySeverity[severity] > 0)
          .map(
            (severity) =>
              `${SEVERITY_LABELS[severity].emoji} ${SEVERITY_LABELS[severity].name} : **${bySeverity[severity]}**`,
          )
          .join('\n'),
        inline: true,
      },
      {
        name: 'Types les plus fréquents',
        value: byType
          .slice(0, 5)
          .map((entry) => `${TYPE_LABELS[entry.type]} : **${entry.count}**`)
          .join('\n'),
        inline: true,
      },
    );
  }
  embed.addFields({
    name: 'À traiter',
    value:
      open > 0
        ? `**${open}** incident(s) non traité(s), toutes dates confondues : \`/security incidents\`, statut « À traiter ».`
        : 'Aucun incident en attente.',
  });
  return embed;
}

/**
 * Tâche périodique : publie le résumé du jour dans le salon d'alertes des serveurs qui l'ont
 * demandé, une fois l'heure locale atteinte. Un serveur indisponible n'empêche pas les autres.
 */
export async function publishDueSummaries(client: Client, now = new Date()): Promise<number> {
  let sent = 0;
  for (const config of await listSummaryConfigs()) {
    const guild = client.guilds.cache.get(config.guildId);
    if (!guild) continue;
    try {
      const { timezone } = await getGuildConfig(guild.id);
      const local = localDayAndHour(now, timezone);
      if (!isSummaryDue(config.summaryHour, config.summaryLastDate, local)) continue;
      if (!(await isModuleEnabled(guild.id, MODULE_ID))) continue;
      const resolved = await resolveAlertChannel(guild, config);
      if ('error' in resolved) continue;
      // Réservé avant l'envoi : jamais deux résumés le même jour.
      if (!(await claimDailySummary(guild.id, local.day))) continue;
      await resolved.channel.send({
        embeds: [await buildSummaryEmbed(guild, now)],
        allowedMentions: { parse: [] },
      });
      sent++;
    } catch (error) {
      logger.warn({ err: error, guildId: config.guildId }, 'Résumé de sécurité non publié');
    }
  }
  return sent;
}
