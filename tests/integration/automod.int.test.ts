import type { GuildMember, Message } from 'discord.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/core/database/prisma';
import * as moduleRepo from '../../src/core/database/repositories/module.repository';
import * as repo from '../../src/core/database/repositories/security.repository';
import { appEvents } from '../../src/core/events/bus';
import { wasRemovedByGuard } from '../../src/core/messages/guards';
import {
  automodGuard,
  resetAutomodState,
} from '../../src/modules/security/services/automod/automod.service';
import { resetAlertWindows } from '../../src/modules/security/services/alerts';
import { resetDatabase } from './helpers';

/** Faux serveur : messages supprimables, membres pouvant être exclus temporairement. */
function world(guildId: string) {
  const deleted: string[] = [];
  const timeouts: { userId: string; ms: number }[] = [];
  const channel = {
    id: 'general',
    isTextBased: () => true,
    isThread: () => false,
    permissionsFor: () => ({ has: () => true }),
    messages: {
      delete: async (id: string) => {
        deleted.push(id);
      },
    },
  };
  const guild = {
    id: guildId,
    ownerId: 'proprio',
    channels: { cache: new Map([['general', channel]]) },
    members: { me: { id: 'bot' }, fetch: async () => null, fetchMe: async () => ({ id: 'bot' }) },
  };
  const member = (id: string, roles: string[] = []) =>
    ({
      id,
      guild,
      user: { bot: false, tag: `${id}#0001` },
      moderatable: true,
      permissions: { has: () => false },
      roles: {
        cache: {
          some: (fn: (role: { id: string }) => boolean) =>
            roles.some((roleId) => fn({ id: roleId })),
        },
      },
      timeout: async (ms: number) => {
        timeouts.push({ userId: id, ms });
      },
    }) as unknown as GuildMember;
  let counter = 0;
  const message = (author: GuildMember, content: string, mentions = 0) =>
    ({
      id: `msg${++counter}`,
      guildId,
      channelId: 'general',
      guild,
      channel: { ...channel, permissionsFor: () => ({ has: () => false }) },
      member: author,
      author: { id: author.id, bot: false },
      content,
      webhookId: null,
      mentions: { users: { size: mentions }, roles: { size: 0 } },
      client: { fetchInvite: async () => ({ guild: { id: 'ailleurs' } }) },
    }) as unknown as Message<true>;
  return { member, message, deleted, timeouts };
}

const G = '920000000000000001';
const warnings: string[] = [];

beforeAll(async () => {
  await resetDatabase();
  moduleRepo.registerModuleDefaults([{ id: 'security', defaultEnabled: false }]);
  await moduleRepo.setModuleEnabled(G, 'security', true);
  appEvents.on('automaticWarning', ({ member, reason }) => {
    warnings.push(`${member.id}:${reason}`);
  });
});
beforeEach(() => {
  resetAutomodState();
  resetAlertWindows();
});
afterAll(() => prisma.$disconnect());

describe('anti-spam, anti-lien et anti-mentions', () => {
  const w = world(G);

  it('laisse tout passer sans règle active', async () => {
    expect(await automodGuard(w.message(w.member('u0'), 'https://discord-nitro.com'))).toBe(false);
    expect(await repo.countIncidents(G)).toBe(0);
  });

  it('supprime une rafale, une seule fois en incident, puis supprime seulement pendant le délai', async () => {
    await repo.saveSecurityRule(G, 'SPAM_RATE', { enabled: true, threshold: 3, windowSeconds: 5 });
    const spammer = w.member('u1');
    const results = [];
    for (let i = 0; i < 3; i++) results.push(await automodGuard(w.message(spammer, `msg ${i}`)));
    expect(results).toEqual([false, false, true]);
    expect(w.deleted).toHaveLength(3);
    expect(w.deleted.every((id) => wasRemovedByGuard(id))).toBe(true);
    expect(await automodGuard(w.message(spammer, 'encore'))).toBe(true);
    // Seul le nouveau message est supprimé : la rafale l'a déjà été.
    expect(w.deleted).toHaveLength(4);
    const incidents = await repo.listIncidents(G, {}, 0, 10);
    expect(incidents).toHaveLength(1);
    expect([incidents[0]?.type, incidents[0]?.userId, incidents[0]?.observed]).toEqual([
      'SPAM',
      'u1',
      false,
    ]);
    expect(incidents[0]?.action).toContain('3 message(s) supprimé(s)');
  });

  it('en mode observation, note l’incident sans toucher au message', async () => {
    await repo.saveSecurityRule(G, 'LINK_PHISHING', { enabled: true, action: 'OBSERVE' });
    const before = w.deleted.length;
    expect(
      await automodGuard(w.message(w.member('u2'), 'cadeau https://disc0rd-gift.com/nitro')),
    ).toBe(false);
    expect(w.deleted).toHaveLength(before);
    const [incident] = await repo.listIncidents(G, {}, 0, 1);
    expect([incident?.type, incident?.severity, incident?.observed]).toEqual([
      'DANGEROUS_LINK',
      'IMPORTANT',
      true,
    ]);
  });

  it('avertit via le module Modération et exclut temporairement selon l’action choisie', async () => {
    await repo.saveSecurityRule(G, 'INVITES', { enabled: true, action: 'WARN' });
    expect(await automodGuard(w.message(w.member('u3'), 'venez sur discord.gg/pub'))).toBe(true);
    expect(warnings).toEqual([expect.stringContaining('u3:Invitations Discord')]);

    await repo.saveSecurityRule(G, 'MASS_MENTION', {
      enabled: true,
      action: 'TIMEOUT',
      threshold: 4,
      timeoutSeconds: 300,
    });
    expect(await automodGuard(w.message(w.member('u4'), 'coucou', 6))).toBe(true);
    expect(w.timeouts).toEqual([{ userId: 'u4', ms: 300_000 }]);
    expect(await automodGuard(w.message(w.member('u5'), 'alerte @everyone'))).toBe(true);
    const [incident] = await repo.listIncidents(G, {}, 0, 1);
    expect([incident?.userId, incident?.severity]).toEqual(['u5', 'IMPORTANT']);
  });

  it('respecte les exemptions de la règle et les exemptions générales', async () => {
    await repo.toggleRuleListEntry(G, 'MASS_MENTION', 'exemptRoleIds', 'animateur', true, 25);
    expect(await automodGuard(w.message(w.member('u6', ['animateur']), 'tous', 9))).toBe(false);
    await repo.toggleListEntry(G, 'exemptUserIds', 'u7', true, 25);
    expect(
      await automodGuard(w.message(w.member('u7'), 'https://discord-nitro.com discord.gg/pub', 9)),
    ).toBe(false);
  });

  it('applique la liste noire, sauf aux domaines de la liste blanche', async () => {
    await repo.saveSecurityRule(G, 'LINK_BLACKLIST', { enabled: true });
    await repo.toggleListEntry(G, 'blockedDomains', 'casino.example', true, 100);
    expect(await automodGuard(w.message(w.member('u8'), 'https://win.casino.example/bonus'))).toBe(
      true,
    );
    await repo.toggleListEntry(G, 'allowedDomains', 'win.casino.example', true, 100);
    expect(await automodGuard(w.message(w.member('u9'), 'https://win.casino.example/bonus'))).toBe(
      false,
    );
  });

  it('ne fait rien quand le module est désactivé', async () => {
    await moduleRepo.setModuleEnabled(G, 'security', false);
    expect(await automodGuard(w.message(w.member('u10'), 'discord.gg/pub', 9))).toBe(false);
    await moduleRepo.setModuleEnabled(G, 'security', true);
  });
});
