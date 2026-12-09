import type { Client, Guild, GuildMember } from 'discord.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../src/core/database/prisma';
import * as moduleRepo from '../../src/core/database/repositories/module.repository';
import * as security from '../../src/core/database/repositories/security.repository';
import * as repo from '../../src/core/database/repositories/verification.repository';
import {
  processExpiredVerifications,
  startMemberVerification,
  verifyMember,
} from '../../src/modules/security/services/verification.service';
import { resetDatabase } from './helpers';

/** Faux serveur : membres dont les rôles et l'exclusion sont observables. */
function fakeGuild(guildId: string) {
  const roles = new Map(['verifie', 'attente'].map((id) => [id, { id }]));
  const members = new Map<string, GuildMember>();
  const kicked: string[] = [];
  const guild = {
    id: guildId,
    available: true,
    roles: { cache: roles },
    members: {
      fetch: async (id: string) => {
        const member = members.get(id);
        if (!member) throw new Error('absent');
        return member;
      },
    },
  };
  const makeMember = (id: string, options: { kickable?: boolean } = {}) => {
    const held = new Set<string>();
    const member = {
      id,
      guild,
      user: { bot: false },
      kickable: options.kickable ?? true,
      permissions: { has: () => false },
      roles: {
        cache: { has: (roleId: string) => held.has(roleId) },
        add: async (role: string | { id: string }) => {
          held.add(typeof role === 'string' ? role : role.id);
        },
        remove: async (role: string) => {
          held.delete(role);
        },
      },
      kick: async () => {
        kicked.push(id);
        members.delete(id);
      },
      held,
    } as unknown as GuildMember & { held: Set<string> };
    members.set(id, member);
    return member;
  };
  const client = { guilds: { cache: new Map([[guildId, guild]]) } } as unknown as Client;
  return { guild: guild as unknown as Guild, makeMember, kicked, client };
}

const held = (member: GuildMember) => [...(member as unknown as { held: Set<string> }).held].sort();

beforeAll(async () => {
  await resetDatabase();
  moduleRepo.registerModuleDefaults([{ id: 'security', defaultEnabled: false }]);
});
afterAll(() => prisma.$disconnect());

describe('vérification des membres', () => {
  const G = '910000000000000001';
  const world = fakeGuild(G);

  beforeAll(async () => {
    await moduleRepo.setModuleEnabled(G, 'security', true);
    await repo.saveVerificationConfig(G, {
      enabled: true,
      verifiedRoleId: 'verifie',
      unverifiedRoleId: 'attente',
      timeoutMinutes: 60,
      kickOnTimeout: true,
    });
  });

  it('ouvre la vérification à l’arrivée et donne le rôle d’attente', async () => {
    const member = world.makeMember('a1');
    await startMemberVerification(member);
    expect(held(member)).toEqual(['attente']);
    const row = await repo.getVerification(G, 'a1');
    expect(row?.verifiedAt).toBeNull();
    expect(row?.expiresAt?.getTime()).toBeGreaterThan(Date.now() + 59 * 60_000);
  });

  it('valide une seule fois, même sur des clics simultanés', async () => {
    const member = world.makeMember('a2');
    await startMemberVerification(member);
    const config = (await repo.getVerificationConfig(G))!;
    const outcomes = await Promise.all(
      Array.from({ length: 5 }, () => verifyMember(member, config)),
    );
    expect(outcomes).toContain('verified');
    expect(held(member)).toEqual(['verifie']);
    expect((await repo.getVerification(G, 'a2'))?.verifiedAt).toBeInstanceOf(Date);
    expect(await verifyMember(member, config)).toBe('already');
    expect(await repo.countVerifications(G, 'verified')).toBe(1);
  });

  it('exclut à l’échéance un membre non vérifié, une seule fois, et prévient le staff', async () => {
    const member = world.makeMember('a3');
    await startMemberVerification(member);
    await prisma.memberVerification.updateMany({
      where: { userId: 'a3' },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await Promise.all([
      processExpiredVerifications(world.client),
      processExpiredVerifications(world.client),
    ]);
    expect(world.kicked).toEqual(['a3']);
    expect((await repo.getVerification(G, 'a3'))?.kicked).toBe(true);
    const [incident] = await security.listIncidents(G, {}, 0, 1);
    expect([incident?.type, incident?.userId]).toEqual(['VERIFICATION', 'a3']);

    // Le membre revient : sa vérification repart de zéro.
    const back = world.makeMember('a3');
    await startMemberVerification(back);
    expect((await repo.getVerification(G, 'a3'))?.kicked).toBe(false);
  });

  it('ne fait rien à un membre vérifié entre-temps par le staff, ni à un membre hors de portée', async () => {
    const byStaff = world.makeMember('a4');
    const untouchable = world.makeMember('a5', { kickable: false });
    await startMemberVerification(byStaff);
    await startMemberVerification(untouchable);
    await byStaff.roles.add('verifie');
    await prisma.memberVerification.updateMany({
      where: { userId: { in: ['a4', 'a5'] } },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await processExpiredVerifications(world.client);
    expect(world.kicked).toEqual(['a3']);
    expect((await repo.getVerification(G, 'a4'))?.verifiedAt).toBeInstanceOf(Date);
    const [incident] = await security.listIncidents(G, {}, 0, 1);
    expect([incident?.userId, incident?.action]).toEqual([
      'a5',
      expect.stringContaining('hors de portée'),
    ]);
  });

  it('prévient seulement le staff quand l’exclusion n’est pas demandée', async () => {
    const H = '910000000000000002';
    const other = fakeGuild(H);
    await moduleRepo.setModuleEnabled(H, 'security', true);
    await repo.saveVerificationConfig(H, {
      enabled: true,
      verifiedRoleId: 'verifie',
      timeoutMinutes: 10,
      kickOnTimeout: false,
    });
    const member = other.makeMember('b1');
    await startMemberVerification(member);
    expect(held(member)).toEqual([]);
    await prisma.memberVerification.updateMany({
      where: { guildId: H },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await processExpiredVerifications(other.client);
    expect(other.kicked).toEqual([]);
    const [incident] = await security.listIncidents(H, {}, 0, 1);
    expect(incident?.observed).toBe(true);
  });

  it('valide un membre arrivé avant la mise en place, et ignore les serveurs sans vérification', async () => {
    const config = (await repo.getVerificationConfig(G))!;
    const veteran = world.makeMember('ancien');
    expect(await verifyMember(veteran, config)).toBe('verified');
    const none = fakeGuild('910000000000000003');
    await startMemberVerification(none.makeMember('c1'));
    expect(await repo.getVerification('910000000000000003', 'c1')).toBeNull();
  });
});
