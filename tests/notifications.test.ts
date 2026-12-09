import type { SecurityIncident } from '@prisma/client';
import { beforeEach, describe, expect, it } from 'vitest';

process.env.DISCORD_TOKEN = 'jeton-de-test';
process.env.DISCORD_CLIENT_ID = '123456789012345678';
process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'fatal';

import {
  buildAlertMessage,
  resetAlertWindows,
  ROLE_MENTION_COOLDOWN_MS,
  roleToMention,
} from '../src/modules/security/services/alerts';
import { isSummaryDue, localDayAndHour } from '../src/modules/security/services/summary.service';

const incident = (severity: SecurityIncident['severity']): SecurityIncident => ({
  id: 1,
  guildId: 'g1',
  number: 1,
  type: 'SPAM',
  severity,
  userId: 'u1',
  rule: 'Flood',
  action: 'Supprimé',
  observed: false,
  details: '',
  channelId: null,
  status: 'OPEN',
  handledById: null,
  handledAt: null,
  note: null,
  createdAt: new Date(),
});

const config = { guildId: 'g1', alertRoleId: 'staff', alertRoleMinSeverity: 'IMPORTANT' as const };

describe('mention du rôle du staff', () => {
  beforeEach(resetAlertWindows);

  it('seulement à partir de la gravité choisie', () => {
    expect(roleToMention(config, incident('WARNING'))).toBeNull();
    expect(roleToMention(config, incident('CRITICAL'))).toBe('staff');
    expect(roleToMention({ ...config, alertRoleId: null }, incident('CRITICAL'))).toBeNull();
  });

  it('au plus une mention toutes les 5 minutes par serveur', () => {
    const now = 1_000_000;
    expect(roleToMention(config, incident('IMPORTANT'), now)).toBe('staff');
    expect(roleToMention(config, incident('CRITICAL'), now + 60_000)).toBeNull();
    expect(roleToMention({ ...config, guildId: 'g2' }, incident('CRITICAL'), now)).toBe('staff');
    expect(roleToMention(config, incident('CRITICAL'), now + ROLE_MENTION_COOLDOWN_MS)).toBe(
      'staff',
    );
  });

  it('le message ne peut notifier que ce rôle', () => {
    const withRole = buildAlertMessage(incident('CRITICAL'), 2, 'staff');
    expect(withRole.content).toContain('<@&staff>');
    expect(withRole.content).toContain('2 alerte(s)');
    expect(withRole.allowedMentions).toEqual({ parse: [], roles: ['staff'] });
    const without = buildAlertMessage(incident('CRITICAL'));
    expect(without.content).toBeUndefined();
    expect(without.allowedMentions).toEqual({ parse: [] });
  });
});

describe('résumé quotidien', () => {
  it('jour et heure dans le fuseau du serveur', () => {
    const instant = new Date('2026-12-09T23:30:00Z');
    expect(localDayAndHour(instant, 'Europe/Paris')).toEqual({ day: '2026-12-10', hour: 0 });
    expect(localDayAndHour(instant, 'America/Montreal')).toEqual({ day: '2026-12-09', hour: 18 });
  });

  it('dû une fois par jour, une fois l’heure atteinte', () => {
    expect(isSummaryDue(null, null, { day: '2026-12-10', hour: 12 })).toBe(false);
    expect(isSummaryDue(9, null, { day: '2026-12-10', hour: 8 })).toBe(false);
    expect(isSummaryDue(9, null, { day: '2026-12-10', hour: 9 })).toBe(true);
    expect(isSummaryDue(9, '2026-12-09', { day: '2026-12-10', hour: 15 })).toBe(true);
    expect(isSummaryDue(9, '2026-12-10', { day: '2026-12-10', hour: 15 })).toBe(false);
  });
});
