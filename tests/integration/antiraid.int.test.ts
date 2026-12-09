import { PermissionFlagsBits, type Client, type Guild, type GuildMember } from 'discord.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../src/core/database/prisma';
import * as moduleRepo from '../../src/core/database/repositories/module.repository';
import * as repo from '../../src/core/database/repositories/security.repository';
import {
  endRaid,
  handleMemberJoin,
  processSecurityLevels,
  resetJoinWindow,
} from '../../src/modules/security/services/antiraid.service';
import { resetDatabase } from './helpers';

const DAY = 86_400_000;

/** Faux serveur Discord : rôles, salons avec permissions et mode lent, membres aux rôles modifiables. */
function fakeGuild(guildId: string) {
  const roles = new Map(
    [
      { id: guildId, position: 0, managed: false },
      { id: 'quarantaine', position: 1, managed: false },
      { id: 'membre', position: 5, managed: false },
      { id: 'bot', position: 50, managed: true },
    ].map((role) => [role.id, role]),
  );
  const flagsOf = (options: Record<string, boolean | null>, value: boolean) =>
    Object.entries(options)
      .filter(([, state]) => state === value)
      .map(([name]) => PermissionFlagsBits[name as keyof typeof PermissionFlagsBits]);

  const makeChannel = (
    id: string,
    everyone: { allow: bigint[]; deny: bigint[] } | null,
    slowmode: number,
  ) => {
    const overwrites = new Map<string, { allow: bigint[]; deny: bigint[] }>();
    if (everyone) overwrites.set(guildId, everyone);
    const view = (list: bigint[]) => ({ has: (flag: bigint) => list.includes(flag) });
    const channel = {
      id,
      rateLimitPerUser: slowmode,
      isThread: () => false,
      isTextBased: () => true,
      permissionsFor: () => ({ has: () => true, missing: () => [] }),
      setRateLimitPerUser: async (value: number) => {
        channel.rateLimitPerUser = value;
      },
      permissionOverwrites: {
        get cache() {
          return new Map(
            [...overwrites].map(([key, value]) => [
              key,
              { allow: view(value.allow), deny: view(value.deny) },
            ]),
          );
        },
        edit: async (target: string, options: Record<string, boolean | null>) => {
          const current = overwrites.get(target) ?? { allow: [], deny: [] };
          const touched = Object.keys(options).map(
            (name) => PermissionFlagsBits[name as keyof typeof PermissionFlagsBits],
          );
          const allow = [
            ...current.allow.filter((flag) => !touched.includes(flag)),
            ...flagsOf(options, true),
          ];
          const deny = [
            ...current.deny.filter((flag) => !touched.includes(flag)),
            ...flagsOf(options, false),
          ];
          overwrites.set(target, { allow, deny });
        },
      },
      state: () => overwrites.get(guildId) ?? null,
      send: async () => ({ id: 'm' }),
    };
    return channel;
  };

  const channels = new Map<string, ReturnType<typeof makeChannel>>([
    ['general', makeChannel('general', { allow: [PermissionFlagsBits.AddReactions], deny: [] }, 5)],
    ['annonces', makeChannel('annonces', null, 0)],
  ]);
  const members = new Map<string, GuildMember>();
  const guild = {
    id: guildId,
    name: 'Test',
    ownerId: 'proprio',
    available: true,
    roles: { cache: roles },
    channels: { cache: channels },
    members: {
      me: null as unknown as GuildMember,
      fetchMe: async () => guild.members.me,
      fetch: async (id: string) => {
        const member = members.get(id);
        if (!member) throw new Error('absent');
        return member;
      },
    },
  };
  const makeMember = (
    id: string,
    ageMs: number,
    options: { admin?: boolean; avatar?: boolean } = {},
  ) => {
    const state = { roleIds: [] as string[] };
    const member = {
      id,
      guild,
      user: {
        tag: `${id}#0001`,
        bot: false,
        createdAt: new Date(Date.now() - ageMs),
        avatar: options.avatar ? 'abc' : null,
      },
      permissions: { has: () => options.admin ?? false },
      get roles() {
        const cache = new Map(state.roleIds.map((roleId) => [roleId, roles.get(roleId)!]));
        return {
          cache: Object.assign(cache, {
            filter: (fn: (role: { id: string }) => boolean) =>
              new Map([...cache].filter(([, role]) => fn(role))),
          }),
          highest: {
            position: Math.max(
              0,
              ...state.roleIds.map((roleId) => roles.get(roleId)?.position ?? 0),
            ),
          },
          set: async (ids: string[]) => {
            state.roleIds = [...ids];
          },
        };
      },
      fetch: async () => member,
      send: async () => undefined,
      state,
    } as unknown as GuildMember & { state: { roleIds: string[] } };
    members.set(id, member);
    return member;
  };
  guild.members.me = makeMember('bot', 1000 * DAY, { admin: true });
  (guild.members.me as unknown as { state: { roleIds: string[] } }).state.roleIds = ['bot'];
  return { guild: guild as unknown as Guild, makeMember, channels };
}

const levelOf = async (guildId: string) =>
  (await prisma.securityConfig.findUnique({ where: { guildId } }))?.level;
const roleIds = (member: GuildMember) =>
  (member as unknown as { state: { roleIds: string[] } }).state.roleIds;

beforeAll(async () => {
  await resetDatabase();
  moduleRepo.registerModuleDefaults([{ id: 'security', defaultEnabled: false }]);
});
afterAll(() => prisma.$disconnect());

describe('anti-raid', () => {
  it('ne fait rien tant qu’il n’est pas activé', async () => {
    const G = '810000000000000001';
    const world = fakeGuild(G);
    await moduleRepo.setModuleEnabled(G, 'security', true);
    await Promise.all(
      Array.from({ length: 30 }, (_, i) => handleMemberJoin(world.makeMember(`m${i}`, 1000 * DAY))),
    );
    expect(await levelOf(G)).toBe('NORMAL');
    expect(await repo.countIncidents(G)).toBe(0);
  });

  it('monte d’un palier à la fois, une seule fois, même avec des arrivées simultanées', async () => {
    const G = '810000000000000002';
    const world = fakeGuild(G);
    await moduleRepo.setModuleEnabled(G, 'security', true);
    await repo.updateSecurityConfig(G, {
      antiRaidEnabled: true,
      raidJoinThreshold: 6,
      raidRecentAccountThreshold: 0,
    });
    await Promise.all(
      Array.from({ length: 7 }, (_, i) => handleMemberJoin(world.makeMember(`m${i}`, 1000 * DAY))),
    );
    expect(await levelOf(G)).toBe('ALERT');
    // Vigilance à 3 arrivées, alerte à 6 : deux incidents, pas un par arrivée.
    expect((await repo.listIncidents(G, {}, 0, 10)).map((incident) => incident.severity)).toEqual([
      'IMPORTANT',
      'WARNING',
    ]);
    // Sans action configurée, rien n'est fait aux membres (observation).
    expect((await repo.listIncidents(G, {}, 0, 1))[0]?.observed).toBe(true);
  });

  it('verrouille les salons protégés, puis les restaure exactement à la fin du raid', async () => {
    const G = '810000000000000003';
    const world = fakeGuild(G);
    await moduleRepo.setModuleEnabled(G, 'security', true);
    await repo.updateSecurityConfig(G, {
      antiRaidEnabled: true,
      raidJoinThreshold: 3,
      raidRecentAccountThreshold: 0,
      raidLockChannels: true,
      raidSlowmodeSeconds: 30,
      raidProtectedChannelIds: ['general', 'annonces'],
      quarantineRoleId: 'quarantaine',
      raidQuarantineNewcomers: true,
    });
    const general = world.channels.get('general')!;
    const annonces = world.channels.get('annonces')!;
    for (let i = 0; i < 6; i++) await handleMemberJoin(world.makeMember(`r${i}`, 1000 * DAY));
    expect(await levelOf(G)).toBe('LOCKDOWN');
    expect(general.rateLimitPerUser).toBe(30);
    expect(general.state()?.deny).toContain(PermissionFlagsBits.SendMessages);
    expect(annonces.state()?.deny).toContain(PermissionFlagsBits.SendMessages);
    expect((await repo.listActiveQuarantinesByRule(G, 'Anti-raid')).length).toBe(6);

    // Une arrivée pendant le verrouillage est mise en quarantaine aussitôt.
    const late = world.makeMember('tardif', 1000 * DAY);
    await handleMemberJoin(late);
    expect(roleIds(late)).toEqual(['quarantaine']);

    const report = await endRaid(world.guild, null, true);
    expect(report).toMatchObject({ previous: 'LOCKDOWN', released: 7 });
    expect(general.rateLimitPerUser).toBe(5);
    expect(general.state()).toEqual({ allow: [PermissionFlagsBits.AddReactions], deny: [] });
    expect(annonces.state()).toEqual({ allow: [], deny: [] });
    expect(annonces.rateLimitPerUser).toBe(0);
    expect(await repo.listRaidSnapshots(G)).toEqual([]);
    expect(await levelOf(G)).toBe('NORMAL');
  });

  it('revient seul à la normale après la période de calme, y compris après un redémarrage', async () => {
    const G = '810000000000000004';
    const world = fakeGuild(G);
    await moduleRepo.setModuleEnabled(G, 'security', true);
    await repo.updateSecurityConfig(G, {
      antiRaidEnabled: true,
      raidJoinThreshold: 2,
      raidRecentAccountThreshold: 0,
      raidLockChannels: true,
      raidProtectedChannelIds: ['general'],
      raidAutoEndMinutes: 10,
    });
    for (let i = 0; i < 4; i++) await handleMemberJoin(world.makeMember(`c${i}`, 1000 * DAY));
    expect(await levelOf(G)).toBe('LOCKDOWN');
    // Le bot redémarre : la fenêtre en mémoire est perdue, l'état en base demeure.
    resetJoinWindow();
    await prisma.securityConfig.update({
      where: { guildId: G },
      data: { levelUntil: new Date(Date.now() - 1000) },
    });
    await processSecurityLevels({
      guilds: { cache: new Map([[G, world.guild]]) },
    } as unknown as Client);
    expect(await levelOf(G)).toBe('NORMAL');
    expect(world.channels.get('general')!.state()?.deny).toEqual([]);
  });
});

describe('comptes récents', () => {
  it('signale ou met en quarantaine selon le risque, sans jamais bannir', async () => {
    const G = '810000000000000005';
    const world = fakeGuild(G);
    await moduleRepo.setModuleEnabled(G, 'security', true);
    await repo.updateSecurityConfig(G, {
      newAccountMinDays: 7,
      newAccountAlertRisk: 'LOW',
      newAccountQuarantineRisk: 'HIGH',
      quarantineRoleId: 'quarantaine',
    });
    const fresh = world.makeMember('nouveau', 3_600_000);
    const young = world.makeMember('jeune', 3 * DAY, { avatar: true });
    const old = world.makeMember('ancien', 400 * DAY);
    await handleMemberJoin(fresh);
    await handleMemberJoin(young);
    await handleMemberJoin(old);
    expect(roleIds(fresh)).toEqual(['quarantaine']);
    expect(roleIds(young)).toEqual([]);
    const incidents = await repo.listIncidents(G, {}, 0, 10);
    expect(incidents.map((incident) => [incident.type, incident.userId])).toEqual([
      ['NEW_ACCOUNT', 'jeune'],
      ['QUARANTINE', 'nouveau'],
    ]);
    expect((await repo.getActiveQuarantine(G, 'nouveau'))?.rule).toBe('Compte récent');
  });
});
