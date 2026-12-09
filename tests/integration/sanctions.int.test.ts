import type { Guild, GuildMember, User } from 'discord.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../src/core/database/prisma';
import * as guildRepo from '../../src/core/database/repositories/guild.repository';
import * as repo from '../../src/core/database/repositories/moderation.repository';
import { BotError } from '../../src/core/errors/BotError';
import { appEvents } from '../../src/core/events/bus';
import {
  assertCanAppeal,
  submitAppeal,
  undoSanction,
} from '../../src/modules/moderation/services/appeal.service';
import {
  applyAutomaticSanction,
  PRESET_RULES,
} from '../../src/modules/moderation/services/autosanction.service';
import { resetDatabase } from './helpers';

const G = '930000000000000001';
const MOD = '930000000000000009';

/** Faux serveur : salon du staff, membres exclus temporairement, bannissements. */
function world(options: { canPost?: boolean } = {}) {
  const posted: { embeds: unknown[]; components: unknown[] }[] = [];
  const timeouts: { userId: string; ms: number | null }[] = [];
  const dms: string[] = [];
  const bans = new Set<string>();
  const timedOut = new Set<string>();
  const user = (id: string) =>
    ({
      id,
      bot: false,
      tag: `${id}#0001`,
      send: async () => {
        dms.push(id);
        return { id: `dm-${id}` };
      },
    }) as unknown as User;
  const staffChannel = {
    id: 'staff',
    isTextBased: () => true,
    permissionsFor: () => ({ has: () => options.canPost ?? true }),
    send: async (payload: { embeds: unknown[]; components: unknown[] }) => {
      posted.push(payload);
      return { id: `post${posted.length}` };
    },
  };
  const member = (id: string) =>
    ({
      id,
      user: user(id),
      moderatable: true,
      kickable: true,
      bannable: true,
      isCommunicationDisabled: () => timedOut.has(id),
      send: async () => {
        dms.push(id);
      },
      timeout: async (ms: number | null) => {
        timeouts.push({ userId: id, ms });
        if (ms) timedOut.add(id);
        else timedOut.delete(id);
      },
    }) as unknown as GuildMember;
  const guild = {
    id: G,
    name: 'Serveur de test',
    channels: { cache: new Map([['staff', staffChannel]]) },
    members: {
      me: { id: 'bot', user: user('bot'), permissions: { has: () => true } },
      fetchMe: async () => ({ id: 'bot', user: user('bot') }),
      fetch: async (id: string) => member(id),
    },
    bans: {
      fetch: async (id: string) => (bans.has(id) ? { user: user(id) } : null),
      remove: async (id: string) => {
        bans.delete(id);
      },
    },
    client: { users: { fetch: async (id: string) => user(id) } },
  } as unknown as Guild;
  return { guild, member, user, posted, timeouts, dms, bans, timedOut };
}

const caseFor = (type: 'WARN' | 'TIMEOUT' | 'BAN' | 'KICK', targetId: string, createdAt?: Date) =>
  repo
    .createCase({
      guildId: G,
      type,
      targetId,
      targetTag: `${targetId}#0001`,
      moderatorId: MOD,
      reason: 'test',
      ...(type === 'TIMEOUT' ? { duration: 600 } : {}),
    })
    .then(async (moderationCase) =>
      createdAt
        ? prisma.moderationCase.update({ where: { id: moderationCase.id }, data: { createdAt } })
        : moderationCase,
    );

const warn = async (userId: string, createdAt?: Date) => {
  const moderationCase = await caseFor('WARN', userId);
  const warning = await repo.createWarning({
    guildId: G,
    userId,
    moderatorId: MOD,
    reason: 'test',
    caseId: moderationCase.id,
  });
  if (createdAt) await prisma.warning.update({ where: { id: warning.id }, data: { createdAt } });
  return moderationCase;
};

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
const sanctions: { userId: string; sanction: string; staff: boolean }[] = [];

beforeAll(async () => {
  await resetDatabase();
  appEvents.on('automaticSanction', ({ userId, sanction, staff }) => {
    sanctions.push({ userId, sanction, staff });
  });
});
afterAll(() => prisma.$disconnect());

describe('validité des avertissements', () => {
  it('sans limite par défaut, puis seuls les avertissements récents comptent', async () => {
    await warn('u1', daysAgo(40));
    await warn('u1', daysAgo(10));
    await warn('u1');
    expect(await repo.countActiveWarnings(G, 'u1')).toBe(3);
    expect(await repo.countExpiredWarnings(G, 'u1')).toBe(0);

    await guildRepo.updateGuildConfig(G, { warningExpiryDays: 30 });
    expect(await repo.countActiveWarnings(G, 'u1')).toBe(2);
    expect(await repo.countExpiredWarnings(G, 'u1')).toBe(1);
    expect(await repo.listActiveWarnings(G, 'u1')).toHaveLength(2);
    // Rien n'est supprimé ni modifié : l'historique reste complet.
    expect(await prisma.warning.count({ where: { guildId: G, userId: 'u1', active: true } })).toBe(
      3,
    );

    await guildRepo.updateGuildConfig(G, { warningExpiryDays: 0 });
    expect(await repo.countActiveWarnings(G, 'u1')).toBe(3);
  });

  it('refuse une validité hors bornes (contrainte de la base)', async () => {
    await expect(
      prisma.guildConfig.update({ where: { guildId: G }, data: { warningExpiryDays: -1 } }),
    ).rejects.toThrow();
  });
});

describe('sanctions progressives', () => {
  it('applique l’échelle type et prévient le staff au dernier palier', async () => {
    for (const preset of PRESET_RULES) {
      await repo.upsertSanctionRule(G, preset.threshold, preset.action, preset.duration);
    }
    const w = world();
    const target = w.member('u2');

    await warn('u2');
    expect(await applyAutomaticSanction(w.guild, target)).toBeNull();

    await warn('u2');
    expect(await applyAutomaticSanction(w.guild, target)).toContain('Avertissement renforcé');
    expect(w.dms).toContain('u2');

    await warn('u2');
    expect(await applyAutomaticSanction(w.guild, target)).toContain('Exclusion temporaire de 10');
    expect(w.timeouts).toEqual([{ userId: 'u2', ms: 600_000 }]);

    await warn('u2');
    await applyAutomaticSanction(w.guild, target);
    expect(w.timeouts.at(-1)).toEqual({ userId: 'u2', ms: 3_600_000 });

    await warn('u2');
    expect(await applyAutomaticSanction(w.guild, target)).toContain('Intervention du staff');
    // Aucune sanction de plus au 5e palier : le staff décide.
    expect(w.timeouts).toHaveLength(2);

    await new Promise((resolve) => setImmediate(resolve));
    expect(sanctions.filter((entry) => entry.userId === 'u2').map((entry) => entry.staff)).toEqual([
      false,
      false,
      false,
      true,
    ]);
  });

  it('ne sanctionne pas un membre hors de portée du bot', async () => {
    const w = world();
    const target = Object.assign(w.member('u3'), { moderatable: false });
    for (let i = 0; i < 3; i++) await warn('u3');
    expect(await applyAutomaticSanction(w.guild, target)).toContain('impossible');
    expect(w.timeouts).toHaveLength(0);
  });
});

describe('contestations', () => {
  beforeAll(async () => {
    await guildRepo.updateGuildConfig(G, { appealChannelId: 'staff', appealWindowDays: 14 });
  });

  const reason = async (promise: Promise<unknown>) =>
    promise.then(
      () => 'ok',
      (error: unknown) => (error instanceof BotError ? error.message : String(error)),
    );

  it('n’accepte que le membre sanctionné, dans le délai, pour une sanction contestable', async () => {
    const w = world();
    const warned = await warn('a1');
    expect(await reason(assertCanAppeal(w.guild, warned.id, 'quelqu-un-d-autre'))).toBe(
      'Sanction introuvable.',
    );
    expect(await reason(assertCanAppeal(w.guild, 999_999, 'a1'))).toBe('Sanction introuvable.');
    expect(await reason(assertCanAppeal(w.guild, warned.id, 'a1'))).toBe('ok');

    const kicked = await caseFor('KICK', 'a1');
    expect(await reason(assertCanAppeal(w.guild, kicked.id, 'a1'))).toContain('ne peut pas');

    const old = await caseFor('WARN', 'a1', daysAgo(15));
    expect(await reason(assertCanAppeal(w.guild, old.id, 'a1'))).toContain('délai');

    await guildRepo.updateGuildConfig(G, { appealChannelId: null });
    expect(await reason(assertCanAppeal(w.guild, warned.id, 'a1'))).toContain("n'accepte plus");
    await guildRepo.updateGuildConfig(G, { appealChannelId: 'staff' });
  });

  it('transmet la contestation au staff, une seule fois même en double clic', async () => {
    const w = world();
    const warned = await warn('a2');
    const results = await Promise.all([
      reason(submitAppeal(w.guild, warned.id, w.user('a2'), 'Ce n’était pas moi.')),
      reason(submitAppeal(w.guild, warned.id, w.user('a2'), 'Ce n’était pas moi.')),
    ]);
    expect(results.filter((result) => result === 'ok')).toHaveLength(1);
    expect(w.posted).toHaveLength(1);
    const appeal = await repo.findAppealByCase(warned.id);
    expect([appeal?.status, appeal?.staffChannelId, appeal?.staffMessageId]).toEqual([
      'PENDING',
      'staff',
      'post1',
    ]);
    expect(await reason(assertCanAppeal(w.guild, warned.id, 'a2'))).toContain('déjà contesté');
  });

  it('retire la contestation si le salon du staff est inaccessible', async () => {
    const w = world({ canPost: false });
    const warned = await warn('a3');
    expect(await reason(submitAppeal(w.guild, warned.id, w.user('a3'), 'Message'))).toContain(
      'pas pu être transmise',
    );
    expect(await repo.findAppealByCase(warned.id)).toBeNull();
    // Le membre peut recommencer plus tard.
    expect(await reason(assertCanAppeal(w.guild, warned.id, 'a3'))).toBe('ok');
  });

  it('une seule décision, même si deux membres du staff cliquent en même temps', async () => {
    const w = world();
    const warned = await warn('a4');
    const appeal = await submitAppeal(w.guild, warned.id, w.user('a4'), 'Injuste');
    const decisions = await Promise.all([
      repo.decideAppeal(appeal.id, 'ACCEPTED', 's1'),
      repo.decideAppeal(appeal.id, 'REJECTED', 's2'),
    ]);
    expect(decisions.filter(Boolean)).toHaveLength(1);
    expect(await repo.countPendingAppeals(G)).toBe(1); // celle de a2
  });

  it('annule un avertissement : il ne compte plus et un cas le trace', async () => {
    const w = world();
    const warned = await warn('a5');
    await warn('a5');
    expect(await repo.countActiveWarnings(G, 'a5')).toBe(2);
    expect(await undoSanction(w.guild, warned, w.user(MOD))).toContain('Avertissement annulé');
    expect(await repo.countActiveWarnings(G, 'a5')).toBe(1);
    expect(await undoSanction(w.guild, warned, w.user(MOD))).toContain('plus actif');
    const cases = await repo.listCases(G, 'a5', 0, 10);
    expect(cases.map((entry) => entry.type)).toContain('REVOKE_WARNING');
  });

  it('lève une exclusion encore en cours et un bannissement encore actif, sinon ne fait rien', async () => {
    const w = world();
    const timeout = await caseFor('TIMEOUT', 'a6');
    expect(await undoSanction(w.guild, timeout, w.user(MOD))).toContain('déjà terminée');
    w.timedOut.add('a6');
    expect(await undoSanction(w.guild, timeout, w.user(MOD))).toContain('levée');
    expect(w.timeouts).toEqual([{ userId: 'a6', ms: null }]);

    const ban = await caseFor('BAN', 'a7');
    expect(await undoSanction(w.guild, ban, w.user(MOD))).toContain('déjà levé');
    w.bans.add('a7');
    expect(await undoSanction(w.guild, ban, w.user(MOD))).toContain('Bannissement levé');
    expect(w.bans.has('a7')).toBe(false);
    const types = (await repo.listCases(G, 'a6', 0, 5)).map((entry) => entry.type);
    expect(types).toContain('UNTIMEOUT');
  });
});
